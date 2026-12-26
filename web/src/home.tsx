// The home page is one queue: what needs the person, in the order it matters, answered in place.
// Below it the board and the crew, then pictures of what the team does without them.
import { useEffect, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, clock, go, plural, span, until, usd, useApi } from './store.ts'
import { Welcome } from './captain.tsx'
import { agentIcon, Avatar, Button, Empty, Link, Loading, Menu, PRIORITY, Stars, StatusChip, Tiles, useAgents, useAppState, useEveryone, type Agent, type Icon } from './ui.tsx'
import { AskCard } from './asks.tsx'
import { Md } from './content.tsx'
import { say } from './voice.ts'
import { FollowUp } from './followup.tsx'
import { SignIn } from './threads.tsx'
import { CrewStatus, Greeting, LogLine, OrderBox } from './bridge.tsx'
import { BoardGlance } from './board.tsx'
import { Starter } from './starter.tsx'
import { Quartermaster } from './pip.tsx'

type QItem = { key: string; level: 'decide' | 'read'; kind: string; priority: number; title: string; line: string; since: number; agent: string | null; agent_name: string | null; task: number | null; thread: string | null; report: number | null; ask?: any; holds: number; link: string; step?: number; body?: string }
type Digest = { from: number; runs: number; alone: number; waits: number; waited: number; median: number; leadAccepted: number; sentBack: number; handoffs: number; checkins: number; failed: number; cost: number; quiet: { run: number; task: number; title: string; agent: string; summary: string; outcome: string; verdict: string | null; at: number }[] }
export const useAttention = () => useApi<{ items: QItem[]; snoozed: number; digest: Digest }>('/api/attention', ['attention', 'agents'])
const KIND: Record<string, [Icon, string]> = { permission: [L.Hand, 'Permission'], question: [L.MessageCircleQuestion, 'Question'], plan: [L.Map, 'Plan'], review: [L.Eye, 'Review'], blocked: [L.OctagonAlert, 'Blocked'], done: [L.CircleCheck, 'Finished'], report: [L.FileText, 'Report'], approval: [L.Stamp, 'Approval'], needs: [L.MessageCircleQuestion, 'Needs you'], setup: [L.UserRoundCog, 'Proposal'], flow: [L.Workflow, 'Workflow'], message: [L.Radio, 'Message'] }

