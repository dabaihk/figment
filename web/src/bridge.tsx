// What the captain meets on the bridge: a briefing, a place to give orders, and the crew at a glance.
import { useEffect, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, clock, go, plural, toast, until, useApi, useLocal } from './store.ts'
import { Avatar, Button, Link, Select, useAppState, useMoods, type Agent, type Task } from './ui.tsx'
import { Md } from './content.tsx'
import { Hearing, join, Mic, useDictation } from './dictation.tsx'
import { stateOf, useThreads } from './threads.tsx'
import { LEAD, posts, say } from './voice.ts'

/** Puts a post on the crew with its standing order, without a form. */
export async function signOn(p: (typeof posts)[number], cwd: string, lead?: string) {
  const { blurb, schedule, ...post } = p
  const a = await api<Agent>('POST', '/api/agents', { cwd, surface: 'decisions', max_parallel: 0, run_budget: 5, day_budget: 25, timeout_min: 60, context: 'fresh', ...post, reports_to: lead ?? '', review: post.review ?? 'human' })
  if (schedule) await api('POST', '/api/triggers', orderOf(a, schedule, post.duty))
  return a
}
export const orderOf = (a: Agent, s: NonNullable<(typeof posts)[number]['schedule']>, duty?: string) => ({ name: duty === 'journal' ? 'Keep the log' : `${a.name}'s check-in`, kind: s.kind, spec: s.kind === 'cron' ? { cron: s.cron } : { minutes: s.minutes }, agent_id: a.id, action: { type: duty === 'journal' ? 'journal' : 'checkin' } })

type Entry = { id: number; at: number; day: string; text: string; agent_id: string | null }
type Brief = { keeper: { id: string; name: string; enabled: boolean } | null; from: number; until: number; next: number | null; writing: boolean; recap: { day: string; body: string; updated_at: number } | null; entries: Entry[] }
export const Entries = ({ list, dated }: { list: Entry[]; dated?: boolean }) => <ol className="logbook">{list.map(e => <li key={e.id}><time title={new Date(e.at).toLocaleString()}>{dated && new Date(e.at).toDateString() !== new Date().toDateString() && `${new Date(e.at).toLocaleDateString([], { weekday: 'short' })} `}{clock(e.at)}</time><Md text={e.text} /></li>)}</ol>

