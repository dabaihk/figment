// The home page is one queue: what needs the person, in the order it matters, answered in place.
// Below it the board and the crew, then pictures of what the team does without them.
import { ProviderNotice, dollars } from './backends.tsx'
import { Fragment, useEffect, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, clock, go, plural, span, toast, until, usd, useApi } from './store.ts'
import { Welcome } from './captain.tsx'
import { agentIcon, Avatar, Button, Empty, Link, Loading, PRIORITY, Stars, StatusChip, useAgents, useAppState, useEveryone, type Agent, type Icon } from './ui.tsx'
import { SnoozeMenu, Snoozed, type Deadline, type Sleeping } from './snooze.tsx'
import { Preview, RunReports } from './run-reports.tsx'
import { AskCard } from './asks.tsx'
import { Md } from './content.tsx'
import { PlansOut } from './codex.tsx'
import { say } from './voice.ts'
import { FollowUp } from './followup.tsx'
import { Proposed } from './setup.tsx'
import { CrewStatus, Greeting, LogLine, OrderBox } from './bridge.tsx'
import { Usage } from './usage.tsx'
import { BoardGlance } from './board.tsx'
import { Starter } from './starter.tsx'
import { Quartermaster } from './pip.tsx'

type QAct = { id: string; label: string; note?: 'may' | 'must'; said?: string }
type QItem = { acts: QAct[]; hint: string; key: string; level: 'decide' | 'read'; kind: string; priority: number; title: string; line: string; since: number; agent: string | null; agent_name: string | null; task: number | null; thread: string | null; report: number | null; unreadReports?: number; unreadIncidents?: number; ask?: any; holds: number; link: string; step?: number; body?: string }
type Digest = { from: number; runs: number; alone: number; waits: number; waited: number; median: number; leadAccepted: number; sentBack: number; handoffs: number; checkins: number; failed: number; cost: number; quiet: { run: number; task: number; title: string; agent: string; summary: string; outcome: string; verdict: string | null; at: number }[] }
export const useAttention = () => useApi<{ items: QItem[]; snoozed: number; snoozedItems?: Sleeping[]; digest: Digest }>('/api/attention', ['attention', 'agents'])
const KIND: Record<string, [Icon, string]> = { permission: [L.Hand, 'Permission'], question: [L.MessageCircleQuestion, 'Question'], plan: [L.Map, 'Plan'], help: [L.HandHelping, 'Needs a hand'], review: [L.Eye, 'Review'], blocked: [L.OctagonAlert, 'Blocked'], done: [L.CircleCheck, 'Finished'], report: [L.FileText, 'Report'], approval: [L.Stamp, 'Approval'], needs: [L.MessageCircleQuestion, 'Needs you'], setup: [L.UserRoundCog, 'Proposal'], flow: [L.Workflow, 'Workflow'], loop: [L.Repeat, 'Going round'], message: [L.Radio, 'Message'], other: [L.Bell, 'Waiting'] }

