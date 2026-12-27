// The person is the narrowest part of the system, so what reaches them is decided here, in one place.
//   decide: something stands still until they answer. Always shown.
//   read:   a result they asked for, or that an agent is set to surface. Shown until read.
//   loop:   everything else the team settles by itself. Counted in the digest, never shown as an item.
import { all, one, run, update } from './db.ts'
import { bus, changed } from './bus.ts'
import { own, projects, setOwn } from './projects.ts'
import { plain } from './plain.ts'
import { leadHasIt, openLoops } from './loops.ts'
import { needless, pendingAsks, Problem, projectOfThread, thread } from './threads.ts'

const now = () => Date.now()
// ---------------------------------------------------------------- the kinds of card
/** A way to settle a card. `note` says whether words go with it. `said` is what the page answers, if the usual words do not fit. */
export type Act = { label: string; note?: 'may' | 'must'; said?: string }
type Sort = { level: 'decide' | 'read'; /** What to write in the note. */ ask?: string; /** The first is the usual one. */ acts: Record<string, Act> }
const read = { level: 'read', acts: { read: { label: 'Read' } } } satisfies Sort
/** Every kind of card there is, and every way out of it. `server/cards.ts` carries them out, and does not compile if one is missing. */
export const CARDS = {
  permission: { level: 'decide', ask: 'What to do instead (optional)', acts: { allow: { label: 'Allow once' }, always: { label: 'Allow for this session' }, deny: { label: 'Refuse', note: 'may' } } },
  question: { level: 'decide', ask: 'Your answer', acts: { answer: { label: 'Answer', note: 'must' }, skip: { label: 'Skip, let Claude decide' } } },
  plan: { level: 'decide', ask: 'What should change?', acts: { approve: { label: 'Approve' }, change: { label: 'Ask for changes', note: 'must' } } },
  help: { level: 'decide', ask: 'A word with it (optional)', acts: { done: { label: 'Done', note: 'may', said: 'On it again' }, wont: { label: 'I won’t do this', note: 'may' } } },
  review: { level: 'decide', ask: 'A note for the agent (needed to send it back)', acts: { accept: { label: 'Accept', note: 'may' }, reject: { label: 'Send back', note: 'must' } } },
  blocked: { level: 'decide', ask: 'What should the agent do? It is sent with the task when it runs again.', acts: { again: { label: 'Run again', note: 'may', said: 'It will run again' }, cancel: { label: 'Give up on it', note: 'may', said: 'Task canceled' } } },
  approval: { level: 'decide', ask: 'A note. It goes on with the work.', acts: { approve: { label: 'Approve', note: 'may' }, reject: { label: 'Send back', note: 'may' } } },
  setup: { level: 'decide', ask: 'A note, such as what you would rather have', acts: { accept: { label: 'Accept', note: 'may', said: 'Accepted. It is in place.' }, decline: { label: 'Decline', note: 'may', said: 'Declined. Nothing was changed.' } } },
  loop: { level: 'decide', ask: 'A note (optional)', acts: { stop: { label: 'Keep it stopped', note: 'may', said: 'It stays stopped' }, again: { label: 'Let it go on', note: 'may', said: 'It goes on' } } },
  needs: { level: 'decide', ask: 'Your answer. The session goes on with it.', acts: { answer: { label: 'Answer', note: 'must', said: 'Sent' }, settled: { label: 'Settled', said: 'Settled' } } },
  done: read, report: read, flow: read, message: read,
} satisfies Record<string, Sort>
export type Kind = keyof typeof CARDS

// ---------------------------------------------------------------- how long work waited for the person
function waitStart(key: string, kind: string, agent: string | null, project: string) { if (!one('select 1 from waits where key=? and ended_at is null', key)) run('insert into waits(key, kind, agent_id, project, started_at) values(?,?,?,?,?)', key, kind, agent, project, now()) }
function waitEnd(key: string) { run('update waits set ended_at=? where key=? and ended_at is null', now(), key) }

