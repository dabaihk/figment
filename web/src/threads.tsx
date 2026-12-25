import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, clock, folder, go, modelName, plural, span, toast, usd, useApi, useLocal, useRoute, useThread, type Item } from './store.ts'
import { Avatar, Button, confirm, Dialog, Empty, Field, Link, Loading, Menu, useAgents, useAppState, type Agent } from './ui.tsx'
import { Composer, type Settings } from './composer.tsx'
import { Md } from './content.tsx'
import { Steps } from './tools.tsx'
import { AskCard } from './asks.tsx'
import { Side, type Panel } from './panels.tsx'
import { BranchActions, BranchMarks, Brought, NewSide, type Branch } from './branches.tsx'

export type Row = { id: string; title: string; cwd: string; branch: string; model: string; size: number; last: string; active: number; pinned: boolean; archived: boolean; unread: boolean; mine: boolean; agentId: string | null; taskId: number | null; parentId: string | null; split: string; born: number; merged: boolean; cost: number; state: string; asks: number; external: { status: string; app: string } | null }
export const useThreads = () => useApi<Row[]>('/api/threads', ['threads']).data
export const stateOf = (t: Row) => t.asks ? 'waiting' : t.external ? t.external.status : t.state
const DAY = 86_400_000

function List({ rows, current }: { rows?: Row[]; current?: string }) {
  const [q, set] = useState(''), [show, setShow] = useLocal<'mine' | 'team' | 'archived'>('list', 'mine'), agents = useAgents()
  const groups = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), r = (rows ?? []).filter(t => (words.length || (show === 'archived' ? t.archived : !t.archived && (show === 'team') === !!t.agentId)) && words.every(w => `${t.title} ${t.last} ${t.cwd}`.toLowerCase().includes(w)))
    const today = new Date(); today.setHours(0, 0, 0, 0); const d = today.getTime()
    const of = (t: Row) => t.pinned ? 'Pinned' : t.active >= d ? 'Today' : t.active >= d - DAY ? 'Yesterday' : t.active >= d - 7 * DAY ? 'Last 7 days' : 'Older'
    // A branch stands under the conversation it left, wherever that is.
    const shown = new Set(r.map(t => t.id)), kids = (id: string, depth: number): (Row & { depth: number })[] => depth > 8 ? [] : r.filter(t => t.parentId === id).flatMap(t => [{ ...t, depth }, ...kids(t.id, depth + 1)])
    const tops = words.length ? r : r.filter(t => !t.parentId || !shown.has(t.parentId))
    const m = new Map<string, (Row & { depth?: number })[]>(); for (const k of ['Pinned', 'Today', 'Yesterday', 'Last 7 days', 'Older']) { const x = tops.filter(t => of(t) === k); if (x.length) m.set(k, words.length ? x : x.flatMap(t => [t, ...kids(t.id, 1)])) }
    return m
  }, [rows, q, show])
  return <nav className="tlist" aria-label="Sessions"><header><div className="row"><input value={q} onChange={e => set(e.target.value)} placeholder="Search sessions" aria-label="Search sessions" /><Button kind="main" icon={L.SquarePen} title="New session" onClick={() => go('/threads')} /></div>
    <div className="tabs" role="tablist">{([['mine', 'Yours'], ['team', 'Agents'], ['archived', 'Archived']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={show === k} onClick={() => setShow(k)}>{l}</button>)}</div></header>
    <div className="scroll">{!rows ? <Loading /> : [...groups].map(([g, list]) => <Fragment key={g}><h4>{g}</h4>{list.slice(0, 120).map(t => { const a = agents?.find(x => x.id === t.agentId); return <Link key={t.id} to={t.split === 'side' && t.parentId ? `/threads/${t.parentId}?with=${t.id}` : `/threads/${t.id}`} style={t.depth ? { marginLeft: t.depth * 14 } : undefined} className={`titem ${current === t.id ? 'on' : ''} ${t.unread ? 'unread' : ''}`}>{a && !t.split ? <Avatar agent={a} size={18} /> : t.split && !['running', 'busy', 'waiting'].includes(stateOf(t)) ? t.split === 'side' ? <L.MessagesSquare size={12} className="muted" /> : <L.GitFork size={12} className="muted" /> : <span className={`dot ${stateOf(t)}`} title={stateOf(t)} />}<b className="clip">{t.title}</b><time>{ago(t.active)}</time><small className="clip">{t.asks ? 'Needs your answer' : stateOf(t) === 'running' || stateOf(t) === 'busy' ? 'Working' : folder(t.cwd)}{t.external ? ` · ${t.external.app.replace('the Claude ', '')}` : ''}</small></Link> })}</Fragment>)}
      {rows && !groups.size && <p className="muted" style={{ padding: 12 }}>{q ? 'No session matches.' : show === 'team' ? 'Agents have not worked yet.' : 'Nothing here yet.'}</p>}</div></nav>
}