export function Home() {
  const q = useAttention(), s = useAppState(), agents = useAgents(), everyone = useEveryone(), [at, setAt] = useState<string>(), items = q.data?.items ?? [], i = Math.max(0, items.findIndex(x => x.key === at)), cur = items[i], [open, setOpen] = useState(false)
  const read = (keys: string[]) => attempt(async () => { await api('POST', '/api/attention/read', { keys }); return true })
  const next = () => setAt((items[i + 1] ?? items[i - 1])?.key)
  const [last, setLast] = useState<Deadline>(), [focus, setFocus] = useState<string>()
  const sleeping = q.data?.snoozedItems, deadline = sleeping?.[0]?.until
  useEffect(() => {
    const timer = deadline && setTimeout(q.reload, Math.max(0, deadline - Date.now()) + 200)
    addEventListener('focus', q.reload)
    return () => { if (timer) clearTimeout(timer); removeEventListener('focus', q.reload) }
  }, [deadline, q.reload])
  useEffect(() => {
    if (!focus) return
    const row = document.querySelector<HTMLButtonElement>(focus)
    if (row) { row.focus(); setFocus(undefined) }
  }, [focus, q.data])
  const snooze = async (until: number) => {
    if (until <= Date.now() + 300000) return toast('Choose a later return time.', true)
    const saved = await attempt(() => api<Deadline>('POST', '/api/attention/snooze', { key: cur.key, until }))
    if (!saved) return
    setLast(saved); setOpen(false); next(); q.reload()
    if (items.length === 1) setFocus('.deferred button')
  }
  const restore = async ({ key, until }: Deadline) => {
    const result = await attempt(() => api('POST', '/api/attention/unsnooze', { key, until }))
    q.reload()
    if (!result) return
    if (!result.restored) return toast('This item is already awake or settled.')
    setLast(undefined); setOpen(false); setAt(key); setFocus(`.qi[data-key="${CSS.escape(key)}"]`)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select,dialog,.menu') || e.metaKey || e.ctrlKey || e.altKey || !cur) return
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setAt(items[Math.min(items.length - 1, i + 1)].key) }
      if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setAt(items[Math.max(0, i - 1)].key) }
      if (e.key === 'e' && cur.level === 'read') { void read([cur.key]).then(ok => { if (ok) next() }) }
      if (e.key === 'o') go(cur.link)
      if (e.key === 's' && sleeping) void snooze(Date.now() + 3600000)
    }
    addEventListener('keydown', key); return () => removeEventListener('keydown', key)
  })
  if (!q.data || !s || !agents) return <Loading />
  const decide = items.filter(x => x.level === 'decide'), rest = items.filter(x => x.level === 'read'), who = (id: string | null) => (everyone ?? agents).find(a => a.id === id)
  const Row = (x: QItem) => { const [I, l] = KIND[x.kind] ?? KIND.other; return <button type="button" key={x.key} data-key={x.key} className={`qi ${x.key === cur?.key ? 'on' : ''}`} aria-current={x.key === cur?.key} onClick={() => { setAt(x.key); setOpen(true) }}><span className={`sq ${x.level}`}><I size={16} /></span><span className="grow"><b className="clip">{x.title}</b><small className="clip">{x.line || l}</small>
    {x.holds > 0 && <small className="holds">Holds up {plural(x.holds, 'task')}</small>}
    {!!x.unreadReports && <small>{plural(x.unreadReports, 'unread report')}{!!x.unreadIncidents && <strong> · {plural(x.unreadIncidents, 'incident')}</strong>}</small>}</span><span className="qm">{x.priority < 2 && <span className={`pr p${x.priority}`}>{PRIORITY[x.priority]}</span>}<time>{ago(x.since)}</time>{who(x.agent) && <Avatar agent={who(x.agent)} size={18} />}</span></button> }
  return <div className="page wide">
    <ProviderNotice />
    <PlansOut />
    {!s.captain.met && <Welcome />}
    <Greeting />
    {s.captain.met && <Usage prompt />}
    {agents.length ? <OrderBox agents={agents} /> : <Starter />}
    <Quartermaster key={s.project.id} project={s.project.id} empty={!agents.length} />
    <Snoozed items={sleeping ?? []} last={last} restore={restore} />
    {items.length ? <section className={`queue2 card ${open ? 'open' : ''}`} aria-label="What needs you"><div className="ql">
      {decide.length > 0 && <h2>{plural(decide.length, 'decision')}<small>work is standing still</small></h2>}{decide.map(Row)}
      {rest.length > 0 && <h2>To read<Button small kind="quiet" icon={L.CheckCheck} onClick={() => read(rest.map(r => r.key))}>Mark {plural(rest.length, 'listed item')} read</Button></h2>}{rest.map(Row)}
      </div>
      <div className="qd">{cur && <Detail key={cur.key} x={cur} snooze={sleeping ? snooze : undefined} agent={who(cur.agent)} onDone={next} onBack={() => setOpen(false)} />}</div>
    </section> : agents.length > 0 && !q.data.snoozed && <section className="card clear"><L.CircleCheckBig size={34} strokeWidth={1.6} /><div className="grow"><h1>{say.calm}</h1><p className="muted">{s.live.length ? 'See Sessions below for progress.' : say.idle}</p></div></section>}
    {(agents.length > 0 || items.length > 0) && <BoardGlance agents={agents} />}
    <CrewStatus agents={agents} />
    <Loop d={q.data.digest} agents={agents} />
    <Lanes agents={agents} />
    <LogLine />
  </div>
}

