import { lazy, StrictMode, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import * as L from 'lucide-react'
import './styles.css'
import { say } from './voice.ts'
import { UpdateBanner } from './updates.tsx'
import { connect, go, listen, online, trouble, useLocal, useRoute, useStore, visit } from './store.ts'
import { BugReport } from './bugs.tsx'
import { Avatar, Button, Empty, Link, Loading, Overlays, useAgents, useAppState, useMoods, type Icon } from './ui.tsx'
import { Guard, MarkdownFolder, said } from './content.tsx'
import { Home, useAttention } from './home.tsx'
import { Threads, useThreads } from './threads.tsx'
import { Board, TaskEditor, TaskPage } from './board.tsx'
import { AgentEditor, AgentPage, Team } from './team.tsx'
import { TriggerEditor, Triggers } from './triggers.tsx'
import { FaceEditor, FacePage, Faces } from './faces.tsx'
import { ProjectEditor, ProjectMenu, ProjectNew, Projects } from './projects.tsx'
import { ProposalPage, SetupPage } from './setup.tsx'
import { Comms } from './comms.tsx'
import { Skills } from './skills.tsx'
import { Performance } from './performance.tsx'
import { applyTheme, Files, Journal, ReportPage, Reports, Settings } from './pages.tsx'

const Workflows = lazy(() => import('./workflows.tsx')) // the canvas is heavy, and only this page needs it
// What needs the captain and the work come first. Sessions and files are the engine room: always open, seldom needed.
const NAV: [string, string, Icon][] = [['/', say.home, L.Gauge], ['/board', 'Board', L.SquareKanban], ['/team', say.team, L.UsersRound], ['/comms', say.comms, L.Radio], ['/workflows', say.flows, L.Workflow], ['/triggers', say.ordersShort, L.ScrollText], ['/skills', say.skills, L.GraduationCap], ['/reports', say.reports, L.FileText], ['/performance', say.scores, L.ChartNoAxesColumn], ['/threads', 'Sessions', L.MessagesSquare], ['/files', 'Files', L.FolderTree]]
const owner = (p: string) => p.startsWith('/tasks') ? '/board' : p.startsWith('/journal') ? '/reports' : p.startsWith('/setup') ? '/team' : NAV.slice(1).find(n => p.startsWith(n[0]))?.[0] ?? (p === '/' ? '/' : '')

function Palette({ onClose }: { onClose: () => void }) {
  const [q, set] = useState(''), [at, setAt] = useState(0), rows = useThreads() ?? [], agents = useAgents() ?? []
  const all = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean), hit = (s: string) => w.every(x => s.toLowerCase().includes(x)); return [
    ...[['New task', '/board/new', L.Plus], ['New agent', '/team/new', L.UserRoundPlus], ['New standing order', '/triggers/new', L.ScrollText], ['New workflow', '/workflows/new', L.Workflow], ['New session', '/threads', L.SquarePen], ['New project', '/projects/new', L.FolderPlus], ['Set up this project', '/setup', L.ListChecks], ['Projects', '/projects', L.Boxes], ['Report a bug', '/bug', L.Bug], [say.log, '/journal', L.NotebookPen], ['Open a terminal', '/files?tab=terminal', L.SquareTerminal]].map(([l, to, I]: any) => ({ l, to, i: <I size={16} />, s: 'Action' })), ...NAV.map(([to, l, I]) => ({ l, to, i: <I size={16} />, s: 'Page' })), ...agents.map(a => ({ l: a.name, to: `/team/${a.id}`, i: <Avatar agent={a} size={18} />, s: a.role })), ...rows.map(r => ({ l: r.title, to: `/threads/${r.id}`, i: <L.MessageSquare size={16} />, s: 'Session' }))].filter(x => hit(`${x.l} ${x.s}`)).slice(0, 30) }, [q, rows, agents])
  const run = (x?: { to: string }) => { if (x) { onClose(); go(x.to) } }
  return <><div className="veil" onClick={onClose} /><div className="palette" role="dialog" aria-label="Go to"><input autoFocus value={q} placeholder="Go to a session, an agent or a page" onChange={e => { set(e.target.value); setAt(0) }} onKeyDown={e => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowDown') { e.preventDefault(); setAt(a => Math.min(all.length - 1, a + 1)) } if (e.key === 'ArrowUp') { e.preventDefault(); setAt(a => Math.max(0, a - 1)) } if (e.key === 'Enter') run(all[at]) }} /><div>{all.map((x, i) => <button type="button" key={x.to + x.l} className={i === at ? 'on' : ''} ref={i === at ? e => e?.scrollIntoView({ block: 'nearest' }) : undefined} onClick={() => run(x)}>{x.i}<span className="clip">{x.l}</span><small>{x.s}</small></button>)}{!all.length && <p className="muted pad">Nothing matches.</p>}</div></div></>
}
/** The pages this tab runs. After an update the server names others, and what it says may be news to this tab. */
const BUILD = document.querySelector('script[type=module][src]')?.getAttribute('src') ?? ''
function App() {
  const { path, parts } = useRoute(), s = useAppState(), q = useAttention().data, up = useStore(online), [palette, setPalette] = useState(false), [notify] = useLocal('notify', false), known = useRef<Set<string>>(undefined), ship = s?.title ?? 'Figment', name = s && s.project.id !== 'main' ? `${s.project.name} · ${ship}` : ship, [slow, setSlow] = useState(false)
  const decide = q?.items.filter(i => i.level === 'decide') ?? [], reading = (q?.items.length ?? 0) - decide.length
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(p => !p) } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  useEffect(() => { document.title = decide.length ? `(${decide.length}) ${name}` : name }, [decide.length, name])
  useEffect(() => { if (up) return setSlow(false); const t = setTimeout(() => setSlow(true), 2500); return () => clearTimeout(t) }, [up])
  useEffect(() => {
    if (!q) return
    const now = new Set(decide.map(i => i.key))
    if (known.current && notify && document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') for (const i of decide) if (!known.current.has(i.key)) { const n = new Notification(i.title, { body: i.line, tag: i.key, icon: '/icon.svg' }); n.onclick = () => { focus(); go(i.link) } }
    known.current = now
  }, [q])
  const feel = useMoods().reload; useEffect(() => { const t = setInterval(() => { if (!document.hidden) feel() }, 60_000); return () => clearInterval(t) }, [feel]) // time alone makes them bored
  useEffect(() => visit(path), [path])
  const on = owner(path); let page: ReactNode
  const [a, b, c] = parts
  if (!a) page = <Home />
  else if (a === 'threads') page = <Threads />
  else if (a === 'board') page = b === 'new' ? <TaskEditor /> : <Board />
  else if (a === 'tasks' && b) page = c === 'edit' ? <TaskEditor id={Number(b)} /> : <TaskPage key={b} id={Number(b)} />
  else if (a === 'team') page = b === 'faces' ? c === 'new' ? <FaceEditor key="new" /> : c ? parts[3] === 'edit' ? <FaceEditor key={c} id={c} /> : <FacePage key={c} id={c} /> : <Faces /> : b === 'new' ? <AgentEditor /> : b ? c === 'edit' ? <AgentEditor id={b} /> : <AgentPage key={b} id={b} /> : <Team />
  else if (a === 'setup') page = b ? <ProposalPage key={b} id={Number(b)} /> : <SetupPage />
  else if (a === 'triggers') page = b ? <TriggerEditor key={b} id={b === 'new' ? undefined : b} /> : <Triggers />
  else if (a === 'comms') page = <Comms id={b ? Number(b) : undefined} />
  else if (a === 'workflows') page = <Suspense fallback={<Loading />}><Workflows a={b} b={c} /></Suspense>
  else if (a === 'skills') page = <Skills />
  else if (a === 'journal') page = <Journal />
  else if (a === 'reports') page = b ? <ReportPage key={b} id={Number(b)} /> : <Reports />
  else if (a === 'performance') page = <Performance />
  else if (a === 'files') page = <Files />
  else if (a === 'projects') page = b === 'new' ? <ProjectNew /> : b ? <ProjectEditor key={b} id={b} /> : <Projects />
  else if (a === 'settings') page = <Settings />
  else if (a === 'bug') page = <BugReport />
  else page = <div className="page"><Empty icon={L.Orbit} title={say.nowhere} action={<Button onClick={() => go('/')}>Back to the {say.home.toLowerCase()}</Button>}>{say.nowhereMore}</Empty></div>
  return <div className="app"><nav className="rail" aria-label="Main"><Link to="/" className="ship" title={`${ship}. ${say.slogan}`}><img src="/icon.svg" alt="" /><b>{ship}</b></Link><ProjectMenu />{NAV.map(([to, l, I]) => <Link key={to} to={to} className={`${on === to ? 'on' : ''} ${to === '/threads' ? 'apart' : ''}`}><I size={20} strokeWidth={1.9} />{l}{to === '/' && decide.length > 0 && <em>{decide.length}</em>}{to === '/' && !decide.length && reading > 0 && <em style={{ background: 'var(--run)', color: '#fff' }}>{reading}</em>}</Link>)}
    <button type="button" className="push big" onClick={() => setPalette(true)} title="Go to anything (Ctrl+K)"><L.Search size={19} />Go to</button><Link to="/settings" className={path === '/settings' ? 'on' : ''}><L.Settings size={20} strokeWidth={1.9} />Settings</Link></nav>
    <main>{slow && <div className="banner warn"><L.WifiOff size={16} />{say.lost}</div>}{BUILD.startsWith('/assets/') && !!s?.build && s.build !== BUILD && <div className="banner"><L.RefreshCw size={16} />{say.newer}<Button small onClick={() => location.reload()}>Reload</Button></div>}<UpdateBanner /><Guard key={path} fallback={again => <div className="page"><Empty icon={L.TriangleAlert} title="This page ran into an error" action={<div className="row"><Button onClick={again}>Try again</Button><Button onClick={() => go('/bug')}>Report a bug</Button></div>}>The rest of the site still works.</Empty></div>}><MarkdownFolder value={s?.cwd}>{page}</MarkdownFolder></Guard></main>{palette && <Palette onClose={() => setPalette(false)} />}<Overlays /></div>
}
for (const k of Object.keys(localStorage)) if (k.startsWith('lonevoyager:')) { localStorage.setItem(k.replace('lonevoyager:', 'figment:'), localStorage.getItem(k)!); localStorage.removeItem(k) } // from before the name Figment
try { applyTheme(JSON.parse(localStorage.getItem('figment:theme') ?? '"dark"')) } catch { /* default */ }
addEventListener('error', e => { if (e.error) trouble(said(e.error)) }); addEventListener('unhandledrejection', e => trouble(said(e.reason)))
connect()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
