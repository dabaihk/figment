// The person is the narrowest part of the system, so what reaches them is decided here, in one place.
//   decide: something stands still until they answer. Always shown.
//   read:   a result they asked for, or that an agent is set to surface. Shown until read.
//   loop:   everything else the team settles by itself. Counted in the digest, never shown as an item.
import { all, one, run, update } from './db.ts'
import { bus, changed } from './bus.ts'
import { own, setOwn } from './projects.ts'
import { needless, pendingAsks, projectOfThread, thread } from './threads.ts'

const now = () => Date.now()
// ---------------------------------------------------------------- how long work waited for the person
export function waitStart(key: string, kind: string, agent: string | null, project: string) { if (!one('select 1 from waits where key=? and ended_at is null', key)) run('insert into waits(key, kind, agent_id, project, started_at) values(?,?,?,?,?)', key, kind, agent, project, now()) }
export function waitEnd(key: string) { run('update waits set ended_at=? where key=? and ended_at is null', now(), key) }

/** Called on every status change of a task. Returns whether it reaches the person. */
export function taskMoved(t: any): boolean {
  const key = `task:${t.id}`
  const a = t.agent_id ? one('select review, reports_to, surface from agents where id=?', t.agent_id) : undefined
  const byLead = t.status === 'review' && a?.review === 'lead' && !!a.reports_to && !!one(`select 1 from tasks where subject_id=? and status in ('ready','running')`, t.id)
  const decide = t.status === 'blocked' || (t.status === 'review' && !byLead)
  if (decide) waitStart(key, t.status, t.agent_id, t.project); else waitEnd(key)
  const result = t.status === 'done' && t.runs > 0 && t.kind === 'task' && (['you', 'a session'].includes(t.created_by) || a?.surface === 'results' || t.priority <= 1) && one('select reviewed_by from runs where id=?', t.last_run)?.reviewed_by !== 'you'
  run('update tasks set unread=?, attention_at=? where id=?', decide || result ? 1 : 0, now(), t.id)
  if (decide) run('delete from snoozes where key=?', key)
  return decide || !!result
}