export function Home() {
  const q = useAttention(), s = useAppState(), agents = useAgents(), everyone = useEveryone(), [at, setAt] = useState<string>(), items = q.data?.items ?? [], i = Math.max(0, items.findIndex(x => x.key === at)), cur = items[i], [open, setOpen] = useState(false)
  const read = (keys: string[]) => attempt(() => api('POST', '/api/attention/read', { keys }))
  const next = () => setAt((items[i + 1] ?? items[i - 1])?.key)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select,dialog,.menu') || e.metaKey || e.ctrlKey || e.altKey || !cur) return
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setAt(items[Math.min(items.length - 1, i + 1)].key) }
      if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setAt(items[Math.max(0, i - 1)].key) }
      if (e.key === 'e' && cur.level === 'read') { void read([cur.key]); next() }
      if (e.key === 'o') go(cur.link)
      if (e.key === 's') { void attempt(() => api('POST', '/api/attention/snooze', { key: cur.key, minutes: 60 }), 'Back in an hour'); next() }
    }
    addEventListener('keydown', key); return () => removeEventListener('keydown', key)
  })
  if (!q.data || !s || !agents) return <Loading />
  const decide = items.filter(x => x.level === 'decide'), rest = items.filter(x => x.level === 'read'), who = (id: string | null) => (everyone ?? agents).find(a => a.id === id)
  const Row = (x: QItem) => { const [I, l] = KIND[x.kind] ?? KIND.report; return <button type="button" key={x.key} className={`qi ${x.key === cur?.key ? 'on' : ''}`} aria-current={x.key === cur?.key} onClick={() => { setAt(x.key); setOpen(true) }}><span className={`sq ${x.level}`}><I size={16} /></span><span className="grow"><b className="clip">{x.title}</b><small className="clip">{x.line || l}</small></span><span className="qm">{x.priority < 2 && <span className={`pr p${x.priority}`}>{PRIORITY[x.priority]}</span>}<time>{ago(x.since)}</time>{who(x.agent) && <Avatar agent={who(x.agent)} size={18} />}</span></button> }
  return <div className="page wide">
    {!s.account?.signedIn && <div style={{ marginBottom: 18 }}><SignIn /></div>}
    {!s.captain.met && <Welcome />}
    <Greeting />
    {agents.length ? <OrderBox agents={agents} /> : <Starter />}
    <Quartermaster key={s.project.id} project={s.project.id} empty={!agents.length} />
    {items.length ? <section className={`queue2 card ${open ? 'open' : ''}`} aria-label="What needs you"><div className="ql">
      {decide.length > 0 && <h2>{plural(decide.length, 'decision')}<small>work is standing still</small></h2>}{decide.map(Row)}
      {rest.length > 0 && <h2>To read<Button small kind="quiet" icon={L.CheckCheck} onClick={() => read(rest.map(r => r.key))}>Mark all read</Button></h2>}{rest.map(Row)}
      {q.data.snoozed > 0 && <p className="muted" style={{ padding: '8px 14px', fontSize: 12.5 }}>{q.data.snoozed} snoozed</p>}</div>
      <div className="qd">{cur && <Detail key={cur.key} x={cur} agent={who(cur.agent)} onDone={next} onBack={() => setOpen(false)} onRead={() => { void read([cur.key]); next() }} />}</div>
    </section> : agents.length > 0 && <section className="card clear"><L.CircleCheckBig size={34} strokeWidth={1.6} /><div className="grow"><h1>{say.calm}</h1><p className="muted">{s.live.length ? `${plural(s.live.length, 'run is', 'runs are')} under way. You will see it here when one needs a decision.` : say.idle}{q.data.snoozed ? ` ${q.data.snoozed} snoozed.` : ''}</p></div></section>}
    {(agents.length > 0 || items.length > 0) && <BoardGlance agents={agents} />}
    <CrewStatus agents={agents} />
    <Loop d={q.data.digest} agents={agents} />
    <Lanes agents={agents} />
    <LogLine />
  </div>
}