/** Compares what is noted as waiting with the cards there are, so a wait ends with its card, however that came about. */
function keepWaits() {
  const open = new Set<string>()
  for (const p of projects()) for (const c of cards(p.id)) if (c.level === 'decide') {
    open.add(c.key); waitStart(c.key, c.kind, c.agent, p.id)
    if (c.ask && c.task) run('update waits set task_id=? where key=? and task_id is null', c.task, c.key)
  }
  for (const w of all('select key from waits where ended_at is null')) if (!open.has(w.key)) waitEnd(w.key)
}
/** A lead who is on duty has the review in hand, or will. */
const withLead = (task: number) => !!one(`select 1 from tasks r join agents a on a.id=r.agent_id where r.subject_id=? and r.kind='review' and a.archived=0 and (r.status='running' or (r.status='ready' and a.enabled=1))`, task)
const standsStill = (t: any) => t.status === 'blocked' || (t.status === 'review' && !withLead(t.id))

/** Called on every status change of a task. Returns whether it reaches the person. */
export function taskMoved(t: any): boolean {
  const key = `task:${t.id}`
  const a = t.agent_id ? one('select surface from agents where id=?', t.agent_id) : undefined
  const decide = standsStill(t)
  if (decide) waitStart(key, t.status, t.agent_id, t.project); else waitEnd(key)
  const result = t.status === 'done' && t.runs > 0 && t.kind === 'task' && (['you', 'a session'].includes(t.created_by) || a?.surface === 'results' || t.priority <= 1) && one('select reviewed_by from runs where id=?', t.last_run)?.reviewed_by !== 'you'
  run('update tasks set unread=?, attention_at=? where id=?', decide || result ? 1 : 0, now(), t.id)
  run('delete from snoozes where key=?', key)
  return decide || !!result
}