function Talk({ items, thread, by, cwd, state, asks, retry, hasEarlier, earlier, loadingEarlier, onFork, onSide, onEdit, branches, since = 0 }: { since?: number; branches: Branch[]; onSide?: (id: string) => void; onEdit?: (i: Item) => void; items: Item[]; thread: string; by?: string; cwd: string; state: string; asks: any[]; retry: string; hasEarlier: boolean; earlier: () => Promise<void>; loadingEarlier: boolean; onFork: (id: string) => void }) {
  const at = useRef<HTMLDivElement>(null), stick = useRef(true), keep = useRef(0), [away, setAway] = useState(false), [before, setBefore] = useState(false), old = since && !before ? items.filter(i => i.ts < since).length : 0
  const { blocks, kids } = useMemo(() => {
    const kids = new Map<string, Item[]>(), blocks: (Item | Item[])[] = []
    for (const i of items) {
      if (old && i.ts < since) continue // said in the main chat, before this one split off
      if (i.parent) { const k = kids.get(i.parent); if (k) k.push(i); else kids.set(i.parent, [i]); continue }
      if (i.tool && !i.tool.name) continue
      const last = blocks.at(-1)
      if (i.kind === 'tool') { if (Array.isArray(last)) last.push(i); else blocks.push([i]) }
      else if (i.kind === 'thinking' && Array.isArray(last) && !i.live) last.push(i)
      else blocks.push(i)
    }
    return { blocks, kids }
  }, [items, old])
  // A branch is marked behind the block it left from; one whose place is not loaded stands at the top.
  const marks = useMemo(() => { const m = new Map<string, Branch[]>(), home = new Map<string, string>(); for (const b of blocks) if (Array.isArray(b)) for (const i of b) home.set(i.id, b[0].id); else home.set(b.id, b.id); for (const b of branches) { const k = (b.at && home.get(b.at)) || ''; m.set(k, [...(m.get(k) ?? []), b]) } return m }, [blocks, branches])
  const working = state === 'running' || state === 'starting'
  useLayoutEffect(() => { const e = at.current!; if (keep.current) { e.scrollTop = e.scrollHeight - keep.current; keep.current = 0 } else if (stick.current) e.scrollTop = e.scrollHeight })
  const said = (b: Item) => items.slice(0, items.indexOf(b)).reverse().find(i => i.kind === 'text' && !i.parent && !i.live)
  const Block = (b: Item | Item[], n: number) => {
      if (Array.isArray(b)) return <Steps key={b[0].id} items={b} cwd={cwd} thread={thread} kids={kids} active={working && n === blocks.length - 1} />
      if (b.kind === 'user') return <div key={b.id} className="m-user">{b.images && b.images.length > 0 && <div className="imgs">{b.images.map((s, i) => <img key={i} src={s} alt="Attached" />)}</div>}{b.text && b.text.length > 3000 ? <details><summary>{b.text.slice(0, 600)}… <u>Show all</u></summary>{b.text.slice(600)}</details> : b.text}{b.meta?.steer && <small><L.CornerDownRight size={12} />sent while Claude was working</small>}{onEdit && b.text && <button type="button" className="edit" title="Ask this differently, in a fork" aria-label="Edit in a fork" onClick={() => onEdit(b)}><L.Pencil size={13} /></button>}</div>
      if (b.kind === 'text') return <div key={b.id}><Md text={b.text ?? ''} cwd={cwd} /></div>
      if (b.kind === 'thinking') return b.text?.trim() ? <details key={b.id} className="m-think" open={b.live || undefined}><summary><L.Brain size={14} />{b.live ? 'Thinking' : 'Thought'}</summary><div>{b.text}</div></details> : null
      if (b.kind === 'notice' && b.tone === 'back') return <Brought key={b.id} meta={b.meta} main={thread} read={items.some(i => i.kind === 'user' && i.ts > b.ts)}><Md text={b.text ?? ''} cwd={cwd} /></Brought>
      if (b.kind === 'notice') return <div key={b.id} className={`m-note ${b.tone === 'error' ? 'error' : ''}`}>{b.tone === 'error' ? <L.CircleAlert size={14} /> : b.tone === 'agent' ? <L.Bot size={14} /> : <L.Info size={14} />}<span>{b.text}</span></div>
      if (b.kind !== 'result') return null
      return <div key={b.id} className="m-end"><span>{clock(b.ts)} · {span(b.meta?.ms ?? 0)} · {usd(b.meta?.cost ?? 0)}</span><button type="button" className="muted" title="Fork: go on from here another way" aria-label="Fork from here" onClick={() => { const t = said(b); if (t) onFork(t.id) }}><L.GitFork size={13} /></button>{onSide && <button type="button" className="muted" title="Side chat about this point" aria-label="Side chat from here" onClick={() => { const t = said(b); if (t) onSide(t.id) }}><L.MessagesSquare size={13} /></button>}</div>
  }
  return <div className="talk" ref={at} onScroll={() => { const e = at.current!, end = e.scrollHeight - e.scrollTop - e.clientHeight < 60; stick.current = end; setAway(!end) }}><div>
    {old > 0 && <Button small kind="quiet" icon={L.History} style={{ justifySelf: 'center' }} onClick={() => { stick.current = false; setBefore(true) }}>Show the main chat before this</Button>}
    {hasEarlier && !old && <Button small kind="quiet" icon={L.History} busy={loadingEarlier} style={{ justifySelf: 'center' }} onClick={() => { keep.current = at.current!.scrollHeight - at.current!.scrollTop; stick.current = false; void earlier() }}>Show earlier messages</Button>}
    {marks.has('') && <BranchMarks main={thread} list={marks.get('')!} />}
    {blocks.map((b, n) => { const k = Array.isArray(b) ? b[0].id : b.id; return <Fragment key={k}>{Block(b, n)}{marks.has(k) && <BranchMarks main={thread} list={marks.get(k)!} />}</Fragment> })}
    {asks.map(a => <AskCard key={a.id} ask={a} cwd={cwd} by={by} />)}
    {working && !asks.length && <div className="m-note" aria-live="polite"><L.LoaderCircle size={14} className="spin" /><span>{retry || (state === 'starting' ? 'Starting' : 'Working')}</span></div>}
  </div>{away && <Button small icon={L.ArrowDown} title="Jump to the latest" style={{ position: 'sticky', bottom: 0, left: '50%', translate: '-50%', boxShadow: 'var(--glow)' }} onClick={() => { stick.current = true; at.current!.scrollTo({ top: at.current!.scrollHeight }) }} />}</div>
}