function Detail({ x, agent, onDone, onBack, onRead }: { x: QItem; agent?: Agent; onDone: () => void; onBack: () => void; onRead: () => void }) {
  const task = useApi<any>(x.task ? `/api/tasks/${x.task}` : null, ['tasks', 'runs']).data, [note, setNote] = useState(''), [busy, setBusy] = useState(false), rep = x.report ?? task?.reportList?.[0]?.id, report = useApi<any>(rep && x.kind !== 'permission' && x.kind !== 'question' ? `/api/reports/${rep}` : null).data, [I, label] = KIND[x.kind] ?? KIND.report
  const review = async (verdict: string) => { setBusy(true); const r = await attempt(() => api('POST', `/api/tasks/${x.task}/review`, { verdict, note }), verdict === 'accept' ? say.accepted : say.back); setBusy(false); if (r) onDone() }
  const run = task?.runList?.[0], answer = async (yes: boolean) => { setBusy(true); const r = await attempt(() => api('POST', `/api/steps/${x.step}/answer`, { yes, note }), yes ? say.accepted : say.back); setBusy(false); if (r) onDone() }
  const reply = async () => { setBusy(true); const r = await attempt(async () => { await api('POST', `/api/threads/${x.thread}/send`, { text: note }); return true }, 'Sent'); setBusy(false); if (r) onDone() }
  return <article><div className="qs"><header className="row" style={{ alignItems: 'flex-start', gap: 12 }}><span className="only-s"><Button small kind="quiet" icon={L.ChevronLeft} title="Back to the queue" onClick={onBack} /></span>{agent ? <Avatar agent={agent} size={52} /> : <span className={`sq ${x.level}`}><I size={17} /></span>}<div className="grow"><h1 style={{ fontSize: 18 }}>{x.title}</h1><p className="facts">{agent?.name ?? (x.kind === 'approval' || x.kind === 'flow' ? 'Workflow' : 'Your session')} · {label.toLowerCase()} · {x.level === 'decide' ? 'waiting' : 'since'} {ago(x.since)}{x.holds > 0 && <span className="chip warn"><L.Link2 size={12} />holds up {plural(x.holds, 'other task')}</span>}</p></div>
    <Menu button={o => <Button small kind="quiet" icon={L.Clock} title="Snooze" onClick={o} />} items={[['An hour', 60], ['This evening', Math.max(30, Math.round((new Date().setHours(19, 0, 0, 0) - Date.now()) / 60000))], ['Tomorrow morning', Math.round((new Date(Date.now() + 864e5).setHours(8, 30, 0, 0) - Date.now()) / 60000)]].map(([l, m]) => ({ label: l as string, icon: L.Clock, run: () => { void attempt(() => api('POST', '/api/attention/snooze', { key: x.key, minutes: m }), 'Snoozed'); onDone() } }))} /><Button small kind="quiet" icon={L.ArrowUpRight} title="Open in full (O)" onClick={() => go(x.link)} /></header>
    {x.ask ? <AskCard ask={x.ask} cwd={agent?.cwd ?? ''} by={x.agent} compact onDone={onDone} /> : x.task && !task ? <Loading /> : <>
      {x.body !== undefined && <>{x.kind === 'approval' && <h3>{x.line}</h3>}<div className="said"><Md text={x.body || 'Nothing was handed over.'} /></div>{x.step && <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="A note. It goes on with the work." aria-label="Note" />}{x.kind === 'needs' && <textarea rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="Your answer. The session goes on with it." aria-label="Answer" />}</>}
      {task && x.kind === 'blocked' && (run?.error || !run?.summary) && <div className="m-note error"><L.OctagonAlert size={15} /><span>{run?.error || task.commentList.at(-1)?.body || 'The run stopped without an explanation.'}</span></div>}
      {task && run?.summary && <div className="said"><Md text={run.summary} /></div>}
      {report && <div className="rbody"><h2>{report.title}</h2><Tiles metrics={report.metrics} /><Md text={report.body} /></div>}
      {task?.acceptance && x.level === 'decide' && <details><summary className="lab">Done when</summary><Md text={task.acceptance} /></details>}
      {task && x.level === 'decide' && <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder={x.kind === 'blocked' ? 'What should the agent do? It is sent with the task when it runs again.' : 'A note for the agent (needed to send it back)'} aria-label="Note" />}</>}</div>
    <footer>{x.step && <><Button kind="main" icon={L.Check} busy={busy} onClick={() => answer(true)}>Approve</Button><FollowUp of={x.key} also="approve" note={note} disabled={busy} onDone={onDone} /><Button icon={L.Undo2} busy={busy} onClick={() => answer(false)}>Send back</Button></>}{x.kind === 'needs' && <><Button kind="main" icon={L.Send} busy={busy} disabled={!note.trim()} onClick={reply}>Answer</Button><Button icon={L.Check} onClick={onRead}>Settled</Button></>}{x.kind === 'setup' && <Button kind="main" icon={L.Eye} onClick={() => go(x.link)}>Look it over</Button>}{x.body !== undefined && !['needs', 'setup'].includes(x.kind) && <Button kind="quiet" icon={L.ArrowUpRight} onClick={() => go(x.link)}>{x.kind === 'message' ? 'Answer' : 'Open the run'}</Button>}{task && x.level === 'decide' && !x.ask && <>{x.kind === 'review' ? <Button kind="main" icon={L.Check} busy={busy} onClick={() => review('accept')}>Accept</Button> : <Button kind="main" icon={L.RotateCcw} busy={busy} onClick={async () => { if (note.trim()) await attempt(() => api('POST', `/api/tasks/${x.task}/comment`, { body: note })); if (await attempt(() => api('PUT', `/api/tasks/${x.task}`, { status: 'ready' }), 'It will run again')) onDone() }}>Run again</Button>}{x.kind === 'review' && <FollowUp of={x.key} by={x.agent} also="accept" note={note} disabled={busy} onDone={onDone} />}{x.kind === 'review' ? <Button icon={L.Undo2} busy={busy} disabled={!note.trim()} onClick={() => review('reject')}>Send back</Button> : <Button icon={L.CircleSlash} onClick={async () => { if (await attempt(() => api('PUT', `/api/tasks/${x.task}`, { status: 'canceled' }), 'Task canceled')) onDone() }}>Give up on it</Button>}</>}
      {x.level === 'read' && <Button kind="main" icon={L.Check} onClick={onRead}>Read</Button>}{x.level === 'read' && <FollowUp of={x.key} by={x.agent} onDone={onDone} />}{x.thread && !x.ask && <Button kind="quiet" icon={L.MessageSquare} onClick={() => go(`/threads/${x.thread}`)}>Conversation</Button>}{run && x.kind !== 'blocked' && !x.ask && <span style={{ marginLeft: 'auto' }}><Stars value={run.rating} onRate={n => attempt(() => api('POST', `/api/runs/${run.id}/rate`, { rating: n }))} /></span>}</footer></article>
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
      {d?.runs.filter((n: any) => n.agent_id === a.id).map((n: any) => { const x0 = Math.max(L0, x(n.started_at)), x1 = Math.max(x0 + 7, x(n.ended_at ?? now)), bad = n.status === 'failed' || n.outcome === 'blocked'; return <g key={n.id} className="lane-run" onClick={() => go(`/tasks/${n.task_id}`)} onPointerEnter={e => show(e, n.title, `${clock(n.started_at)}, ${span((n.ended_at ?? now) - n.started_at)}, ${usd(n.cost)}${bad ? ', did not succeed' : n.ended_at ? '' : ', running'}`)} onPointerLeave={() => setTip(undefined)}><rect x={x0 - 4} y={y} width={x1 - x0 + 8} height={H} fill="transparent" /><rect x={x0} y={y + 9} width={x1 - x0} height={16} rx={4} fill={c} opacity={n.kind === 'task' ? 1 : 0.55} stroke="var(--surface)" strokeWidth="1">{!n.ended_at && <animate attributeName="opacity" values="1;.5;1" dur="1.6s" repeatCount="indefinite" />}</rect>{bad && <path d={`M${x1 + 4} ${y + 13}l8 8m0-8l-8 8`} stroke="var(--bad-mark)" strokeWidth="2" strokeLinecap="round" />}</g> })}
      {d?.due.filter((n: any) => n.agent_id === a.id && n.next_at < to).map((n: any) => <g key={n.id} className="lane-run" onClick={() => go(`/triggers/${n.id}`)} onPointerEnter={e => show(e, n.name, `Due at ${clock(n.next_at)}, ${until(n.next_at)}`)} onPointerLeave={() => setTip(undefined)}><rect x={x(n.next_at) - 12} y={y + 4} width={24} height={26} fill="transparent" /><rect x={x(n.next_at) - 5} y={y + 12} width={10} height={10} transform={`rotate(45 ${x(n.next_at)} ${y + 17})`} fill="var(--surface)" stroke={c} strokeWidth="2" /></g>)}</g> })}
    <line x1={x(now)} x2={x(now)} y1={top - 6} y2={h} stroke="var(--ink)" strokeWidth="1.5" /><text x={x(now)} y={13} fontSize="11" fontWeight="700" fill="var(--ink)" textAnchor="middle" paintOrder="stroke" stroke="var(--surface)" strokeWidth="6">now</text></svg></div>{tip && <div className="tip" style={{ left: tip.x, top: tip.y }}><b>{tip.t}</b>{tip.s}</div>}</div></section>
}
