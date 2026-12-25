// Side chats and forks: where they split off, what they are doing, and what to do with them.
import { useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, go } from './store.ts'
import { Button, Empty, Link, Loading, Menu } from './ui.tsx'
import { Composer, type Settings } from './composer.tsx'
import { stateOf, useThreads, type Row } from './threads.tsx'

export type Branch = { id: string; title: string; branch: 'fork' | 'side'; at: string | null; merged: number | null; archived: number; created_at: number; state: string }
const word = (b: { branch: string; merged: any; archived: any; state: string }) => ['running', 'starting'].includes(b.state) ? 'working' : b.state === 'waiting' ? 'needs you' : b.merged ? 'brought back' : b.archived ? 'discarded' : b.branch === 'side' ? 'open' : ''
/** Side chats open beside the conversation; a fork is a conversation of its own. */
export const branchLink = (main: string, b: { id: string; branch: string }) => b.branch === 'side' ? `/threads/${main}?with=${b.id}` : `/threads/${b.id}`

export function BranchMarks({ main, list }: { main: string; list: Branch[] }) {
  return <div className="marks">{list.map(b => { const w = word(b); return <Link key={b.id} to={branchLink(main, b)} className={`mark ${b.archived && !b.merged ? 'gone' : ''} ${w === 'needs you' ? 'calls' : ''}`} title={b.title}>{w === 'working' ? <L.LoaderCircle size={13} className="spin" /> : b.branch === 'side' ? <L.MessagesSquare size={13} /> : <L.GitFork size={13} />}<span className="clip">{b.title}</span>{w && <small>{w}</small>}</Link> })}</div>
}
export function Brought({ meta, main, read, children }: { meta: any; main: string; read: boolean; children: React.ReactNode }) {
  return <section className="brought" aria-label="Brought back from a side chat"><header><L.CornerDownLeft size={14} /><Link to={`/threads/${main}?with=${meta.from}`} className="clip">{meta.title}</Link>{!read && <small>Claude reads this with your next message</small>}</header>{children}</section>
}
/** What can be done with a branch, in its header. */
export function BranchActions({ row, main, working, after }: { row: Row; main: string; working: boolean; after: () => void }) {
  const [busy, setBusy] = useState(false), side = row.split === 'side'
  const back = async (how: string) => { setBusy(true); const ok = await attempt(async () => { await api('POST', `/api/threads/${row.id}/back`, { how }); return true }, 'Brought back to the main chat'); setBusy(false); if (ok && side) after() }
  if (row.archived && side) return <span className="chip">{row.merged ? 'brought back' : 'discarded'}</span>
  return <><Menu button={o => <Button small kind={side ? 'main' : 'plain'} icon={L.CornerDownLeft} busy={busy} disabled={working} title="Bring back to the main chat" onClick={o}><span className="hide-s">Bring back</span></Button>} items={[{ label: 'The last answer', hint: 'As it stands', icon: L.MessageSquareText, run: () => void back('answer') }, { label: 'A short summary', hint: 'Claude writes it now', icon: L.ListCollapse, run: () => void back('summary') }]} />
    {side && <Button small kind="quiet" icon={L.Trash2} title="Discard this side chat" onClick={async () => { if (await attempt(async () => { await api('POST', `/api/threads/${row.id}/discard`); return true }, 'Discarded. The main chat is untouched.')) after() }} />}</>
}
/** The empty side of a side chat. Nothing is created until the first message is sent. */
export function NewSide({ main, cwd, upTo }: { main: string; cwd: string; upTo?: string }) {
  const settings: Settings = { model: '', effort: '', mode: 'default' } // not shown: it takes over those of the main chat
  return <section className="thread side-chat"><header><L.MessagesSquare size={17} className="muted" /><div className="grow"><h1>Side chat</h1><small>{upTo ? 'Knows the chat up to the message you picked' : 'Knows everything said so far'}</small></div><Button small kind="quiet" icon={L.X} title="Close this side" onClick={() => go(`/threads/${main}`)} /></header>
    <div className="talk"><div><Empty icon={L.MessagesSquare} title="Ask on the side">A quick question, a deployment, something to try. The main chat goes on and never sees the steps. Afterwards you bring the result back or throw it away.</Empty></div></div>
    <Composer id={`side:${main}`} cwd={cwd} settings={settings} onSettings={() => {}} plain autoFocus placeholder="What do you need on the side?" onSend={async (text, images) => (await attempt(async () => { const r = await api('POST', `/api/threads/${main}/side`, { text, images, upTo }); setTimeout(() => go(`/threads/${main}?with=${r.id}`, true)); return true })) ?? false} /></section>
}
/** The whole family of a conversation, from its first ancestor down. */
export function BranchTree({ id }: { id: string }) {
  const rows = useThreads()
  if (!rows) return <Loading />
  let top = rows.find(r => r.id === id); for (let n = 0; top?.parentId && n < 30; n++) { const up = rows.find(r => r.id === top!.parentId); if (!up) break; top = up }
  const kids = (r: Row) => rows.filter(x => x.parentId === r.id).sort((a, b) => a.active - b.active)
  if (!top || !kids(top).length) return <div className="scroll"><Empty icon={L.GitFork} title="No branches yet" action={<Button icon={L.MessagesSquare} onClick={() => go(`/threads/${id}?with=side`)}>Start a side chat</Button>}>Fork a chat to take it another way, or ask something on the side without filling up this one.</Empty></div>
  const Node = (r: Row, depth: number): React.ReactNode => { const w = depth ? word({ branch: r.split, merged: r.merged, archived: r.archived, state: r.asks ? 'waiting' : stateOf(r) }) : ''; return <div key={r.id}><Link to={r.split === 'side' && r.parentId ? `/threads/${r.parentId}?with=${r.id}` : `/threads/${r.id}`} className={`fitem ${r.id === id ? 'on' : ''}`} style={{ paddingLeft: 8 + depth * 18, opacity: r.archived ? 0.6 : 1 }}>{!depth ? <L.MessageSquare size={14} /> : r.split === 'side' ? <L.MessagesSquare size={14} /> : <L.GitFork size={14} />}<span className="clip">{r.title}</span><small>{w || ago(r.active)}</small></Link>{depth < 12 && kids(r).map(k => Node(k, depth + 1))}</div> }
  return <div className="scroll"><div className="files">{Node(top, 0)}</div></div>
}
