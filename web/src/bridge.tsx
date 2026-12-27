// What the captain meets on the bridge: a greeting, a place to give orders, and the crew at a glance.
import { useEffect, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, clock, go, plural, toast, until, useApi, useLocal } from './store.ts'
import { Avatar, Button, Link, Select, useAppState, useMoods, type Agent, type Task } from './ui.tsx'
import { Md } from './content.tsx'
import { Hearing, join, Mic, useDictation } from './dictation.tsx'
import { ProviderNotice } from './backends.tsx'
import { stateOf, useThreads } from './threads.tsx'
import { Schedule, type Spec } from './triggers.tsx'
import { LEAD, posts, say } from './voice.ts'

export const orderOf = (a: Agent, s: NonNullable<(typeof posts)[number]['schedule']>) => ({ name: `${a.name}'s check-in`, kind: s.kind, spec: s.kind === 'cron' ? { cron: s.cron } : { minutes: s.minutes }, agent_id: a.id, action: { type: 'checkin' } })

/** A task an agent does again and again: a schedule that puts it on its desk each time. */
export const recurring = ({ agent_id, ...task }: { title: string; agent_id: string; [k: string]: unknown }, s: Spec) => ({ name: task.title, kind: s.kind, spec: s.kind === 'cron' ? { cron: s.cron } : { minutes: s.minutes }, agent_id, action: { type: 'task', ...task } })

type Entry = { id: number; at: number; day: string; text: string; agent_id: string | null }
type Brief = { recap: { day: string } | null; entries: Entry[] }
export const Entries = ({ list, dated }: { list: Entry[]; dated?: boolean }) => <ol className="logbook">{list.map(e => <li key={e.id}><time title={new Date(e.at).toLocaleString()}>{dated && new Date(e.at).toDateString() !== new Date().toDateString() && `${new Date(e.at).toLocaleDateString([], { weekday: 'short' })} `}{clock(e.at)}</time><Md text={e.text} /></li>)}</ol>

/** Says hello, and tells the server that the captain is here. */
export function Greeting() {
  const s = useAppState()!, h = new Date().getHours()
  useEffect(() => {
    const look = () => { if (!document.hidden) void api('POST', '/api/attend').catch(() => {}) }
    look(); const t = setInterval(look, 60_000); document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, [])
  return <h1 className="hello">{h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}, {say.captain(s.captain.name)}</h1>
}
/** All the bridge says about the log: that there is something in it. */
export function LogLine() {
  const b = useApi<Brief>('/api/briefing', ['journal']).data
  if (!b?.recap) return null
  return <p className="quiet-line"><Link to="/journal"><L.NotebookPen size={14} />{b.entries.length ? `${plural(b.entries.length, 'new entry', 'new entries')} in the log since you left` : 'Read the log'}</Link></p>
}

/** The captain says what is wanted; an agent makes it happen. */
export function OrderBox({ agents, to }: { agents: Agent[]; to?: Agent }) {
  const s = useAppState(), [plan, setPlan] = useState<Spec>(), able = agents.filter(a => a.enabled), [text, setText] = useLocal(`order:${to?.id ?? ''}`, ''), [who, setWho] = useState(''), [busy, setBusy] = useState(false), box = useRef<HTMLTextAreaElement>(null), now = useRef(text)
  now.current = text
  const d = useDictation(w => setText(now.current = join(now.current, w)), { get: () => now.current, set: t => setText(now.current = t) }), a = to ?? able.find(x => x.id === who) ?? able.find(x => x.role === LEAD) ?? able[0]
  if (!a) return null
  const send = async () => {
    const said = join(now.current, d.finish()).trim(); if (!said || busy) return
    setBusy(true)
    const first = said.split(/\n|(?<=[.!?。！？])\s*/)[0].trim()
    const title = first.length > 90 ? `${first.slice(0, 88)}…` : first
    if (await attempt(() => plan ? api('POST', '/api/triggers', recurring({ title, brief: said, agent_id: a.id }, plan)) : api('POST', '/api/tasks', { title, brief: said, agent_id: a.id }))) { setText(''); setPlan(undefined); toast(say.aye(a.name)) } else setText(said)
    setBusy(false); box.current?.focus()
  }
  return <div className="box order"><textarea ref={box} rows={2} value={text} aria-label={`Order for ${a.name}`} placeholder={`Tell ${a.name} what you want done`} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !(matchMedia('(pointer:coarse)').matches && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); void send() } }} /><Hearing d={d} />
    <ProviderNotice agent={a} />
    <footer><Mic d={d} />{!to && <Select title="Who gets the order" icon={L.UserRound} value={a.id} onChange={setWho} options={able.map(x => [x.id, `${x.name}${x.role ? `, ${x.role}` : ''}`])} />}{s && <Schedule value={plan} onChange={setPlan} tz={s.timezone} optional />}<span className="grow" /><Button small kind="main" icon={L.ArrowUp} busy={busy} disabled={!text.trim() && !d.heard} onClick={send}>{say.order}</Button></footer></div>
}