export type Card = Omit<Raw, 'level' | 'kind'> & { level: 'decide' | 'read'; kind: Kind; hint: string; acts: (Act & { id: string })[] }
type Raw = { key: string; kind: Kind; priority: number; title: string; line: string; since: number; agent: string | null; task: number | null; thread: string | null; report: number | null; incident?: boolean; unreadReports?: number; unreadIncidents?: number; ask?: any; holds: number; unread: boolean; link: string; step?: number; body?: string }
const none = { priority: 2, agent: null, task: null, thread: null, report: null, holds: 0, unread: true }
/** A side chat opens beside the conversation it belongs to. */
const main = (id: string) => { const r = one(`select parent_id from threads where id=? and branch='side'`, id); return r?.parent_id ? `/threads/${r.parent_id}?with=${id}` : `/threads/${id}` }
/** Every card of a project. A card is not kept anywhere: it is there as long as what it stands for waits, and gone with it. */
export function cards(project: string): Card[] {
  const items: Raw[] = []
  const holds = (id: number) => all(`select depends from tasks where status in ('ready','inbox')`).filter(t => (JSON.parse(t.depends) as number[]).includes(id)).length
  for (const a of pendingAsks()) {
    const t = thread(a.thread); if (t.project !== project) continue
    const task = t.taskId && t.agentId ? one('select id, title, priority from tasks where id=?', t.taskId) : undefined
    const line = a.kind === 'question' ? a.input.questions?.[0]?.question ?? 'A question' : a.kind === 'plan' ? 'A plan to approve' : a.kind === 'help' ? a.input.need : a.title || `Wants to use ${a.tool}${a.input?.command ? `: ${a.input.command}` : a.input?.file_path ? `: ${a.input.file_path}` : ''}`
    items.push({ key: `ask:${a.id}`, kind: a.kind, priority: task?.priority ?? 2, title: task ? task.title : t.title(), line: String(line).slice(0, 240), since: a.at, agent: t.agentId ?? null, task: task?.id ?? null, thread: a.thread, report: null, ask: a, holds: task ? holds(task.id) : 0, unread: true, link: main(a.thread) })
  }
  for (const t of all(`select t.*, r.summary, r.thread_id, r.error from tasks t left join runs r on r.id=(select max(id) from runs where task_id=t.id) where t.project=? and (t.status in ('review','blocked') or (t.unread=1 and t.status='done'))`, project)) {
    if (t.status !== 'done' && !standsStill(t)) continue
    items.push({ key: `task:${t.id}`, kind: t.status, priority: t.priority, title: t.title, line: plain(t.summary || t.error || ''), since: t.attention_at || t.updated_at, agent: t.agent_id, task: t.id, thread: t.thread_id, report: null, holds: holds(t.id), unread: !!t.unread, link: `/tasks/${t.id}` })
  }
  for (const r of all(`select p.id, p.title, p.kind, p.created_at, p.agent_id, t.id task_id, substr(p.body,1,300) body, t.priority, t.created_by, a.surface from reports p left join tasks t on t.id=p.task_id left join agents a on a.id=p.agent_id where p.project=? and p.read_at is null`, project)) {
    if (!(r.kind === 'incident' || !r.agent_id || r.surface === 'results' || ['you', 'a session'].includes(r.created_by) || (r.priority ?? 2) <= 1)) continue
    items.push({ key: `report:${r.id}`, kind: 'report', priority: r.kind === 'incident' ? 0 : r.priority ?? 2, title: r.title, line: plain(r.body), since: r.created_at, agent: r.agent_id, task: r.task_id, thread: null, report: r.id, incident: r.kind === 'incident', holds: 0, unread: true, link: `/reports/${r.id}` })
  }
  for (const s of all(`select s.*, f.name, f.graph, f.started_by from steps s join flows f on f.id=s.flow_id where f.project=? and s.status='asking' and s.stale=0`, project)) {
    const node = JSON.parse(s.graph).nodes.find((n: any) => n.id === s.node)
    items.push({ ...none, key: `step:${s.id}`, kind: 'approval', title: `${s.name}: ${node?.name ?? 'Your approval'}`, line: node?.data.question || 'Is this good to go?', since: s.started_at, step: s.id, body: s.input.slice(0, 20_000), link: `/workflows/runs/${s.flow_id}` })
  }
  for (const p of all(`select * from proposals where project=? and status='open'`, project)) items.push({ ...none, key: `setup:${p.id}`, kind: 'setup', title: p.title, line: plain(p.why), since: p.created_at, agent: p.agent_id, thread: p.thread_id, body: p.why, link: `/setup/${p.id}` })
  for (const f of all('select id, name, status, error, result, ended_at from flows where project=? and unread=1', project)) items.push({ ...none, key: `flow:${f.id}`, kind: 'flow', priority: f.status === 'failed' ? 1 : 2, title: `${f.name} ${f.status === 'failed' ? 'failed' : 'is done'}`, line: plain(f.error || f.result), since: f.ended_at, body: (f.error || f.result).slice(0, 20_000), link: `/workflows/runs/${f.id}` })
  for (const l of openLoops(project)) if (!leadHasIt(l)) items.push({ ...none, key: `loop:${l.id}`, kind: 'loop', priority: 1, title: l.title, line: plain(l.why), since: l.created_at, body: l.why, link: l.held.task ? `/tasks/${l.held.task}` : l.held.flow ? `/workflows/runs/${l.held.flow}` : l.held.order ? '/triggers' : `/workflows/${l.held.workflow}` })
  for (const m of all(`select m.*, c.kind, c.name from deliveries d join messages m on m.id=d.message_id join channels c on c.id=m.channel_id where d.reader='you' and d.read_at is null and m.project=? order by m.id desc limit 50`, project)) items.push({ ...none, key: `message:${m.id}`, kind: 'message', title: `${m.author} wrote ${m.kind === 'direct' ? 'to you' : `in #${m.name}`}`, line: plain(m.body), since: m.created_at, agent: m.author_id, body: m.body, link: `/comms/${m.channel_id}` })
  // A conversation that ended with something only the person can settle. A task that waits for them says so itself.
  const waiting = new Set(items.filter(i => CARDS[i.kind].level === 'decide').map(i => i.thread))
  for (const t of all(`select t.*, a.name agent from threads t left join agents a on a.id=t.agent_id where t.needs<>'' and t.archived=0`)) {
    if (waiting.has(t.id) || projectOfThread(t.id, t.cwd) !== project) continue
    items.push({ ...none, key: `needs:${t.id}:${t.needs_at}`, kind: 'needs', title: t.title || 'A session', line: plain(t.needs), since: t.needs_at, agent: t.agent_id, thread: t.id, body: t.needs, link: main(t.id) })
  }
  // A session of the captain's own that finished shows as unread in the list of sessions. Only what stands still comes here.
  return items.map(i => { const c: Sort = CARDS[i.kind]; return { ...i, level: c.level, hint: c.ask ?? '', acts: Object.entries(c.acts).map(([id, a]) => ({ id, ...a })).filter(a => a.id !== 'always' || i.ask?.canAlways) } })
}
export function queue(project: string) {
  const items = cards(project), agents = new Map(all('select id, name from agents').map(a => [a.id, a.name]))
  const asleep = new Map(all('select key, until from snoozes where until>?', now()).map(s => [s.key, s.until]))
  // Decisions first; among them urgent ones, then those that hold up other work, then the longest waiting.
  const order = (i: Card) => [i.level === 'decide' ? 0 : 1, i.priority, -i.holds, i.level === 'decide' ? i.since : -i.since]
  const snoozedItems = items.filter(i => asleep.has(i.key)).map(({ key, level, kind, title, holds }) =>
    ({ key, level, kind, title, holds, until: asleep.get(key) as number })).sort((a, b) => a.until - b.until)
  // Only awake task cards can present reports. An ask or a deferred decision must not hide an incident.
  const visible = items.filter(i => !asleep.has(i.key))
  const parents = new Map(visible.filter(i => i.key.startsWith('task:')).map(i => [i.task, i]))
  const awake = visible.filter(i => {
    const parent = i.kind === 'report' && parents.get(i.task)
    if (!parent) return true
    parent.unreadReports = (parent.unreadReports ?? 0) + 1
    if (i.incident) parent.unreadIncidents = (parent.unreadIncidents ?? 0) + 1
    return false
  }).sort((a, b) => { const x = order(a), y = order(b); for (let n = 0; n < x.length; n++) if (x[n] !== y[n]) return x[n] - y[n]; return 0 })
  return { items: awake.map(i => ({ ...i, agent_name: i.agent ? agents.get(i.agent) ?? null : null })), snoozedItems, snoozed: snoozedItems.length, digest: digest(project) }
}

/** What the team settled by itself since the person last said they were caught up. */
export function digest(project: string) {
  const from = Math.max(own(project, 'caught_up', 0), now() - 7 * 86_400_000)
  const runs = all(`select r.*, t.kind, t.created_by, t.title, t.priority, a.name agent_name from runs r join tasks t on t.id=r.task_id left join agents a on a.id=r.agent_id where t.project=? and r.ended_at>=? and t.kind<>'journal' and coalesce(r.outcome,'')<>'waiting' order by r.id desc`, project, from)
  const waits = all('select * from waits where project=? and coalesce(ended_at, ?)>=?', project, now(), from), reached = new Set(waits.filter(w => w.key.startsWith('task:')).map(w => Number(w.key.slice(5))))
  const asked = new Set(waits.filter(w => w.key.startsWith('ask:') && w.task_id).map(w => w.task_id))
  const alone = runs.filter(r => !reached.has(r.task_id) && !asked.has(r.task_id))
  const lengths = waits.map(w => (w.ended_at ?? now()) - Math.max(w.started_at, from)).sort((a, b) => a - b)
  return {
    from, runs: runs.length, alone: alone.length, waits: waits.length, waited: lengths.reduce((a, b) => a + b, 0), median: lengths.length ? lengths[lengths.length >> 1] : 0,
    leadAccepted: runs.filter(r => r.verdict === 'accepted' && r.reviewed_by !== 'you').length, sentBack: runs.filter(r => r.verdict === 'rejected' && r.reviewed_by !== 'you').length,
    handoffs: one<{ n: number }>(`select count(*) n from tasks where project=? and created_at>=? and kind='task' and created_by in (select name from agents where project=?)`, project, from, project)!.n, checkins: runs.filter(r => r.kind === 'checkin').length,
    failed: runs.filter(r => r.status === 'failed').length, cost: runs.reduce((s, r) => s + r.cost, 0),
    quiet: alone.filter(r => !['review', 'journal'].includes(r.kind)).slice(0, 40).map(r => ({ run: r.id, task: r.task_id, title: r.title, agent: r.agent_id, summary: plain(r.summary, 200), outcome: r.outcome, verdict: r.verdict, at: r.ended_at })),
  }
}
export function markRead(keys: string[], unread = false, project?: string) {
  if (project) for (const key of keys) {
    const [kind, id] = key.split(':')
    if (kind !== 'task' && kind !== 'report') continue
    if (key !== `${kind}:${Number(id)}` || !one(`select 1 from ${kind}s where id=? and project=?`, Number(id), project))
      throw new Problem('This item is no longer in this project.', 404)
  }
  for (const k of keys) {
    const [kind, id] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)]
    if (kind === 'task') run('update tasks set unread=? where id=?', unread ? 1 : 0, Number(id))
    if (kind === 'report') run('update reports set read_at=? where id=? and read_at is ' + (unread ? 'not null' : 'null'), unread ? null : now(), Number(id))
    if (kind === 'flow') run('update flows set unread=? where id=?', unread ? 1 : 0, Number(id))
    if (kind === 'message') run(`update deliveries set read_at=? where reader='you' and message_id=?`, unread ? null : now(), Number(id))
    if (kind === 'needs' && !unread) needless(id.split(':')[0])
    if (kind === 'thread') update('threads', 'id', id, { unread })
  }
  changed('attention', 'tasks', 'reports', 'threads', 'messages', 'flows')
}
export function snooze(project: string, key: string, body: { minutes?: number; until?: number }) {
  if (!cards(project).some(c => c.key === key)) throw new Problem('This card is no longer waiting.', 409)
  const start = now(), minute = 60_000
  const until = body.until ?? start + Math.round(Math.max(5, Math.min(Number(body.minutes ?? 60), 20_160)) * minute)
  if (!Number.isSafeInteger(until) || until < start + 5 * minute || until > start + 20_160 * minute)
    throw new Problem('Choose a time between five minutes and two weeks from now.')
  run('insert into snoozes(key, until) values(?,?) on conflict(key) do update set until=excluded.until', key, until)
  changed('attention')
  return { key, until }
}

export function unsnooze(project: string, key: string, until: number) {
  const current = one('select until from snoozes where key=? and until>?', key, now())
  if (!current || !cards(project).some(c => c.key === key)) return { restored: false }
  if (current.until !== until) throw new Problem('The return time changed. Check the new time.', 409)
  run('delete from snoozes where key=? and until=?', key, until)
  changed('attention')
  return { restored: true }
}
export function caughtUp(project: string) { setOwn(project, 'caught_up', now()); changed('attention') }

export function startAttention() {
  // Also what was left open when the service stopped: an ask cannot outlive the process that was waiting for it.
  keepWaits()
  bus.on('changed', (what: string[]) => {
    if (['attention', 'asks', 'tasks', 'threads', 'agents', 'projects'].some(w => what.includes(w))) keepWaits()
    if (['asks', 'tasks', 'reports', 'threads', 'runs'].some(w => what.includes(w)) && !what.includes('attention')) changed('attention')
  })
  let next = 0
  setInterval(() => { const s = one<{ u: number }>('select min(until) u from snoozes where until>?', next || now() - 10_000); if (s?.u && s.u <= now()) { next = now(); changed('attention') } }, 10_000).unref()
}
