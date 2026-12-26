// The quartermaster on the bridge: looks after the crew and the workflows, and is there to be told what to change.
import { useRef, useState } from 'react'
import * as L from 'lucide-react'
import { api, attempt, go, useApi, useLocal } from './store.ts'
import { Avatar, Button, Link, type Agent } from './ui.tsx'
import { Md } from './content.tsx'
import { Hearing, join, Mic, useDictation } from './dictation.tsx'
import { say } from './voice.ts'

type Bridge = { agent: Agent; talk: { id: string; state: string; asks: number; said: string; reply: string } | null; notes: { key: string; text: string; ask: string }[]; proposals: { id: number; title: string }[] }

export function Quartermaster({ project: here, empty }: { project: string; empty: boolean }) {
  const d = useApi<Bridge>('/api/quartermaster', ['threads', 'agents', 'workflows', 'proposals', 'settings', 'runs']).data
  const [text, setText] = useLocal(`pip:${here}`, ''), [gone, setGone] = useLocal<string[]>(`pip-later:${here}`, []), [busy, setBusy] = useState(false), now = useRef(text); now.current = text
  const w = useDictation(x => setText(now.current = join(now.current, x)), { get: () => now.current, set: t => setText(now.current = t) })
  if (!d) return null
  const { agent: a, talk, proposals } = d, working = !!talk && ['starting', 'running', 'waiting'].includes(talk.state), notes = d.notes.filter(n => !gone.includes(n.key)).slice(0, 3)
  const tell = async (words: string, fresh = false) => { if (!words.trim() || busy) return false; setBusy(true); const ok = await attempt(() => api('POST', '/api/quartermaster', { text: words, fresh })); setBusy(false); return !!ok }
  const send = async (fresh = false) => { const said = join(now.current, w.finish()); setText(said); if (await tell(said, fresh)) setText('') }
  const later = (key: string) => setGone([...gone.filter(k => d.notes.some(n => n.key === k)), key])
  if (!a.enabled) return <section className="card pad pip" aria-label={a.name}><Avatar agent={a} size={54} /><div className="pip-in"><header><b>{a.name}</b><span className="muted grow">is off duty</span><Button small onClick={() => attempt(() => api('PUT', `/api/agents/${a.id}`, { enabled: true }), say.awake)}>Turn on</Button></header></div></section>
  return <section className="card pad pip" aria-label={a.name}><Avatar agent={a} size={72} mood={working ? talk.asks ? 'confused' : 'working' : undefined} /><div className="pip-in">
    <header><b>{a.name}</b><span className="muted grow">{a.role.split(',')[0]}</span>{talk && <Link to={`/threads/${talk.id}`}>Conversation</Link>}</header>
    {talk ? <>{talk.said && <p className="muted clip">You: {talk.said}</p>}{working ? <p className="muted">{talk.asks ? `${a.name} has a question for you.` : `${a.name} is looking into it…`}</p> : talk.reply && <div className="pip-said"><Md text={talk.reply} /></div>}</> : !notes.length && <p>{empty ? say.pipEmpty : say.pipFine}</p>}
    {proposals.length > 0 && <ul>{proposals.map(p => <li key={p.id}><span>Waits for your yes: <b>{p.title}</b></span><Button small icon={L.Eye} onClick={() => go(`/setup/${p.id}`)}>Look it over</Button></li>)}</ul>}
    {notes.length > 0 && <ul aria-label={`What ${a.name} noticed`}>{notes.map(n => <li key={n.key}><span>{n.text}</span><Button small icon={L.Wrench} disabled={busy} onClick={async () => { if (await tell(n.ask)) later(n.key) }}>Sort it out</Button><Button small kind="quiet" onClick={() => later(n.key)}>Not now</Button></li>)}</ul>}
    <div className="box"><textarea rows={2} value={text} aria-label={`Message for ${a.name}`} placeholder={say.pipHint} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !(matchMedia('(pointer:coarse)').matches && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); void send() } }} /><Hearing d={w} />
      <footer><Mic d={w} />{empty && <Button small icon={L.ListChecks} onClick={() => go('/setup')}>Answer a few questions</Button>}<span className="grow" />{talk && !working && <Button small kind="quiet" disabled={busy || !text.trim()} title="Begin a new conversation with this" onClick={() => send(true)}>Start afresh</Button>}<Button small kind="main" icon={L.ArrowUp} busy={busy} disabled={!text.trim() && !w.heard} onClick={() => send()}>Tell {a.name}</Button></footer></div>
  </div></section>
}