export function ThreadPane({ id, row, second }: { id: string; row?: Row; second?: boolean }) {
  const t = useThread(id), agents = useAgents(), v = t.view, [panel, setPanel] = useLocal<Panel | null>('panel', innerWidth > 1200 ? 'steps' : null), [naming, setNaming] = useState<string>(), { q } = useRoute(), rows = useThreads(), [pairing, setPairing] = useState(false)
  if (t.error) return <section className="thread"><Empty icon={L.MessageSquareOff} title="This session cannot be opened" action={<Button onClick={() => go('/threads')}>Start a new one</Button>}>{t.error}</Empty></section>
  if (!v) return <section className="thread"><Loading /></section>
  const agent = agents?.find(a => a.id === v.agentId), ext = v.external
  const fork = (upTo?: string) => attempt(async () => { const r = await api('POST', `/api/threads/${id}/fork`, { upTo }); go(`/threads/${r.id}`) }, 'Forked. This copy is yours to continue.')
  const parent = row?.parentId ? rows?.find(x => x.id === row.parentId) : undefined, away = () => go(`/threads/${row!.parentId}`)
  const side = second ? undefined : async (text: string, images: string[], upTo?: string) => { if (!text.trim() && !images.length) { go(`/threads/${id}?with=side${upTo ? `&at=${encodeURIComponent(upTo)}` : ''}`); return false } return (await attempt(async () => { const r = await api('POST', `/api/threads/${id}/side`, { text, images, upTo }); go(`/threads/${id}?with=${r.id}`); return true })) ?? false }
  // Asking something differently means going back to just before it, in a copy.
  const edit = (i: Item) => attempt(async () => { const before = t.items.slice(0, t.items.findIndex(x => x.id === i.id)).reverse().find(x => !x.parent && ['text', 'user', 'thinking'].includes(x.kind)); if (!before && t.hasEarlier) throw new Error('Show earlier messages first, so the place to fork from is known.'); const to = before ? (await api('POST', `/api/threads/${id}/fork`, { upTo: before.id })).id : 'new'; localStorage.setItem(`figment:draft:${to}`, JSON.stringify(i.text)); go(before ? `/threads/${to}` : `/threads?cwd=${encodeURIComponent(v.cwd)}`) })
  const settings: Settings = { model: v.model, effort: v.effort, mode: v.mode }
  const send = async (text: string, images: string[] = [], how?: string) => (await attempt(async () => { await api('POST', `/api/threads/${id}/send`, { text, images, how }); return true })) ?? false
  const mark = (p: any, said: string) => attempt(() => api('POST', `/api/threads/${id}/mark`, p), said)
  return <><section className={`thread ${row?.split === 'side' ? 'side-chat' : ''}`}><header>
    <span className="only-s"><Button small kind="quiet" icon={L.ChevronLeft} title="All sessions" onClick={() => go('/threads?list')} /></span>{agent ? <Avatar agent={agent} size={36} state={v.state === 'running' ? 'running' : v.state === 'waiting' ? 'waiting' : undefined} /> : <span className={`dot ${v.asks.length ? 'waiting' : ext ? ext.status : v.state}`} />}
    <div className="grow">{naming !== undefined ? <input autoFocus value={naming} aria-label="Session name" onChange={e => setNaming(e.target.value)} onBlur={() => setNaming(undefined)} onKeyDown={e => { if (e.key === 'Escape') setNaming(undefined); if (e.key === 'Enter') { void attempt(() => api('POST', `/api/threads/${id}/rename`, { title: naming })); setNaming(undefined) } }} /> : <h1 className="clip" title={row?.title} onDoubleClick={() => setNaming(row?.title ?? '')}>{row?.title ?? 'New session'}</h1>}<small>{row?.split ? <><L.GitFork size={12} /><Link to={`/threads/${row.parentId}`} className="clip">{row.split === 'side' ? 'Side chat of' : 'Fork of'} {parent?.title ?? 'another session'}</Link></> : <><L.Folder size={12} /><span className="clip" title={v.cwd}>{folder(v.cwd)}</span></>}{row?.branch && <span className="hide-s row" style={{ gap: 4 }}><L.GitBranch size={12} />{row.branch}</span>}{v.taskId && <Link to={`/tasks/${v.taskId}`}>T-{v.taskId}</Link>}</small></div>
    {row?.split && row.parentId && <BranchActions row={row} main={row.parentId} working={['running', 'waiting', 'starting'].includes(v.state)} after={away} />}
    {!second && <><Button small kind="quiet" icon={L.PanelRight} title={panel ? 'Hide the side panel' : 'Show the side panel'} onClick={() => setPanel(panel ? null : 'steps')} />
      <Menu button={o => <Button small kind="quiet" icon={L.Ellipsis} title="More" onClick={o} />} items={[{ label: 'Rename', icon: L.Pencil, run: () => setNaming(row?.title ?? '') }, { label: row?.pinned ? 'Unpin' : 'Pin', icon: L.Pin, run: () => mark({ pinned: !row?.pinned }, row?.pinned ? 'Unpinned' : 'Pinned') }, { label: 'Side chat', hint: 'Ask something beside the main chat', icon: L.MessagesSquare, run: () => go(`/threads/${id}?with=side`) }, { label: 'Fork', hint: 'Continue in a copy', icon: L.GitFork, run: () => fork() }, { label: 'Open beside another', icon: L.Columns2, run: () => setPairing(true) }, { label: 'Turn into a task', hint: 'Hand the follow-up to an agent', icon: L.SquareKanban, run: () => go(`/board/new?title=${encodeURIComponent(row?.title ?? '')}&cwd=${encodeURIComponent(v.cwd)}`) }, null, { label: 'Mark unread', icon: L.Mail, run: () => { void mark({ unread: true }, 'Marked unread'); go('/threads?list') } }, { label: row?.archived ? 'Move out of the archive' : 'Archive', icon: L.Archive, run: () => mark({ archived: !row?.archived }, row?.archived ? 'Restored' : 'Archived') }]} /></>}
    {second && <Button small kind="quiet" icon={L.X} title="Close this side" onClick={() => go(location.pathname)} />}
  </header>
    <Talk items={t.items} thread={id} by={v.agentId} cwd={v.cwd} state={ext?.status === 'busy' ? 'running' : v.state} asks={v.asks} retry={ext?.status === 'busy' ? `Working in ${ext.app.includes('desktop') ? 'the desktop app' : ext.app}` : v.retry} hasEarlier={t.hasEarlier} earlier={t.earlier} loadingEarlier={t.loadingEarlier} onFork={fork} onSide={side && (i => void side('', [], i))} onEdit={i => void edit(i)} branches={v.branches} since={row?.split === 'side' ? row.born : 0} />
    {ext ? <div className="compose"><div><div className="box pad row" style={{ gap: 12 }}><L.MonitorSmartphone size={20} className="muted" style={{ flex: 'none' }} /><div className="grow"><h3>Open in {ext.app.includes('desktop') ? 'the Claude desktop app' : 'another Claude Code window'}</h3><p className="muted" style={{ fontSize: 13 }}>{ext.status === 'idle' ? 'You are watching it live. Move it here to write, or work in a copy.' : 'You are watching it live. While it works there, you can only write in a copy.'}</p></div>{side && <Button icon={L.MessagesSquare} onClick={() => void side('', [])}>Side chat</Button>}<Button icon={L.GitFork} onClick={() => fork()}>Fork</Button>{ext.status === 'idle' && <Button kind="main" icon={L.LogIn} onClick={async () => { if (await confirm('Continue this session here?', 'Its process in the other app ends, along with anything it left running in the background. The conversation is kept, and you can open it there again later.', 'Continue here')) void attempt(() => api('POST', `/api/threads/${id}/takeover`), 'The session is yours to continue here') }}>Continue here</Button>}</div></div></div>
      : <Composer key={id} id={id} cwd={v.cwd} view={v} settings={settings} onSettings={p => void attempt(() => api('POST', `/api/threads/${id}/configure`, p))} onSend={send} onSide={side} autoFocus={!matchMedia('(pointer:coarse)').matches} />}
  </section>{panel && !second && !q.get('with') && <Side id={id} view={v} items={t.items} panel={panel} onPanel={p => setPanel(p ?? null)} onAsk={text => { if (ext) toast('This session is open elsewhere. Fork it first.', true); else void send(text) }} />}
    {pairing && <Dialog title="Open beside another session" onClose={() => setPairing(false)}><div className="files" style={{ maxHeight: 380, overflow: 'auto' }}>{rows?.filter(r => r.id !== id && !r.archived).slice(0, 40).map(r => <button key={r.id} type="button" className="fitem" onClick={() => { setPairing(false); go(`/threads/${id}?with=${r.id}`) }}><span className={`dot ${stateOf(r)}`} /><span className="clip">{r.title}</span><small>{ago(r.active)}</small></button>)}</div></Dialog>}</>
}

