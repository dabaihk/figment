// The panels beside a thread: steps, changes, files, terminal, details.
import { Dollars, payName } from './backends.tsx'
import { programName } from './codex.tsx'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, folder, go, hold, modelName, short, tell, useApi, useLocal, usd, type Item, type View } from './store.ts'
import { Button, Dialog, Empty, Loading, Tabs, useAgents } from './ui.tsx'
import { Diff, parseDiff } from './content.tsx'
import { stepsOf } from './tools.tsx'
import { Tree } from './tree.tsx'
import { BranchTree } from './branches.tsx'
import type { Terminal as X } from '@xterm/xterm'
const Editor = lazy(() => import('./editor.tsx'))

export type Panel = 'steps' | 'branches' | 'changes' | 'files' | 'terminal' | 'about'
export function Side({ id, view, items, panel, onPanel, onAsk }: { id: string; view: View; items: Item[]; panel: Panel; onPanel: (p?: Panel) => void; onAsk: (text: string) => void }) {
  const [width, setWidth] = useLocal('side', 430), steps = useMemo(() => stepsOf(items), [items]), open = steps.filter(s => s.status !== 'completed').length
  return <aside className="side" style={{ '--side': `${width}px` } as any} aria-label="Session details">
    <div className="grip" onPointerDown={e => { const x = e.clientX, w = width; const move = (m: PointerEvent) => setWidth(Math.min(innerWidth * 0.62, Math.max(300, w + x - m.clientX))), up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }; addEventListener('pointermove', move); addEventListener('pointerup', up); e.preventDefault() }} />
    <header><div className="grow"><Tabs value={panel} onChange={onPanel} tabs={[['steps', 'Steps', L.ListChecks, open + view.background.length || undefined], ['branches', 'Branches', L.GitFork, view.branches.filter(b => !b.archived).length || undefined], ['changes', 'Changes', L.GitCompare], ['files', 'Files', L.FolderTree], ['terminal', 'Terminal', L.SquareTerminal], ['about', 'Details', L.Info]]} /></div><Button small kind="quiet" icon={L.X} title="Close panel" onClick={() => onPanel(undefined)} /></header>
    {panel === 'steps' && <div className="scroll">{!steps.length && !view.background.length ? <Empty icon={L.ListChecks} title="No steps yet">When {programName(view.backend)} breaks work into steps, or runs something in the background, you can follow it here.</Empty> : null}
      {steps.length > 0 && <><div className="bar" style={{ margin: '2px 0 12px' }}><i style={{ width: `${100 * (steps.length - open) / steps.length}%`, background: 'var(--good-mark)' }} /></div><ul className="todo">{steps.map(s => <li key={s.id} className={s.status === 'completed' ? 'done' : s.status}>{s.status === 'completed' ? <L.CircleCheck size={16} /> : s.status === 'in_progress' ? <L.CirclePlay size={16} /> : <L.Circle size={16} />}<span>{s.text}</span></li>)}</ul></>}
      {view.background.length > 0 && <div className="sec"><header><h2>Running in the background</h2></header><ul className="todo">{view.background.map(b => <li key={b.id}><L.LoaderCircle size={16} className="spin" /><span className="grow">{b.label}</span><Button small kind="quiet" onClick={() => attempt(() => api('POST', `/api/threads/${id}/background/${b.id}/stop`), 'Stopped')}>Stop</Button></li>)}</ul></div>}</div>}
    {panel === 'branches' && <BranchTree id={id} />}
    {panel === 'changes' && <Changes cwd={view.cwd} onAsk={onAsk} />}
    {panel === 'files' && <SideFiles cwd={view.cwd} />}
    {panel === 'terminal' && <Terminals cwd={view.cwd} />}
    {panel === 'about' && <About id={id} view={view} items={items} />}
  </aside>
}
function About({ id, view, items }: { id: string; view: View; items: Item[] }) {
  const agents = useAgents(), a = agents?.find(x => x.id === view.agentId), used = items.filter(i => i.meta?.tokens).map(i => i.meta.tokens), billed = items.reduce((s, i) => s + (i.meta?.billed ? i.meta.cost ?? 0 : 0), 0), cost = items.filter(i => i.kind === 'result').reduce((s, i) => s + (i.meta?.cost ?? 0), 0)
  return <div className="scroll"><dl className="dl"><div><dt>Folder</dt><dd className="mono">{view.cwd}</dd></div><div><dt>Model</dt><dd>{modelName(view.model)}</dd></div><div><dt>Context</dt><dd>{short(view.context.used)}{view.context.max ? ` of ${short(view.context.max)}` : ''}</dd></div>{a && <div><dt>Agent</dt><dd>{a.name}</dd></div>}{view.taskId && <div><dt>Task</dt><dd><a href={`/tasks/${view.taskId}`} onClick={e => { e.preventDefault(); go(`/tasks/${view.taskId}`) }}>T-{view.taskId}</a></dd></div>}{view.can.cost ? <div><dt>Cost shown here</dt><dd><Dollars cost={cost} billed={billed} /></dd></div> : <div><dt>Tokens shown here</dt><dd className="num">{short(used.reduce((s, t) => s + t.in, 0))} in, {short(used.reduce((s, t) => s + t.out, 0))} out{billed > 0 && `, ${usd(billed)} billed`}</dd></div>}<div><dt>Paid with</dt><dd>{payName(view.used, items.some(i => i.meta?.billed))}{view.used !== view.pays && <span className="muted"> took over from the {payName(view.pays)}</span>}</dd></div><div><dt>Program</dt><dd>{programName(view.backend)}</dd></div><div><dt>Process</dt><dd>{view.live ? 'Running on this server' : view.external ? `Open in ${view.external.app}` : 'At rest'}</dd></div><div><dt>Session</dt><dd className="mono" style={{ fontSize: 12 }}>{id}</dd></div></dl>
    {view.live && <div style={{ marginTop: 14 }}><Button icon={L.Power} onClick={() => attempt(() => api('POST', `/api/threads/${id}/close`), 'Process ended. The conversation is kept.')}>End the process</Button></div>}</div>
}
type Git = { repo: boolean; branch: string; ahead: number; behind: number; files: { path: string; state: string; staged: boolean }[]; log: { hash: string; by: string; at: number; subject: string }[] }
const MARK: Record<string, string> = { new: 'A', changed: 'M', deleted: 'D', renamed: 'R', conflict: '!' }
export function Changes({ cwd, onAsk }: { cwd: string; onAsk?: (t: string) => void }) {
  const git = useApi<Git>(`/api/git?cwd=${encodeURIComponent(cwd)}`, ['threads']), [open, set] = useState<string>(), diff = useApi<{ text: string }>(open ? `/api/diff?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(open)}` : null, ['threads'])
  const lines = useMemo(() => parseDiff(diff.data?.text ?? ''), [diff.data]), [note, setNote] = useState('')
  if (!git.data) return git.error ? <Empty icon={L.GitCompare} title="Changes cannot be shown">{git.error}</Empty> : <Loading />
  if (!git.data.repo) return <Empty icon={L.GitCompare} title="Not a git repository">{folder(cwd)} has no version history, so there is nothing to compare.</Empty>
  const g = git.data
  return <div className="scroll"><div className="row wrap" style={{ marginBottom: 12 }}><span className="chip"><L.GitBranch size={13} />{g.branch}</span>{g.ahead > 0 && <span className="chip"><L.ArrowUp size={12} />{g.ahead} to push</span>}{g.behind > 0 && <span className="chip"><L.ArrowDown size={12} />{g.behind} behind</span>}<span className="grow" /><Button small kind="quiet" icon={L.RefreshCw} title="Reload" onClick={() => { git.reload(); diff.reload() }} /></div>
    {onAsk && g.files.length > 0 && <div className="row wrap" style={{ marginBottom: 12 }}><Button small icon={L.GitCommitHorizontal} onClick={() => onAsk('Commit the changes from this session. Leave out files that belong to other work.')}>Ask for a commit</Button><Button small icon={L.GitPullRequest} onClick={() => onAsk('Open a pull request with the changes from this session.')}>Pull request</Button><Button small icon={L.ScanSearch} onClick={() => onAsk('Review the uncommitted changes for bugs. List what you find, most serious first.')}>Review</Button></div>}
    {!g.files.length && <p className="muted">No uncommitted changes.</p>}
    <div className="files">{g.files.map(f => <div key={f.path}><button type="button" className={`fitem ${open === f.path ? 'on' : ''}`} onClick={() => set(open === f.path ? undefined : f.path)} aria-expanded={open === f.path}><span className={`st ${f.state}`} title={f.state}>{MARK[f.state]}</span><span className="clip">{f.path}</span></button>
      {open === f.path && <div style={{ padding: '6px 0 12px', display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0,1fr)' }}>{diff.data ? <Diff lines={lines} /> : <Loading />}{onAsk && <div className="row"><input value={note} onChange={e => setNote(e.target.value)} placeholder="Comment on this file for Claude" onKeyDown={e => { if (e.key === 'Enter' && note.trim()) { onAsk(`About ${f.path}: ${note}`); setNote('') } }} /></div>}</div>}</div>)}</div>
    {g.log.length > 0 && <div className="sec"><header><h2>Recent commits</h2></header><div className="feed">{g.log.map(c => <div key={c.hash} style={{ padding: '7px 2px' }}><span className="mono muted">{c.hash}</span><span className="grow clip" title={c.subject}>{c.subject}</span><time>{ago(c.at)}</time></div>)}</div></div>}</div>
}
function SideFiles({ cwd }: { cwd: string }) {
  const [file, set] = useState<string>()
  if (file) return <Suspense fallback={<Loading />}><Editor path={file} onBack={() => set(undefined)} /></Suspense>
  return <div className="scroll"><Tree root={cwd} onOpen={set} /></div>
}
export function Terminals({ cwd }: { cwd?: string }) {
  const terms = useApi<{ id: string; title: string; cwd: string }[]>('/api/terms', ['terms']).data, [on, set] = useState<string>(), cur = terms?.find(t => t.id === on) ?? terms?.at(-1)
  const open = () => attempt(async () => { const t = await api('POST', '/api/terms', { cwd, title: folder(cwd ?? 'Terminal') }); set(t.id) })
  if (!terms) return <Loading />
  return <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, flex: 1 }}><div className="row" style={{ padding: '7px 10px', borderBottom: '1px solid var(--line)' }}><div className="tabs grow">{terms.map(t => <button key={t.id} role="tab" aria-selected={t.id === cur?.id} onClick={() => set(t.id)} title={t.cwd}>{t.title}</button>)}</div><Button small kind="quiet" icon={L.Plus} title="New terminal" onClick={open} />{cur && <Button small kind="quiet" icon={L.Trash2} title="Close this terminal" onClick={() => attempt(() => api('DELETE', `/api/terms/${cur.id}`))} />}</div>
    {cur ? <Term key={cur.id} id={cur.id} /> : <Empty icon={L.SquareTerminal} title="No terminal open" action={<Button icon={L.Plus} onClick={open}>Open a terminal</Button>}>A shell on the server{cwd ? `, in ${folder(cwd)}` : ''}. It stays open when you leave this page.</Empty>}</div>
}
export function Term({ id }: { id: string }) {
  const at = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let x: X | undefined, off = () => {}, ro: ResizeObserver | undefined, gone = false
    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/xterm/css/xterm.css')]).then(([{ Terminal }, { FitAddon }]) => {
      if (gone || !at.current) return
      x = new Terminal({ fontFamily: 'JetBrains Mono Variable, monospace', fontSize: 12.5, theme: { background: '#101416', foreground: '#e8ecec', cursor: '#e8ecec' }, cursorBlink: true, scrollback: 5000 })
      const fit = new FitAddon(); x.loadAddon(fit); x.open(at.current); const size = () => { try { fit.fit(); tell({ t: 'size', id, cols: x!.cols, rows: x!.rows }) } catch { /* hidden */ } }
      off = hold(`term:${id}`, { t: 'term', id }, { t: 'unterm', id }, m => { if (m.t === 'term' && m.id === id) { if (m.first) x!.reset(); x!.write(m.d) } })
      x.onData(d => tell({ t: 'type', id, d })); size(); ro = new ResizeObserver(size); ro.observe(at.current); x.focus()
    })
    return () => { gone = true; off(); ro?.disconnect(); x?.dispose() }
  }, [id])
  return <div className="term" ref={at} style={{ flex: 1 }} />
}
