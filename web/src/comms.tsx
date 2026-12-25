// Channels and direct messages: what the crew says to each other and to the captain.
import { useEffect, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, clock, go, useApi, when } from './store.ts'
import { Avatar, Button, Dialog, Empty, Field, Link, Loading, Menu, confirm, useAgents, You, type Agent } from './ui.tsx'
import { Md } from './content.tsx'
import { say } from './voice.ts'
type Channel = { id: number; kind: 'channel' | 'direct'; name: string; topic: string; members: string[]; unread: number; named: boolean; last: string | null; last_by: string | null; last_at: number | null }
type Message = { id: number; author_id: string | null; author: string; body: string; reply_to: number | null; task_id: number | null; flow_id: number | null; created_at: number }
const NONE: Channel[] = []

export function Comms({ id }: { id?: number }) {
  const list = useApi<Channel[]>('/api/channels', ['messages', 'agents']).data, agents = useAgents() ?? [], [edit, setEdit] = useState<Partial<Channel>>()
  const all = list ?? NONE, cur = all.find(c => c.id === id) ?? (id ? undefined : all.find(c => c.kind === 'channel'))
  if (!list) return <Loading />
  const Row = ({ c }: { c: Channel }) => { const a = agents.find(x => c.members.includes(x.id)); return <Link to={`/comms/${c.id}`} className={`titem ${c.id === cur?.id ? 'on' : ''}`}>{c.kind === 'direct' ? <Avatar agent={a} size={24} /> : <L.Hash size={16} />}<b className="clip">{c.name}</b>{c.unread > 0 ? <span className={`chip ${c.named ? 'warn' : ''}`}>{c.unread}</span> : <small className="muted">{c.last_at ? ago(c.last_at) : ''}</small>}</Link> }
  const open = (a: Agent) => attempt(async () => { const c = await api('POST', '/api/channels', { agent: a.id }); go(`/comms/${c.id}`) })
  return <div className={`threads comms ${id ? 'has' : ''}`}><aside className="tlist"><header><div className="row"><h1 className="grow">{say.comms}</h1><Menu button={o => <Button small icon={L.Plus} title="New conversation" onClick={o} />} items={[{ label: 'New channel', icon: L.Hash, run: () => setEdit({}) }, ...agents.map(a => ({ label: `Write to ${a.name}`, icon: L.MessageSquare, run: () => void open(a) }))]} /></div></header>
    <div className="pad8"><p className="lab muted">Channels</p>{all.filter(c => c.kind === 'channel').map(c => <Row key={c.id} c={c} />)}{all.some(c => c.kind === 'direct') && <p className="lab muted">Direct</p>}{all.filter(c => c.kind === 'direct').map(c => <Row key={c.id} c={c} />)}</div></aside>
    {cur ? <Talk key={cur.id} c={cur} agents={agents} onEdit={() => setEdit(cur)} /> : <Empty icon={L.Radio} title="That conversation does not exist" />}
    {edit && <Edit c={edit} onClose={() => setEdit(undefined)} />}</div>
}
function Edit({ c, onClose }: { c: Partial<Channel>; onClose: () => void }) {
  const [name, setName] = useState(c.name ?? ''), [topic, setTopic] = useState(c.topic ?? '')
  const save = () => attempt(async () => { const r = await api(c.id ? 'PUT' : 'POST', `/api/channels${c.id ? `/${c.id}` : ''}`, { name, topic }); onClose(); go(`/comms/${r.id}`) })
  return <Dialog title={c.id ? 'Channel' : 'New channel'} onClose={onClose}><form className="form" onSubmit={e => { e.preventDefault(); void save() }}><Field label="Name" wide>{i => <input id={i} autoFocus required value={name} placeholder="releases" onChange={e => setName(e.target.value)} />}</Field><Field label="What it is for" wide hint="Agents see this, and choose a channel by it.">{i => <input id={i} value={topic} onChange={e => setTopic(e.target.value)} />}</Field>
    <div className="form-end"><Button kind="main" type="submit">Save</Button>{c.id && <Button kind="bad" onClick={async () => { if (await confirm(`Close #${c.name}?`, 'Nobody can read or write there any more.', 'Close it')) { await attempt(() => api('PUT', `/api/channels/${c.id}`, { archived: true })); onClose(); go('/comms') } }}>Close the channel</Button>}</div></form></Dialog>
}
function Talk({ c, agents, onEdit }: { c: Channel; agents: Agent[]; onEdit: () => void }) {
  const got = useApi<Message[]>(`/api/channels/${c.id}/messages`, ['messages']).data, [older, setOlder] = useState<Message[]>([]), [text, set] = useState(''), [reply, setReply] = useState<Message>(), [end, setEnd] = useState(false), box = useRef<HTMLDivElement>(null), area = useRef<HTMLTextAreaElement>(null)
  const list = [...older, ...(got ?? [])], last = got?.at(-1)?.id
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); if (last && !document.hidden) void api('POST', `/api/channels/${c.id}/seen`).catch(() => {}) }, [last, c.id])
  const send = async () => { if (!text.trim()) return; const r = await attempt(() => api('POST', `/api/channels/${c.id}/messages`, { body: text, reply_to: reply?.id })); if (r) { set(''); setReply(undefined) } }
  const more = () => attempt(async () => { const r = await api<Message[]>('GET', `/api/channels/${c.id}/messages?before=${list[0].id}`); setOlder(o => [...r, ...o]); if (r.length < 60) setEnd(true) })
  const word = /(^|\s)@([\p{L}\p{N}_-]*)$/u.exec(text)?.[2]?.toLowerCase(), names = word === undefined || c.kind === 'direct' ? [] : [...agents.map(a => a.name), 'crew'].filter(n => n.toLowerCase().startsWith(word) && n.toLowerCase() !== word).slice(0, 6)
  const name = (n: string) => { set(text.replace(/@[\p{L}\p{N}_-]*$/u, `@${n} `)); area.current?.focus() }
  return <section className="thread"><header><span className="only-s"><Button small kind="quiet" icon={L.ChevronLeft} title="All conversations" onClick={() => go('/comms')} /></span><div className="grow"><h2 className="clip">{c.kind === 'channel' && '#'}{c.name}</h2><small className="muted clip">{c.kind === 'direct' ? 'Between you and them, or among themselves' : c.topic}</small></div>{c.kind === 'channel' && <Button small kind="quiet" icon={L.Pencil} title="Change this channel" onClick={onEdit} />}</header>
    <div className="talk" ref={box}><div>{list.length >= 60 && !end && <Button small kind="quiet" onClick={more}>Earlier messages</Button>}{got && !list.length && <Empty icon={L.Radio} title="Nothing was said here yet">Name an agent with @ to reach them. Without a name nobody is woken.</Empty>}
      {list.map((m, i) => { const a = agents.find(x => x.id === m.author_id), me = m.author_id === 'you', to = m.reply_to ? list.find(x => x.id === m.reply_to) : undefined, same = i > 0 && list[i - 1].author === m.author && m.created_at - list[i - 1].created_at < 300_000 && !to
        return <article key={m.id} className={`msg ${same ? 'same' : ''}`}>{same ? <span /> : a ? <Avatar agent={a} size={34} /> : me ? <You size={34} /> : <span className="sq"><L.Workflow size={18} /></span>}<div>{!same && <p><b>{me ? say.you : m.author}</b> <small className="muted" title={when(m.created_at)}>{Date.now() - m.created_at > 86_400_000 ? when(m.created_at) : clock(m.created_at)}</small>{m.task_id && <Link to={`/tasks/${m.task_id}`} className="chip">T-{m.task_id}</Link>}{m.flow_id && <Link to={`/workflows/runs/${m.flow_id}`} className="chip">Run {m.flow_id}</Link>}</p>}{to && <p className="muted clip quote">{to.author === 'you' ? say.you : to.author}: {to.body.slice(0, 120)}</p>}<Md text={m.body} /></div><Button small kind="quiet" icon={L.Reply} title="Answer this" onClick={() => { setReply(m); area.current?.focus() }} /></article> })}</div></div>
    <form className="say" onSubmit={e => { e.preventDefault(); void send() }}>{names.length > 0 && <div className="row">{names.map(n => <Button small key={n} onClick={() => name(n)}>@{n}</Button>)}</div>}{reply && <p className="row muted"><L.Reply size={14} /><span className="grow clip">{reply.body.slice(0, 120)}</span><Button small kind="quiet" icon={L.X} title="Do not answer this" onClick={() => setReply(undefined)} /></p>}
      <div className="row"><textarea ref={area} rows={2} value={text} aria-label="Message" placeholder={c.kind === 'direct' ? `Write to ${c.name}` : `Write in #${c.name}. @Name reaches somebody`} onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Tab' && names[0]) { e.preventDefault(); name(names[0]) } if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} /><Button kind="main" type="submit" icon={L.SendHorizontal} title="Send" disabled={!text.trim()} /></div></form></section>
}