function Fresh() {
  const s = useAppState(), { q } = useRoute(), [cwd, setCwd] = useLocal('cwd', ''), [set, setSet] = useLocal<Settings>('settings', { model: '', effort: '', mode: 'default' }), [tree, setTree] = useState<string>(), dir = q.get('cwd') || cwd || s?.cwd || '', [other, setOther] = useState<string>(), trust = useApi<{ trusted: boolean; brings: string[] }>(dir ? `/api/trust?cwd=${encodeURIComponent(dir)}` : null, ['settings']).data
  const trees = useApi<{ path: string; branch: string }[]>(dir ? `/api/worktrees?cwd=${encodeURIComponent(dir)}` : null).data
  if (!s) return <section className="thread"><Loading /></section>
  const folders = [...new Set([dir, s.cwd, ...s.folders])].filter(Boolean)
  return <section className="thread"><header className="only-s"><Button small kind="quiet" icon={L.ChevronLeft} onClick={() => go('/threads?list')}>All sessions</Button></header><div style={{ flex: 1, display: 'grid', alignContent: 'center', gap: 20, padding: '24px 0' }}><div style={{ maxWidth: 760, width: '100%', margin: '0 auto', padding: '0 20px' }}><h1 style={{ fontSize: 26 }}>What should Claude work on?</h1>
    <div className="row wrap" style={{ marginTop: 14 }}><Menu align="left" button={o => <Button small icon={L.Folder} onClick={o}>{folder(dir)}<L.ChevronDown size={13} /></Button>} items={[...folders.slice(0, 14).map(f => ({ label: folder(f), hint: f, on: f === dir, run: () => { setCwd(f); if (q.get('cwd')) go('/threads', true) } })), null, { label: 'Another folder', icon: L.FolderInput, run: () => setOther(dir) }]} />
      {trees && <Menu align="left" button={o => <Button small icon={L.GitBranch} onClick={o}>{trees.find(t => t.path === dir)?.branch ?? 'Branch'}<L.ChevronDown size={13} /></Button>} items={[...trees.slice(0, 14).map(t => ({ label: t.branch, hint: folder(t.path), on: t.path === dir, run: () => setCwd(t.path) })), null, { label: 'New worktree', hint: 'Work on a branch in its own folder', icon: L.GitBranchPlus, run: () => setTree('') }]} />}</div></div>
    <Composer id="new" cwd={dir} settings={set} onSettings={p => setSet({ ...set, ...p })} autoFocus placeholder="Describe the work. Use @ for files and / for commands." onSend={async (text, images) => (await attempt(async () => { const r = await api('POST', '/api/threads', { prompt: text, images, cwd: dir, ...set }); setTimeout(() => go(`/threads/${r.id}`)); return true })) ?? false} />
    {trust && !trust.trusted && <div style={{ maxWidth: 760, margin: '0 auto', padding: '0 20px' }}><div className="ask"><header><L.ShieldAlert size={18} /><div><h3>Do you trust {folder(dir)}?</h3><p className="muted">It brings its own Claude settings ({trust.brings.join(', ')}). They can run commands on this server without asking. Until you trust the folder, sessions here leave them out, and its CLAUDE.md too.</p></div></header><footer><Button icon={L.ShieldCheck} onClick={() => attempt(() => api('PUT', '/api/settings', { trust: dir }), 'Trusted')}>Trust this folder</Button></footer></div></div>}
    {!s.account?.signedIn && <div style={{ maxWidth: 760, margin: '0 auto', padding: '0 20px' }}><SignIn /></div>}</div>
    {tree !== undefined && <Dialog title="New worktree" onClose={() => setTree(undefined)}><Field label="Branch name" hint={`Creates ${dir}-<name> from the current commit.`}>{i => <input id={i} autoFocus value={tree} onChange={e => setTree(e.target.value)} />}</Field><footer><Button kind="main" onClick={() => attempt(async () => { const r = await api('POST', '/api/worktrees', { cwd: dir, name: tree }); setCwd(r.path); setTree(undefined) }, 'Worktree created')}>Create</Button></footer></Dialog>}
    {other !== undefined && <Dialog title="Another folder" onClose={() => setOther(undefined)}><Field label="Full path" hint={`Inside ${s.roots.join(' or ')}.`}>{i => <input id={i} autoFocus value={other} onChange={e => setOther(e.target.value)} />}</Field><footer><Button kind="main" onClick={() => attempt(async () => { const r = await api('GET', `/api/files?path=${encodeURIComponent(other)}`); setCwd(r.path); setOther(undefined) })}>Use this folder</Button></footer></Dialog>}</section>
}
export function SignIn() {
  return <div className="ask"><header><L.KeyRound size={18} /><div><h3>Sign in to Claude on this server</h3><p className="muted">Sessions started here need Claude credentials on this server, and there are none yet. Set ANTHROPIC_API_KEY in the service's environment, or sign in with your Claude Console account: a terminal opens with the command typed in, press Enter, open the link it shows, and paste the code back.</p></div></header><footer><Button kind="main" icon={L.SquareTerminal} onClick={() => attempt(async () => { await api('POST', '/api/account/signin'); go('/files?tab=terminal') })}>Open the sign-in</Button><Button onClick={() => attempt(async () => { const a = await api('POST', '/api/account/check'); toast(a.signedIn ? 'Signed in' : 'Not signed in yet', !a.signedIn) })}>Check again</Button></footer></div>
}
export function Threads() {
  const { parts, q } = useRoute(), rows = useThreads(), id = parts[1], pair = q.get('with')
  return <div className={`threads ${id || !q.has('list') ? 'open' : ''}`}><List rows={rows} current={id} /><div className={`panes ${pair ? 'two' : ''}`}>{id ? <ThreadPane key={id} id={id} row={rows?.find(r => r.id === id)} /> : <Fresh />}{id && pair === 'side' ? <NewSide key={`${id}:${q.get('at') ?? ''}`} main={id} cwd={rows?.find(r => r.id === id)?.cwd ?? ''} upTo={q.get('at') ?? undefined} /> : id && pair && <ThreadPane key={pair} id={pair} row={rows?.find(r => r.id === pair)} second />}</div></div>
}
