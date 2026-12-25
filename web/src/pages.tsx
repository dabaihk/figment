// Reports, files, activity, settings.
import { lazy, Suspense, useEffect, useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, go, plural, toast, until, useApi, useLocal, useRoute, when } from './store.ts'
import { Avatar, Button, confirm, Empty, Head, Link, Loading, Select, Switch, Tabs, Tiles, useAgents, useAppState, type Icon } from './ui.tsx'
import { Md } from './content.tsx'
import { Tree } from './tree.tsx'
import { Changes, Terminals } from './panels.tsx'
import { say } from './voice.ts'
import { SignIn } from './threads.tsx'
import { Entries } from './bridge.tsx'
const Editor = lazy(() => import('./editor.tsx'))
const KIND: Record<string, Icon> = { report: L.FileText, finding: L.Lightbulb, plan: L.Map, review: L.Scale, incident: L.Siren }

function LogTabs({ on }: { on: 'journal' | 'reports' }) { return <Tabs value={on} onChange={k => go(`/${k}`)} tabs={[['journal', 'Journal', L.NotebookPen], ['reports', 'Reports', L.FileText]]} /> }
type Day = { day: string; recap: { body: string; updated_at: number } | null; entries: any[] }
export function Journal() {
  const first = useApi<Day[]>('/api/journal', ['journal']).data, [older, setOlder] = useState<Day[]>([]), [end, setEnd] = useState(false), days = [...(first ?? []), ...older.filter(o => !first?.some(d => d.day === o.day))]
  if (!first) return <Loading />
  const more = () => attempt(async () => { const r = await api<Day[]>('GET', `/api/journal?before=${days.at(-1)!.day}`); setOlder(o => [...o, ...r]); if (r.length < 7) setEnd(true) })
  return <div className="page" style={{ maxWidth: 880 }}><Head title={say.log} sub="What happened, in order of time, written by the log keeper."><LogTabs on="journal" />{days.length > 0 && <a className="btn plain" href="/api/journal.md"><L.Download size={16} />Download</a>}<Button icon={L.PenLine} onClick={() => attempt(() => api('POST', '/api/journal/write'), 'The log is being written')}>Write now</Button></Head>
    {!days.length ? <div className="card"><Empty icon={L.NotebookPen} title="The log is empty" action={<Button onClick={() => go('/')}>Go to the {say.home.toLowerCase()}</Button>}>The log keeper writes here several times a day, and whenever you arrive after being away.</Empty></div> : days.map(d => <section key={d.day} className="sec day"><header><h2>{new Date(`${d.day}T12:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</h2></header>{d.recap && <div className="card pad recap"><Md text={d.recap.body} /></div>}<Entries list={d.entries} /></section>)}
    {days.length >= 7 && !end && <Button icon={L.History} onClick={more}>Earlier days</Button>}</div>
}
export function Reports() {
  const list = useApi<any[]>('/api/reports', ['reports']).data, agents = useAgents(), [q, set] = useState('')
  if (!list || !agents) return <Loading />
  const show = list.filter(r => `${r.title} ${r.excerpt}`.toLowerCase().includes(q.toLowerCase())), unread = list.filter(r => !r.read_at)
  return <div className="page"><Head title={say.log} sub="What the crew wrote for you to read."><LogTabs on="reports" />{unread.length > 0 && <Button icon={L.CheckCheck} onClick={() => attempt(() => api('POST', '/api/attention/read', { keys: unread.map(r => `report:${r.id}`) }))}>Mark {unread.length} read</Button>}<input style={{ width: 220 }} value={q} onChange={e => set(e.target.value)} placeholder="Search reports" aria-label="Search reports" /></Head>
    <div className="card">{!show.length ? <Empty icon={L.FileText} title={q ? 'No report matches' : 'No reports yet'}>{!q && 'Agents file a report when a result is worth reading.'}</Empty> : show.map(r => { const a = agents.find(x => x.id === r.agent_id), I = KIND[r.kind] ?? L.FileText; return <Link key={r.id} to={`/reports/${r.id}`} className={`rep ${r.read_at ? '' : 'unread'}`}><span className="sq" style={r.kind === 'incident' ? { color: 'var(--bad)' } : undefined}><I size={17} /></span><div><h3>{r.title}</h3><p>{r.excerpt.replace(/[#*|`>-]+/g, ' ').replace(/\s+/g, ' ')}</p></div><div className="row muted" style={{ fontSize: 12.5, alignSelf: 'start' }}>{a && <Avatar agent={a} size={22} />}{ago(r.created_at)}</div></Link> })}</div></div>
}
export function ReportPage({ id }: { id: number }) {
  const { data: r, error } = useApi<any>(`/api/reports/${id}`), agents = useAgents(), a = agents?.find(x => x.id === r?.agent_id)
  useEffect(() => { if (r && !r.read_at) void api('POST', '/api/attention/read', { keys: [`report:${id}`] }).catch(() => {}) }, [r?.id])
  if (error) return <div className="page"><Empty icon={L.FileText} title="This report does not exist" action={<Button onClick={() => go('/reports')}>All reports</Button>} /></div>
  if (!r) return <Loading />
  return <div className="page" style={{ maxWidth: 820 }}><Head back={['/reports', 'Reports']} title={r.title} sub={<span className="facts">{a && <Link to={`/team/${a.id}`} className="row"><Avatar agent={a} size={20} />{a.name}</Link>}{when(r.created_at)}{r.task_id && <Link to={`/tasks/${r.task_id}`}>T-{r.task_id}</Link>}</span>}>{r.task_id && <Button icon={L.CornerDownRight} onClick={() => go(`/board/new?title=${encodeURIComponent(`Follow up: ${r.title}`)}${a ? `&agent=${a.id}` : ''}`)}>Follow up</Button>}<Button kind="quiet" icon={L.Trash2} title="Delete this report" onClick={async () => { if (await confirm('Delete this report?', 'It cannot be brought back.', 'Delete')) { await attempt(() => api('DELETE', `/api/reports/${id}`)); go('/reports') } }} /></Head><Tiles metrics={r.metrics} /><Md text={r.body} /></div>
}
export function Files() {
  const { q } = useRoute(), s = useAppState(), [root, setRoot] = useLocal('files-root', ''), [tab, setTab] = useLocal<'files' | 'changes'>('files-tab', 'files'), path = q.get('path') ?? undefined, term = q.get('tab') === 'terminal'
  if (!s) return <Loading />
  const inside = path && s.roots.find(r => path.startsWith(r)), dir = root || (path && !inside ? s.cwd : s.cwd), folders = [...new Set([dir, ...s.roots, ...s.folders])]
  return <div className={`browser ${path || term ? 'open' : ''}`}><aside><header><Select title="Folder" icon={L.Folder} value={dir} onChange={setRoot} options={folders.map(f => [f, f.replace(/^\/(root|home\/[^/]+|Users\/[^/]+)(?=\/|$)/, '~')])} /><Tabs value={term ? ('terminal' as any) : tab} onChange={k => { if ((k as string) === 'terminal') go('/files?tab=terminal'); else { setTab(k); if (term) go('/files') } }} tabs={[['files', 'Files', L.FolderTree], ['changes', 'Changes', L.GitCompare], ['terminal' as any, 'Terminal', L.SquareTerminal]]} /></header>{tab === 'files' || term ? <div className="scroll"><Tree key={dir} root={dir} current={path?.split('#')[0]} onOpen={p => go(`/files?path=${encodeURIComponent(p)}`)} /></div> : <Changes cwd={dir} />}</aside>
    <div className="editor">{term ? <Terminals cwd={dir} /> : path ? <Suspense fallback={<Loading />}><Editor key={path} path={q.get('line') ? `${path}#${q.get('line')}` : path} onBack={() => go('/files')} /></Suspense> : <Empty icon={L.FileCode} title="Pick a file">Read it, edit it, or search inside every file of the folder.</Empty>}</div></div>
}
const LIMIT: Record<string, string> = { five_hour: '5 hour window', seven_day: 'Week', seven_day_opus: 'Week, Opus', seven_day_sonnet: 'Week, Sonnet', overage: 'Extra usage' }
export function Settings() {
  const s = useAppState(), [theme, setTheme] = useLocal('theme', 'dark'), [notify, setNotify] = useLocal('notify', false), events = useApi<any[]>('/api/events?limit=80', ['tasks', 'runs', 'triggers', 'reports']).data
  if (!s) return <Loading />
  const limits = Object.entries(s.limits).filter(([, l]: any) => l.utilization != null && (!l.resetsAt || l.resetsAt * 1000 > Date.now()))
  return <div className="page" style={{ maxWidth: 900 }}><Head title="Settings" />
    <section><header className="row" style={{ marginBottom: 10 }}><h2 className="grow">Claude on this server</h2></header>{s.account?.signedIn ? <div className="card pad row"><L.CircleCheck size={20} style={{ color: 'var(--good)' }} /><div className="grow"><b>Signed in</b><p className="muted">{[s.account.email, s.account.plan, s.account.ends && `ends ${new Date(s.account.ends).toLocaleDateString()}`].filter(Boolean).join(' · ') || s.account.method}</p></div><Button onClick={() => attempt(async () => { await api('POST', '/api/account/check') }, 'Checked')}>Check</Button></div> : <SignIn />}</section>
    <section className="sec"><header><h2>Use</h2></header><div className="meters"><div><span><L.Coins size={14} />Crew today</span><b>${s.spend.teamToday.toFixed(2)}</b></div><div><span><L.CalendarDays size={14} />Crew, 7 days</span><b>${s.spend.team7.toFixed(2)}</b></div><div><span><L.Layers size={14} />Session slots</span><b>{s.slots.used} of {s.slots.max}</b><div className="bar"><i style={{ width: `${100 * s.slots.used / s.slots.max}%` }} /></div></div><div><span><L.MemoryStick size={14} />Memory</span><b>{Math.round(s.host.memory * 100)}%</b><div className="bar"><i className={s.host.memory > 0.9 ? 'hot' : s.host.memory > 0.75 ? 'warm' : ''} style={{ width: `${100 * s.host.memory}%` }} /></div></div>{limits.map(([k, l]: any) => <div key={k}><span><L.Gauge size={14} />{LIMIT[k] ?? k}</span><b>{Math.round(l.utilization * 100)}%</b><div className="bar"><i className={l.utilization > 0.9 ? 'hot' : l.utilization > 0.7 ? 'warm' : ''} style={{ width: `${Math.min(100, 100 * l.utilization)}%` }} /></div>{l.resetsAt && <small className="muted">resets {until(l.resetsAt * 1000)}</small>}</div>)}</div></section>
    <section className="sec"><header><h2>Daily limit</h2></header><div className="card pad row wrap"><span className="grow"><b>Work you did not start by hand</b><p className="muted" style={{ fontSize: 13 }}>${s.automatic.toFixed(2)} used today, at API prices. At the limit, agents and standing orders wait until midnight. 0 means no limit.</p></span><span className="row">$<input type="number" min={0} step={5} style={{ width: 96 }} aria-label="Daily limit in dollars" defaultValue={s.dayLimit} key={s.dayLimit} onBlur={e => { if (Number(e.target.value) !== s.dayLimit) void attempt(() => api('PUT', '/api/settings', { day_limit: Number(e.target.value) }), 'Saved') }} /></span></div></section>
    <section className="sec"><header><h2>This browser</h2></header><div className="card"><div className="pad row"><span className="grow"><b>Theme</b></span><Select title="Theme" value={theme} onChange={v => { setTheme(v); applyTheme(v) }} options={[['dark', 'Night'], ['light', 'Day'], ['system', 'Same as the system']]} /></div><div className="pad row" style={{ borderTop: '1px solid var(--line)' }}><span className="grow"><b>Notify me of decisions</b><p className="muted" style={{ fontSize: 13 }}>While this page is open. Results and routine work never notify.</p></span><Switch label="Notify me of decisions" on={notify} onChange={async v => { if (v && (await Notification.requestPermission()) !== 'granted') return toast('The browser blocked notifications for this site.', true); setNotify(v) }} /></div></div></section>
    <section className="sec"><header><h2>Activity</h2></header><div className="card feed">{events?.map(e => <div key={e.id}><L.Dot size={16} /><span className="grow">{e.title}</span><time>{ago(e.at)}</time></div>)}{events && !events.length && <p className="pad muted">Nothing has happened yet.</p>}</div></section>
    <p className="muted" style={{ marginTop: 22, fontSize: 13 }}>Signed in to this site as {s.who.name}{s.who.via === 'certificate' ? ', by client certificate' : ', on this machine'}. Server {s.host.name}.<br />{s.title}. {say.slogan}</p></div>
}
export function applyTheme(v: string) { document.documentElement.dataset.theme = v }