export function Briefing({ agents }: { agents: Agent[] }) {
  const s = useAppState()!, b = useApi<Brief>('/api/briefing', ['journal', 'agents', 'triggers']).data, [all, setAll] = useState(false), [busy, setBusy] = useState(false)
  useEffect(() => {
    const look = () => { if (!document.hidden) void api('POST', '/api/attend').catch(() => {}) }
    look(); const t = setInterval(look, 60_000); document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, [])
  if (!b) return null
  if (!b.keeper) return <section className="card pad brief row wrap"><span className="sq"><L.NotebookPen size={17} /></span><div className="grow"><h3>{say.noKeeper}</h3><p className="muted">A log keeper writes a journal of the day and briefs you each time you arrive.</p></div><Button kind="main" icon={L.UserRoundPlus} busy={busy} onClick={async () => { setBusy(true); await attempt(async () => { await signOn(posts.find(p => p.duty === 'journal')!, s.cwd); await api('POST', '/api/journal/write').catch(() => {}) }, say.alive(posts.find(p => p.duty === 'journal')!.name)); setBusy(false) }}>Sign on the log keeper</Button></section>
  const k = agents.find(a => a.id === b.keeper!.id), h = new Date().getHours(), shown = all ? b.entries : b.entries.slice(-3), today = b.recap && Date.now() - b.recap.updated_at < 20 * 3_600_000
  return <section className="card pad brief" aria-label="Briefing"><header className="row">{k && <Avatar agent={k} size={64} state={b.writing ? 'running' : undefined} />}<div className="grow"><h1 style={{ fontSize: 19 }}>{h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}, {say.you}</h1><p className="muted" style={{ fontSize: 13 }}>{b.writing ? `${b.keeper.name} is bringing the log up to date` : b.until ? `${b.keeper.name} wrote this ${ago(b.until) === 'now' ? 'just now' : `${ago(b.until)} ago`}${b.next ? `, next ${until(b.next)}` : ''}` : `${b.keeper.name} has not written anything yet`}</p></div>
    <Button small kind="quiet" icon={L.RefreshCw} title="Bring the log up to date now" disabled={b.writing} onClick={() => attempt(() => api('POST', '/api/journal/write'))} /><Button small kind="quiet" icon={L.NotebookPen} onClick={() => go('/journal')}>Log</Button></header>
    {b.recap ? <div className="recap">{!today && <p className="muted" style={{ fontSize: 13 }}>From {b.recap.day}</p>}<Md text={b.recap.body} /></div> : <p className="muted">The first briefing appears here once something has happened.</p>}
    {b.entries.length > 0 && <div><h3 className="row" style={{ fontSize: 13.5 }}>Since you left{b.entries.length > 3 && <Button small kind="quiet" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${b.entries.length}`}</Button>}</h3><Entries list={shown} dated /></div>}</section>
}

/** The captain says what is wanted; an agent makes it happen. */
export function OrderBox({ agents, to }: { agents: Agent[]; to?: Agent }) {
  const able = agents.filter(a => a.enabled && a.duty !== 'journal'), [text, setText] = useLocal(`order:${to?.id ?? ''}`, ''), [who, setWho] = useState(''), [busy, setBusy] = useState(false), box = useRef<HTMLTextAreaElement>(null), now = useRef(text)
  now.current = text
  const d = useDictation(w => setText(now.current = join(now.current, w))), a = to ?? able.find(x => x.id === who) ?? able.find(x => x.role === LEAD) ?? able[0]
  if (!a) return null
  const send = async () => {
    const said = join(now.current, d.finish()).trim(); if (!said || busy) return
    setBusy(true)
    const first = said.split(/\n|(?<=[.!?。！？])\s*/)[0].trim()
    if (await attempt(() => api('POST', '/api/tasks', { title: first.length > 90 ? `${first.slice(0, 88)}…` : first, brief: said, agent_id: a.id }))) { setText(''); toast(say.aye(a.name)) } else setText(said)
    setBusy(false); box.current?.focus()
  }
  return <div className="box order"><textarea ref={box} rows={2} value={text} aria-label={`Order for ${a.name}`} placeholder={`Tell ${a.name} what you want done`} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !(matchMedia('(pointer:coarse)').matches && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); void send() } }} /><Hearing d={d} />
    <footer><Mic d={d} />{!to && <Select title="Who gets the order" icon={L.UserRound} value={a.id} onChange={setWho} options={able.map(x => [x.id, `${x.name}${x.role ? `, ${x.role}` : ''}`])} />}<span className="grow" /><Button small kind="main" icon={L.ArrowUp} busy={busy} disabled={!text.trim() && !d.heard} onClick={send}>{say.order}</Button></footer></div>
}

/** Everything at work this moment, side by side: the crew's runs and the captain's own sessions, also those in another window. */
function AtWork({ agents, tasks, rows }: { agents: Agent[]; tasks?: Task[]; rows?: ReturnType<typeof useThreads> }) {
  const s = useAppState()!, up = tasks?.filter(t => t.status === 'ready' && t.agent_id && !(t.not_before > Date.now()) && t.depends.every(d => !tasks.some(x => x.id === d && !['done', 'canceled'].includes(x.status)))).length ?? 0
  const crew = s.live.map(l => ({ id: l.thread, a: agents.find(a => a.id === l.agent), title: tasks?.find(t => t.id === l.task)?.title ?? 'Working', who: agents.find(a => a.id === l.agent)?.name ?? '', since: l.since, waits: s.asks.some(k => k.thread === l.thread) }))
  const own = (rows ?? []).filter(t => ['running', 'busy', 'waiting', 'starting'].includes(stateOf(t))).map(t => ({ id: t.id, a: undefined, title: t.title, who: t.external ? t.external.app.replace('the Claude ', '') : say.you, since: 0, waits: stateOf(t) === 'waiting' })), all = [...crew, ...own]
  if (!all.length) return null
  return <section className="sec"><header><h2>At work now</h2><span className="muted" style={{ fontSize: 13 }}>{all.length > 1 ? `${all.length} side by side` : 'one session'}{up > 0 && `, ${plural(up, 'task')} up next`}{s.slots.low ? '. Short of memory, so nothing new starts' : crew.length >= s.slots.crew && up > 0 ? `. The crew takes ${s.slots.crew} at once` : ''}</span></header>
    <div className="now">{all.map(x => <Link key={x.id} to={`/threads/${x.id}`} className={x.waits ? 'waits' : ''} style={{ '--c': x.a ? `var(--c${x.a.color % 8})` : 'var(--muted)' } as any}>{x.a ? <Avatar agent={x.a} size={34} mood={x.waits ? 'confused' : 'working'} /> : <span className="sq"><L.SquareTerminal size={16} /></span>}<span className="grow"><b className="clip">{x.title}</b><small className="clip">{x.who}{x.waits ? ' · waits for your answer' : x.since ? ` · ${ago(x.since) === 'now' ? 'just started' : ago(x.since)}` : ''}</small></span><i /></Link>)}</div></section>
}

export function CrewStatus({ agents }: { agents: Agent[] }) {
  const feel = useMoods().data, s = useAppState(), tasks = useApi<Task[]>('/api/tasks', ['tasks', 'runs']).data, rows = useThreads()?.filter(t => !t.archived && !t.agentId && (t.external || t.state !== 'rest'))
  if (!s || !agents.length) return null
  return <><AtWork agents={agents} tasks={tasks} rows={rows} /><section className="sec"><header><h2>{say.team}</h2><Button small kind="quiet" icon={L.UsersRound} onClick={() => go('/team')}>Manage</Button></header><div className="sess">{agents.map(a => {
    const ls = s.live.filter(x => x.agent === a.id), l = ls[0], waits = ls.some(l => s.asks.some(k => k.thread === l.thread)), mine = tasks?.filter(t => t.agent_id === a.id) ?? [], t = mine.find(x => x.id === l?.task), next = mine.filter(x => x.status === 'ready').length, last = mine.filter(x => x.status === 'done').sort((x, y) => y.updated_at - x.updated_at)[0]
    return <Link key={a.id} to={`/team/${a.id}`} className={`mate ${waits ? 'waiting' : l ? 'running' : ''}`} style={{ '--c': `var(--c${a.color % 8})` } as any}><div className="row"><Avatar agent={a} size={54} state={waits ? 'waiting' : l ? 'running' : undefined} /><span className="grow" style={{ lineHeight: 1.3 }}><b className="clip" style={{ display: 'block' }}>{a.name}</b><small className="muted clip" style={{ display: 'block' }}>{a.role}</small></span></div><p className="muted clip" style={{ fontSize: 13 }}>{!a.enabled ? 'Off' : waits ? 'Waiting for you' : t ? ls.length > 1 ? `${ls.length} tasks at once` : t.title : feel && ['confused', 'worried', 'bored'].includes(feel[a.id]?.mood) ? feel[a.id].why : next ? `${plural(next, 'task')} up next` : last ? `Last: ${last.title}` : 'Standing by'}</p></Link> })}</div>
    {rows && rows.length > 0 && <p className="muted" style={{ fontSize: 13, marginTop: 10 }}><Link to="/threads?list">{plural(rows.length, 'session')} open outside the crew, {rows.filter(t => ['running', 'busy'].includes(stateOf(t))).length} working</Link></p>}</section></>
}