/** Everything at work this moment, side by side: the crew's runs and the captain's own sessions, also those in another window. */
function AtWork({ agents, tasks, rows }: { agents: Agent[]; tasks?: Task[]; rows?: ReturnType<typeof useThreads> }) {
  const s = useAppState()!, up = tasks?.filter(t => t.status === 'ready' && t.agent_id && !(t.not_before > Date.now()) && t.depends.every(d => !tasks.some(x => x.id === d && !['done', 'canceled'].includes(x.status)))).length ?? 0
  const crew = s.live.filter(l => agents.some(a => a.id === l.agent)).map(l => ({ id: l.thread, a: agents.find(a => a.id === l.agent), title: tasks?.find(t => t.id === l.task)?.title ?? 'Working', who: agents.find(a => a.id === l.agent)?.name ?? '', since: l.since, waits: s.asks.some(k => k.thread === l.thread) }))
  const own = (rows ?? []).filter(t => ['running', 'busy', 'waiting', 'starting'].includes(stateOf(t))).map(t => ({ id: t.id, a: undefined, title: t.title, who: t.external ? t.external.app.replace('the Claude ', '') : say.you, since: 0, waits: stateOf(t) === 'waiting' })), all = [...crew, ...own].sort((a, b) => Number(a.waits) - Number(b.waits))
  const waiting = all.filter(x => x.waits).length
  if (!all.length) return null
  return <section className="sec"><header><h2>Sessions</h2><span className="muted" style={{ fontSize: 13 }}>{all.length - waiting} running · {waiting} waiting for you{up > 0 && `, ${plural(up, 'task')} up next`}{s.slots.low ? '. Short of memory, so nothing new starts' : s.slots.working >= s.slots.crew && up > 0 ? `. The crew takes ${s.slots.crew} at once` : ''}</span></header>
    <div className="now">{all.map(x => <Link key={x.id} to={`/threads/${x.id}`} className={x.waits ? 'waits' : ''} style={{ '--c': x.a ? `var(--c${x.a.color % 8})` : 'var(--muted)' } as any}>{x.a ? <Avatar agent={x.a} size={34} mood={x.waits ? 'confused' : 'working'} /> : <span className="sq"><L.SquareTerminal size={16} /></span>}<span className="grow"><b className="clip">{x.title}</b><small className="clip">{x.who}{x.waits ? ' · waits for your answer' : x.since ? ` · ${ago(x.since) === 'now' ? 'just started' : ago(x.since)}` : ''}</small></span><i /></Link>)}</div></section>
}

export function CrewStatus({ agents }: { agents: Agent[] }) {
  const feel = useMoods().data, s = useAppState(), tasks = useApi<Task[]>('/api/tasks', ['tasks', 'runs']).data, rows = useThreads()?.filter(t => !t.archived && !t.agentId && (t.external || t.state !== 'rest'))
  if (!s) return null
  if (!agents.length) return <AtWork agents={agents} tasks={tasks} rows={rows} />
  return <><AtWork agents={agents} tasks={tasks} rows={rows} /><section className="sec"><header><h2>{say.team}</h2><Button small kind="quiet" icon={L.UsersRound} onClick={() => go('/team')}>Manage</Button></header><div className="sess">{agents.map(a => {
    const ls = s.live.filter(x => x.agent === a.id), l = ls[0], waits = ls.some(l => s.asks.some(k => k.thread === l.thread)), mine = tasks?.filter(t => t.agent_id === a.id) ?? [], t = mine.find(x => x.id === l?.task), next = mine.filter(x => x.status === 'ready').length, last = mine.filter(x => x.status === 'done').sort((x, y) => y.updated_at - x.updated_at)[0]
    return <Link key={a.id} to={`/team/${a.id}`} className={`mate ${waits ? 'waiting' : l ? 'running' : ''}`} style={{ '--c': `var(--c${a.color % 8})` } as any}><div className="row"><Avatar agent={a} size={54} state={waits ? 'waiting' : l ? 'running' : undefined} /><span className="grow" style={{ lineHeight: 1.3 }}><b className="clip" style={{ display: 'block' }}>{a.name}</b><small className="muted clip" style={{ display: 'block' }}>{a.role}</small></span></div><p className="muted clip" style={{ fontSize: 13 }}>{!a.enabled ? 'Off' : waits ? 'Waiting for you' : t ? ls.length > 1 ? `${ls.length} tasks at once` : t.title : feel && ['confused', 'worried', 'bored'].includes(feel[a.id]?.mood) ? feel[a.id].why : next ? `${plural(next, 'task')} up next` : last ? `Last: ${last.title}` : 'Standing by'}</p></Link> })}</div>
    {rows && rows.length > 0 && <p className="muted" style={{ fontSize: 13, marginTop: 10 }}><Link to="/threads?list">{plural(rows.length, 'session')} open outside the crew, {rows.filter(t => ['running', 'busy'].includes(stateOf(t))).length} working</Link></p>}</section></>
}