type Item = { key: string; level: 'decide' | 'read'; kind: string; priority: number; title: string; line: string; since: number; agent: string | null; task: number | null; thread: string | null; report: number | null; ask?: any; holds: number; unread: boolean; link: string; step?: number; body?: string }
const none = { priority: 2, agent: null, task: null, thread: null, report: null, holds: 0, unread: true }
/** A side chat opens beside the conversation it belongs to. */
const main = (id: string) => { const r = one(`select parent_id from threads where id=? and branch='side'`, id); return r?.parent_id ? `/threads/${r.parent_id}?with=${id}` : `/threads/${id}` }
export function queue(project: string) {
  const items: Item[] = [], agents = new Map(all('select id, name from agents').map(a => [a.id, a.name]))
  const holds = (id: number) => all(`select depends from tasks where status in ('ready','inbox')`).filter(t => (JSON.parse(t.depends) as number[]).includes(id)).length
  for (const a of pendingAsks()) {
    const t = thread(a.thread); if (t.project !== project) continue
    const task = t.taskId && t.agentId ? one('select id, title, priority from tasks where id=?', t.taskId) : undefined
    const line = a.kind === 'question' ? a.input.questions?.[0]?.question ?? 'A question' : a.kind === 'plan' ? 'A plan to approve' : a.title || `Wants to use ${a.tool}${a.input?.command ? `: ${a.input.command}` : a.input?.file_path ? `: ${a.input.file_path}` : ''}`
    items.push({ key: `ask:${a.id}`, level: 'decide', kind: a.kind, priority: task?.priority ?? 2, title: task ? task.title : t.title(), line: String(line).slice(0, 240), since: a.at, agent: t.agentId ?? null, task: task?.id ?? null, thread: a.thread, report: null, ask: a, holds: task ? holds(task.id) : 0, unread: true, link: main(a.thread) })
  }
  for (const t of all(`select t.*, r.summary, r.thread_id, r.error from tasks t left join runs r on r.id=(select max(id) from runs where task_id=t.id) where t.project=? and (t.status in ('review','blocked') or (t.unread=1 and t.status='done'))`, project)) {
    const decide = t.status !== 'done' && !!one('select 1 from waits where key=? and ended_at is null', `task:${t.id}`)
    if (!decide && t.status !== 'done') continue
    items.push({ key: `task:${t.id}`, level: decide ? 'decide' : 'read', kind: t.status, priority: t.priority, title: t.title, line: (t.summary || t.error || '').slice(0, 240), since: t.attention_at || t.updated_at, agent: t.agent_id, task: t.id, thread: t.thread_id, report: null, holds: holds(t.id), unread: !!t.unread, link: `/tasks/${t.id}` })
  }
  // A report whose task is already in the queue is read with the task.
  const shown = new Set(items.map(i => i.task).filter(Boolean))
  for (const r of all(`select p.id, p.title, p.kind, p.created_at, p.agent_id, p.task_id, substr(p.body,1,300) body, t.priority, t.created_by, a.surface from reports p left join tasks t on t.id=p.task_id left join agents a on a.id=p.agent_id where p.project=? and p.read_at is null`, project)) {
    if (shown.has(r.task_id) || !(r.kind === 'incident' || !r.agent_id || r.surface === 'results' || ['you', 'a session'].includes(r.created_by) || (r.priority ?? 2) <= 1)) continue
    items.push({ key: `report:${r.id}`, level: 'read', kind: 'report', priority: r.kind === 'incident' ? 0 : r.priority ?? 2, title: r.title, line: r.body.replace(/[#*|`>-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240), since: r.created_at, agent: r.agent_id, task: r.task_id, thread: null, report: r.id, holds: 0, unread: true, link: `/reports/${r.id}` })
  }
  for (const s of all(`select s.*, f.name, f.graph, f.started_by from steps s join flows f on f.id=s.flow_id where f.project=? and s.status='asking' and s.stale=0`, project)) {
    const node = JSON.parse(s.graph).nodes.find((n: any) => n.id === s.node)
    items.push({ ...none, key: `step:${s.id}`, level: 'decide', kind: 'approval', title: `${s.name}: ${node?.name ?? 'Your approval'}`, line: node?.data.question || 'Is this good to go?', since: s.started_at, step: s.id, body: s.input.slice(0, 20_000), link: `/workflows/runs/${s.flow_id}` })
  }
  for (const p of all(`select * from proposals where project=? and status='open'`, project)) items.push({ ...none, key: `setup:${p.id}`, level: 'decide', kind: 'setup', title: p.title, line: p.why.replace(/\s+/g, ' ').slice(0, 240), since: p.created_at, agent: p.agent_id, thread: p.thread_id, body: p.why, link: `/setup/${p.id}` })
  for (const f of all('select id, name, status, error, result, ended_at from flows where project=? and unread=1', project)) items.push({ ...none, key: `flow:${f.id}`, level: 'read', kind: 'flow', priority: f.status === 'failed' ? 1 : 2, title: `${f.name} ${f.status === 'failed' ? 'failed' : 'is done'}`, line: (f.error || f.result).slice(0, 240), since: f.ended_at, body: (f.error || f.result).slice(0, 20_000), link: `/workflows/runs/${f.id}` })
  for (const m of all(`select m.*, c.kind, c.name from deliveries d join messages m on m.id=d.message_id join channels c on c.id=m.channel_id where d.reader='you' and d.read_at is null and m.project=? order by m.id desc limit 50`, project)) items.push({ ...none, key: `message:${m.id}`, level: 'read', kind: 'message', title: `${m.author} wrote ${m.kind === 'direct' ? 'to you' : `in #${m.name}`}`, line: m.body.slice(0, 240), since: m.created_at, agent: m.author_id, body: m.body, link: `/comms/${m.channel_id}` })
  // A conversation that ended with something only the person can settle. A task that waits for them says so itself.
  const waiting = new Set(items.filter(i => i.level === 'decide').map(i => i.thread))
  for (const t of all(`select t.*, a.name agent from threads t left join agents a on a.id=t.agent_id where t.needs<>'' and t.archived=0`)) {
    if (waiting.has(t.id) || projectOfThread(t.id, t.cwd) !== project) continue
    items.push({ ...none, key: `needs:${t.id}:${t.needs_at}`, level: 'decide', kind: 'needs', title: t.title || 'A session', line: t.needs.replace(/[#*`>]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 240), since: t.needs_at, agent: t.agent_id, thread: t.id, body: t.needs, link: main(t.id) })
  }
  // A session of the captain's own that finished shows as unread in the list of sessions. Only what stands still comes here.
  const asleep = new Map(all('select key, until from snoozes where until>?', now()).map(s => [s.key, s.until]))
  // Decisions first; among them urgent ones, then those that hold up other work, then the longest waiting.
  const order = (i: Item) => [i.level === 'decide' ? 0 : 1, i.priority, -i.holds, i.level === 'decide' ? i.since : -i.since]
  const awake = items.filter(i => !asleep.has(i.key)).sort((a, b) => { const x = order(a), y = order(b); for (let n = 0; n < x.length; n++) if (x[n] !== y[n]) return x[n] - y[n]; return 0 })
  return { items: awake.map(i => ({ ...i, agent_name: i.agent ? agents.get(i.agent) ?? null : null })), snoozed: items.length - awake.length, digest: digest(project) }
}

/** What the team settled by itself since the person last said they were caught up. */
export function digest(project: string) {
  const from = Math.max(own(project, 'caught_up', 0), now() - 7 * 86_400_000)
  const runs = all(`select r.*, t.kind, t.created_by, t.title, t.priority, a.name agent_name from runs r join tasks t on t.id=r.task_id left join agents a on a.id=r.agent_id where t.project=? and r.ended_at>=? and t.kind<>'journal' order by r.id desc`, project, from)
  const waits = all('select * from waits where project=? and coalesce(ended_at, ?)>=?', project, now(), from), reached = new Set(waits.filter(w => w.key.startsWith('task:')).map(w => Number(w.key.slice(5))))
  const asked = new Set(waits.filter(w => w.key.startsWith('ask:') && w.task_id).map(w => w.task_id))
  const alone = runs.filter(r => !reached.has(r.task_id) && !asked.has(r.task_id))
  const lengths = waits.map(w => (w.ended_at ?? now()) - Math.max(w.started_at, from)).sort((a, b) => a - b)
  return {
    from, runs: runs.length, alone: alone.length, waits: waits.length, waited: lengths.reduce((a, b) => a + b, 0), median: lengths.length ? lengths[lengths.length >> 1] : 0,
    leadAccepted: runs.filter(r => r.verdict === 'accepted' && r.reviewed_by !== 'you').length, sentBack: runs.filter(r => r.verdict === 'rejected' && r.reviewed_by !== 'you').length,
    handoffs: one<{ n: number }>(`select count(*) n from tasks where project=? and created_at>=? and kind='task' and created_by in (select name from agents where project=?)`, project, from, project)!.n, checkins: runs.filter(r => r.kind === 'checkin').length,
    failed: runs.filter(r => r.status === 'failed').length, cost: runs.reduce((s, r) => s + r.cost, 0),
    quiet: alone.filter(r => !['review', 'journal'].includes(r.kind)).slice(0, 40).map(r => ({ run: r.id, task: r.task_id, title: r.title, agent: r.agent_id, summary: r.summary.slice(0, 200), outcome: r.outcome, verdict: r.verdict, at: r.ended_at })),
  }
}
export function markRead(keys: string[], unread = false) {
  for (const k of keys) {
    const [kind, id] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)]
    if (kind === 'task') { run('update tasks set unread=? where id=?', unread ? 1 : 0, Number(id)); if (!unread) run('update reports set read_at=? where task_id=? and read_at is null', now(), Number(id)) }
    if (kind === 'report') run('update reports set read_at=? where id=?', unread ? null : now(), Number(id))
    if (kind === 'flow') run('update flows set unread=? where id=?', unread ? 1 : 0, Number(id))
    if (kind === 'message') run(`update deliveries set read_at=? where reader='you' and message_id=?`, unread ? null : now(), Number(id))
    if (kind === 'needs' && !unread) needless(id.split(':')[0])
    if (kind === 'thread') update('threads', 'id', id, { unread })
  }
  changed('attention', 'tasks', 'reports', 'threads', 'messages', 'flows')
}
export function snooze(key: string, minutes: number) { run('insert into snoozes(key, until) values(?,?) on conflict(key) do update set until=excluded.until', key, now() + Math.max(5, Math.min(minutes, 20_160)) * 60_000); changed('attention') }
export function caughtUp(project: string) { setOwn(project, 'caught_up', now()); changed('attention') }

export function startAttention() {
  // An ask cannot outlive the process that was waiting for it.
  run(`update waits set ended_at=? where ended_at is null and key like 'ask:%'`, now())
  bus.on('changed', (what: string[]) => {
    if (what.includes('asks')) {
      const open = new Map(pendingAsks().map(a => [`ask:${a.id}`, a]))
      for (const [k, a] of open) { const t = thread(a.thread); waitStart(k, a.kind, t.agentId ?? null, t.project); if (t.taskId) run('update waits set task_id=? where key=?', t.taskId, k) }
      for (const w of all(`select key from waits where ended_at is null and key like 'ask:%'`)) if (!open.has(w.key)) waitEnd(w.key)
    }
    if (['attention', 'threads'].some(w => what.includes(w))) {
      const open = new Map(all(`select id, needs_at, agent_id, cwd from threads where needs<>'' and archived=0`).map(t => [`needs:${t.id}:${t.needs_at}`, t]))
      for (const [k, t] of open) waitStart(k, 'needs', t.agent_id, projectOfThread(t.id, t.cwd))
      for (const w of all(`select key from waits where ended_at is null and key like 'needs:%'`)) if (!open.has(w.key)) waitEnd(w.key)
    }
    if (['asks', 'tasks', 'reports', 'threads', 'runs'].some(w => what.includes(w)) && !what.includes('attention')) changed('attention')
  })
  let next = 0
  setInterval(() => { const s = one<{ u: number }>('select min(until) u from snoozes where until>?', next || now() - 10_000); if (s?.u && s.u <= now()) { next = now(); changed('attention') } }, 10_000).unref()
}