/** The ship's words for the usual ways out. A card may bring its own. */
const SAID: Record<string, string> = { accept: say.accepted, approve: say.accepted, reject: say.back }
const SIGN: Record<string, Icon> = { accept: L.Check, approve: L.Check, read: L.Check, settled: L.Check, reject: L.Undo2, again: L.RotateCcw, cancel: L.CircleSlash, stop: L.CircleSlash, decline: L.X, answer: L.Send }
const OPEN: Record<string, string> = { approval: 'Open the run', flow: 'Open the run', message: 'Answer' }
/** One card. The server says what kind it is and how it can be settled (`acts`), so there is a way out of every one, also of a kind this page has never heard of. */
function Detail({ x, agent, onDone, onBack, snooze }: { x: QItem; snooze?: (until: number) => void; agent?: Agent; onDone: () => void; onBack: () => void }) {
  const { data: task, error, reload } = useApi<any>(x.task && !x.report && !x.ask ? `/api/tasks/${x.task}` : null, ['tasks', 'runs', 'reports'])
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [I, label] = KIND[x.kind] ?? KIND.other
  const settle = async (a: QAct) => { setBusy(true); const r = await attempt(async () => { await api('POST', '/api/attention/settle', { key: x.key, act: a.id, note }); return true }, a.said ?? SAID[a.id]); setBusy(false); if (r) onDone() }
  const run = task?.runList?.[0], also = x.kind === 'review' ? 'accept' : x.kind === 'approval' ? 'approve' : undefined
  return <article><div className="qs"><header className="row" style={{ alignItems: 'flex-start', gap: 12 }}><span className="only-s"><Button small kind="quiet" icon={L.ChevronLeft} title="Back to the queue" onClick={onBack} /></span>{agent ? <Avatar agent={agent} size={52} /> : <span className={`sq ${x.level}`}><I size={17} /></span>}<div className="grow"><h1 style={{ fontSize: 18 }}>{x.title}</h1><p className="facts">{agent?.name ?? x.agent_name ?? (x.kind === 'approval' || x.kind === 'flow' ? 'Workflow' : x.kind === 'loop' ? 'Automatic work' : 'Your session')} · {label.toLowerCase()} · {x.level === 'decide' ? 'waiting' : 'since'} {ago(x.since)}{x.holds > 0 && <span className="chip warn"><L.Link2 size={12} />holds up {plural(x.holds, 'other task')}</span>}</p></div>
    {snooze && <SnoozeMenu onChoose={snooze} />}<Button small kind="quiet" icon={L.ArrowUpRight} title="Open in full (O)" onClick={() => go(x.link)} /></header>
    {x.ask ? <AskCard ask={x.ask} cwd={agent?.cwd ?? ''} by={x.agent} compact onDone={onDone} /> : error ? <div role="alert">{error} <Button onClick={reload}>Retry</Button></div> : x.task && !x.report && !task ? <Loading /> : <>
      {x.body !== undefined && <>{x.kind === 'approval' && <h3>{x.line}</h3>}<div className="said"><Md text={x.body || 'Nothing was handed over.'} /></div></>}
      {x.kind === 'setup' && <Proposed id={Number(x.key.split(':')[1])} />}
      {task && x.kind === 'blocked' && (run?.error || !run?.summary) && <div className="m-note error"><L.OctagonAlert size={15} /><span>{run?.error || task.commentList.at(-1)?.body || 'The run stopped without an explanation.'}</span></div>}
      {task && run?.summary && <div className="said"><Md text={run.summary} /></div>}
      {x.report ? <Preview id={x.report} /> : task && <RunReports task={task} key={task.last_run} />}
      {task?.acceptance && x.level === 'decide' && <details><summary className="lab">Done when</summary><Md text={task.acceptance} /></details>}
      {x.acts.some(a => a.note) && <textarea rows={x.kind === 'needs' ? 3 : 2} value={note} onChange={e => setNote(e.target.value)} placeholder={x.hint} aria-label={x.kind === 'needs' ? 'Answer' : 'Note'} />}</>}</div>
    {!x.ask && <footer>{x.acts.map((a, n) => <Fragment key={a.id}><Button kind={n ? undefined : 'main'} icon={SIGN[a.id]} busy={busy} disabled={a.note === 'must' && !note.trim()} onClick={() => settle(a)}>{a.label}</Button>{!n && (also || x.level === 'read') && <FollowUp of={x.key} by={x.agent} also={also} note={note} disabled={busy} onDone={onDone} />}</Fragment>)}
      {OPEN[x.kind] && <Button kind="quiet" icon={L.ArrowUpRight} onClick={() => go(x.link)}>{OPEN[x.kind]}</Button>}{x.thread && <Button kind="quiet" icon={L.MessageSquare} onClick={() => go(`/threads/${x.thread}`)}>Conversation</Button>}{run && x.kind !== 'blocked' && <span style={{ marginLeft: 'auto' }}><Stars value={run.rating} onRate={n => attempt(() => api('POST', `/api/runs/${run.id}/rate`, { rating: n }))} /></span>}</footer>}</article>
}
/** How much of the work went round without the person, and how long work waited for them. */
function Loop({ d, agents }: { d: Digest; agents: Agent[] }) {
  const [open, set] = useState(false); if (!d.runs && !d.waits) return null
  const share = d.runs ? d.alone / d.runs : 1
  return <section className="sec"><header><h2>Handled without you</h2><span className="muted" style={{ fontSize: 13 }}>{d.from > Date.now() - 6.9 * 864e5 ? ago(d.from) === 'now' ? 'since just now' : `since ${ago(d.from)} ago` : 'in the last 7 days'}</span><Button small icon={L.CheckCheck} onClick={() => attempt(() => api('POST', '/api/attention/caught-up'), 'Counting from now')}>Caught up</Button></header>
    <div className="card pad"><div className="loopbar" role="img" aria-label={`${d.alone} of ${d.runs} runs finished without you`}><i style={{ flexGrow: d.alone, background: 'var(--c2)' }} />{d.runs > d.alone && <i style={{ flexGrow: d.runs - d.alone, background: 'var(--warn-mark)' }} />}</div>
      <div className="legend" style={{ margin: '8px 0 14px' }}><span><i style={{ background: 'var(--c2)' }} /><b className="ink">{d.alone}</b> of {plural(d.runs, 'run')} stayed in the loop ({Math.round(share * 100)}%)</span>{d.runs > d.alone && <span><i style={{ background: 'var(--warn-mark)' }} /><b className="ink">{d.runs - d.alone}</b> needed you</span>}</div>
      <div className="loopf"><span><L.Hourglass size={16} /><b>{d.waits ? span(d.waited) : 'No wait'}</b><small>work stood still for you{d.waits > 1 ? `, ${span(d.median)} each time` : ''}</small></span><span><L.Scale size={16} /><b>{d.leadAccepted + d.sentBack}</b><small>reviewed by leads, {d.sentBack} sent back</small></span><span><L.ArrowRightLeft size={16} /><b>{d.handoffs}</b><small>hand-offs between agents</small></span><span><L.Coins size={16} /><b>{usd(d.cost)}</b><small>spent by the crew</small></span></div>
      {d.quiet.length > 0 && <Button small kind="quiet" icon={open ? L.ChevronDown : L.ChevronRight} onClick={() => set(!open)}>{open ? 'Hide' : 'Show'} what was done</Button>}</div>
    {open && <div className="card feed" style={{ marginTop: 8 }}>{d.quiet.map(r => <Link key={r.run} to={`/tasks/${r.task}`}><Avatar agent={agents.find(a => a.id === r.agent)} size={20} /><span className="grow"><b>{r.title}</b><span className="muted" style={{ display: 'block' }}>{r.summary}</span></span><time>{ago(r.at)}</time></Link>)}</div>}</section>
}

