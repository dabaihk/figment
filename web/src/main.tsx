import { StrictMode, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import * as L from 'lucide-react'
import './styles.css'
import { say } from './voice.ts'
import { connect, go, listen, online, useLocal, useRoute, useStore } from './store.ts'
import { Avatar, Button, Empty, Link, Overlays, useAgents, useAppState, useMoods, type Icon } from './ui.tsx'
import { Guard } from './content.tsx'
import { Home, useAttention } from './home.tsx'
import { Threads, useThreads } from './threads.tsx'
import { Board, TaskEditor, TaskPage } from './board.tsx'
import { AgentEditor, AgentPage, Team } from './team.tsx'
import { TriggerEditor, Triggers } from './triggers.tsx'
import { FaceEditor, FacePage, Faces } from './faces.tsx'
import { Performance } from './performance.tsx'
import { applyTheme, Files, Journal, ReportPage, Reports, Settings } from './pages.tsx'

// The crew comes first. Sessions and files are the engine room: always open, seldom needed.
const NAV: [string, string, Icon][] = [['/', say.home, L.Gauge], ['/team', say.team, L.UsersRound], ['/board', 'Board', L.SquareKanban], ['/triggers', say.ordersShort, L.ScrollText], ['/journal', say.logShort, L.NotebookPen], ['/performance', say.scores, L.ChartNoAxesColumn], ['/threads', 'Sessions', L.MessagesSquare], ['/files', 'Files', L.FolderTree]]
const owner = (p: string) => p.startsWith('/tasks') ? '/board' : p.startsWith('/reports') ? '/journal' : NAV.slice(1).find(n => p.startsWith(n[0]))?.[0] ?? (p === '/' ? '/' : '')

function Palette({ onClose }: { onClose: () => void }) {
  const [q, set] = useState(''), [at, setAt] = useState(0), rows = useThreads() ?? [], agents = useAgents() ?? []
  const all = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean), hit = (s: string) => w.every(x => s.toLowerCase().includes(x)); return [
    ...[['New task', '/board/new', L.Plus], ['New agent', '/team/new', L.UserRoundPlus], ['New standing order', '/triggers/new', L.ScrollText], ['New session', '/threads', L.SquarePen], ['Open a terminal', '/files?tab=terminal', L.SquareTerminal]].map(([l, to, I]: any) => ({ l, to, i: <I size={16} />, s: 'Action' })), ...NAV.map(([to, l, I]) => ({ l, to, i: <I size={16} />, s: 'Page' })), ...agents.map(a => ({ l: a.name, to: `/team/${a.id}`, i: <Avatar agent={a} size={18} />, s: a.role })), ...rows.map(r => ({ l: r.title, to: `/threads/${r.id}`, i: <L.MessageSquare size={16} />, s: 'Session' }))].filter(x => hit(`${x.l} ${x.s}`)).slice(0, 30) }, [q, rows, agents])
  const run = (x?: { to: string }) => { if (x) { onClose(); go(x.to) } }
  return <><div className="veil" onClick={onClose} /><div className="palette" role="dialog" aria-label="Go to"><input autoFocus value={q} placeholder="Go to a session, an agent or a page" onChange={e => { set(e.target.value); setAt(0) }} onKeyDown={e => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowDown') { e.preventDefault(); setAt(a => Math.min(all.length - 1, a + 1)) } if (e.key === 'ArrowUp') { e.preventDefault(); setAt(a => Math.max(0, a - 1)) } if (e.key === 'Enter') run(all[at]) }} /><div>{all.map((x, i) => <button type="button" key={x.to + x.l} className={i === at ? 'on' : ''} ref={i === at ? e => e?.scrollIntoView({ block: 'nearest' }) : undefined} onClick={() => run(x)}>{x.i}<span className="clip">{x.l}</span><small>{x.s}</small></button>)}{!all.length && <p className="muted pad">Nothing matches.</p>}</div></div></>
}
function App() {
  const { path, parts } = useRoute(), s = useAppState(), q = useAttention().data, up = useStore(online), [palette, setPalette] = useState(false), [notify] = useLocal('notify', false), known = useRef<Set<string>>(undefined), ship = s?.title ?? 'Figment', [slow, setSlow] = useState(false)
  const decide = q?.items.filter(i => i.level === 'decide') ?? [], reading = (q?.items.length ?? 0) - decide.length
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(p => !p) } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  useEffect(() => { document.title = decide.length ? `(${decide.length}) ${ship}` : ship }, [decide.length, ship])
  useEffect(() => { if (up) return setSlow(false); const t = setTimeout(() => setSlow(true), 2500); return () => clearTimeout(t) }, [up])
  useEffect(() => {
    if (!q) return
    const now = new Set(decide.map(i => i.key))
    if (known.current && notify && document.hidden && Notification.permission === 'granted') for (const i of decide) if (!known.current.has(i.key)) { const n = new Notification(i.title, { body: i.line, tag: i.key, icon: '/icon.svg' }); n.onclick = () => { focus(); go(i.link) } }
    known.current = now
  }, [q])
  const feel = useMoods().reload; useEffect(() => { const t = setInterval(() => { if (!document.hidden) feel() }, 60_000); return () => clearInterval(t) }, [feel]) // time alone makes them bored
  const on = owner(path); let page: ReactNode
  const [a, b, c] = parts
  if (!a) page = <Home />
  else if (a === 'threads') page = <Threads />
  else if (a === 'board') page = b === 'new' ? <TaskEditor /> : <Board />
  else if (a === 'tasks' && b) page = c === 'edit' ? <TaskEditor id={Number(b)} /> : <TaskPage key={b} id={Number(b)} />
  else if (a === 'team') page = b === 'faces' ? c === 'new' ? <FaceEditor key="new" /> : c ? parts[3] === 'edit' ? <FaceEditor key={c} id={c} /> : <FacePage key={c} id={c} /> : <Faces /> : b === 'new' ? <AgentEditor /> : b ? c === 'edit' ? <AgentEditor id={b} /> : <AgentPage key={b} id={b} /> : <Team />
  else if (a === 'triggers') page = b ? <TriggerEditor key={b} id={b === 'new' ? undefined : b} /> : <Triggers />
  else if (a === 'journal') page = <Journal />
  else if (a === 'reports') page = b ? <ReportPage key={b} id={Number(b)} /> : <Reports />
  else if (a === 'performance') page = <Performance />
  else if (a === 'files') page = <Files />
  else if (a === 'settings') page = <Settings />
  else page = <div className="page"><Empty icon={L.Orbit} title={say.nowhere} action={<Button onClick={() => go('/')}>Back to the {say.home.toLowerCase()}</Button>}>{say.nowhereMore}</Empty></div>
  return <div className="app"><nav className="rail" aria-label="Main"><Link to="/" className="ship" title={`${ship}. ${say.slogan}`}><img src="/icon.svg" alt="" /><b>{ship}</b></Link>{NAV.map(([to, l, I]) => <Link key={to} to={to} className={`${on === to ? 'on' : ''} ${to === '/threads' ? 'apart' : ''}`}><I size={20} strokeWidth={1.9} />{l}{to === '/' && decide.length > 0 && <em>{decide.length}</em>}{to === '/' && !decide.length && reading > 0 && <em style={{ background: 'var(--run)', color: '#fff' }}>{reading}</em>}</Link>)}
    <button type="button" className="push big" onClick={() => setPalette(true)} title="Go to anything (Ctrl+K)"><L.Search size={19} />Go to</button><Link to="/settings" className={path === '/settings' ? 'on' : ''}><span style={{ position: 'relative', display: 'grid' }}><L.Settings size={20} strokeWidth={1.9} />{s && !s.account?.signedIn && <span className="dot waiting" style={{ position: 'absolute', right: -4, top: -3 }} />}</span>Settings</Link></nav>
    <main>{slow && <div className="banner warn"><L.WifiOff size={16} />{say.lost}</div>}<Guard key={path} fallback={again => <div className="page"><Empty icon={L.TriangleAlert} title="This page ran into an error" action={<Button onClick={again}>Try again</Button>}>The rest of the site still works.</Empty></div>}>{page}</Guard></main>{palette && <Palette onClose={() => setPalette(false)} />}<Overlays /></div>
}
for (const k of Object.keys(localStorage)) if (k.startsWith('lonevoyager:')) { localStorage.setItem(k.replace('lonevoyager:', 'figment:'), localStorage.getItem(k)!); localStorage.removeItem(k) } // from before the name Figment
try { applyTheme(JSON.parse(localStorage.getItem('figment:theme') ?? '"dark"')) } catch { /* default */ }
connect()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