/** A day as lanes: each agent a line, each run a block, what is due ahead of the clock. */
export function Lanes({ agents }: { agents: Agent[] }) {
  const [now, tick] = useState(Date.now()), box = useRef<HTMLDivElement>(null), [w, setW] = useState(1000), [tip, setTip] = useState<{ x: number; y: number; t: string; s: string }>()
  useEffect(() => { const t = setInterval(() => tick(Date.now()), 30_000), r = new ResizeObserver(e => setW(Math.max(720, e[0].contentRect.width))); if (box.current) r.observe(box.current); return () => { clearInterval(t); r.disconnect() } }, [agents.length > 0])
  const hour = 3_600_000, from = Math.floor(now / hour) * hour - 15 * hour, to = from + 24 * hour, d = useApi<any>(`/api/timeline?from=${from}&to=${to}`, ['runs', 'triggers', 'tasks']).data
  if (!agents.length) return null
  const L0 = 132, H = 34, top = 24, x = (t: number) => L0 + (w - L0 - 12) * (t - from) / (to - from), h = top + agents.length * H + 6
  const show = (e: React.PointerEvent, t: string, s: string) => { const r = (e.currentTarget as Element).getBoundingClientRect(); setTip({ x: Math.min(innerWidth - 150, Math.max(150, r.x + r.width / 2)), y: r.y, t, s }) }
  return <section className="sec"><header><h2>The day</h2><div className="legend"><span><i style={{ background: 'var(--muted)' }} />Run</span><span><L.X size={12} />Failed or blocked</span><span><L.Diamond size={11} />Due</span></div></header><div className="card lanes" ref={box}><div className="lanes-in"><svg width={w} height={h} role="img" aria-label={`Runs of ${agents.length} agents over the last 15 hours and what is due in the next 9`}>
    {[...Array(9)].map((_, k) => { const t = from + k * 3 * hour; return <g key={k}><line x1={x(t)} x2={x(t)} y1={top} y2={h} stroke="var(--line)" /><text x={x(t) + 4} y={15} fontSize="11" fill="var(--faint)">{k < 8 && (x(now) - x(t) < -22 || x(now) - x(t) > 58) ? clock(t) : ''}</text></g> })}
    <rect x={x(now)} y={top} width={Math.max(0, w - 12 - x(now))} height={h - top} fill="var(--sunk)" opacity=".55" />
    {agents.map((a, r) => { const y = top + r * H, c = `var(--c${a.color % 8})`, I = agentIcon(a.icon); return <g key={a.id}><line x1={0} x2={w} y1={y + H} y2={y + H} stroke="var(--line)" /><I x={12} y={y + 9} width={16} height={16} color={c} /><text x={36} y={y + 21.5} fontSize="13" fontWeight="600" fill="var(--ink)">{a.name.length > 12 ? `${a.name.slice(0, 11)}…` : a.name}</text>
      {d?.runs.filter((n: any) => n.agent_id === a.id).map((n: any) => { const x0 = Math.max(L0, x(n.started_at)), x1 = Math.max(x0 + 7, x(n.ended_at ?? now)), bad = n.status === 'failed' || n.outcome === 'blocked'; return <g key={n.id} className="lane-run" onClick={() => go(`/tasks/${n.task_id}`)} onPointerEnter={e => show(e, n.title, `${clock(n.started_at)}, ${span((n.ended_at ?? now) - n.started_at)}, ${dollars(n.cost, n.billed)}${bad ? ', did not succeed' : n.ended_at ? '' : ', running'}`)} onPointerLeave={() => setTip(undefined)}><rect x={x0 - 4} y={y} width={x1 - x0 + 8} height={H} fill="transparent" /><rect x={x0} y={y + 9} width={x1 - x0} height={16} rx={4} fill={c} opacity={n.kind === 'task' ? 1 : 0.55} stroke="var(--surface)" strokeWidth="1">{!n.ended_at && <animate attributeName="opacity" values="1;.5;1" dur="1.6s" repeatCount="indefinite" />}</rect>{bad && <path d={`M${x1 + 4} ${y + 13}l8 8m0-8l-8 8`} stroke="var(--bad-mark)" strokeWidth="2" strokeLinecap="round" />}</g> })}
      {d?.due.filter((n: any) => n.agent_id === a.id && n.next_at < to).map((n: any) => <g key={n.id} className="lane-run" onClick={() => go(`/triggers/${n.id}`)} onPointerEnter={e => show(e, n.name, `Due at ${clock(n.next_at)}, ${until(n.next_at)}`)} onPointerLeave={() => setTip(undefined)}><rect x={x(n.next_at) - 12} y={y + 4} width={24} height={26} fill="transparent" /><rect x={x(n.next_at) - 5} y={y + 12} width={10} height={10} transform={`rotate(45 ${x(n.next_at)} ${y + 17})`} fill="var(--surface)" stroke={c} strokeWidth="2" /></g>)}</g> })}
    <line x1={x(now)} x2={x(now)} y1={top - 6} y2={h} stroke="var(--ink)" strokeWidth="1.5" /><text x={x(now)} y={13} fontSize="11" fontWeight="700" fill="var(--ink)" textAnchor="middle" paintOrder="stroke" stroke="var(--surface)" strokeWidth="6">now</text></svg></div>{tip && <div className="tip" style={{ left: tip.x, top: tip.y }}><b>{tip.t}</b>{tip.s}</div>}</div></section>
}
