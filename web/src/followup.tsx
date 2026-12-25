import { useState } from 'react'
import * as L from 'lucide-react'
import { api, attempt, useLocal } from './store.ts'
import { Button, Dialog, Field, Select, useAgents, type Icon, type Task } from './ui.tsx'
import { say } from './voice.ts'

type Props = { /** The key of the card on the bridge. */ of: string; /** Who did the work. */ by?: string | null; /** What sending does to the card as well. */ also?: 'accept' | 'approve'; plan?: boolean; note?: string; icon?: Icon; disabled?: boolean; onDone: (next: Task) => void }
/** Settles what is in front of the captain and says what comes next: more from the same agent, or the work handed to another. */
export function FollowUp(p: Props) {
  const [open, set] = useState(false), crew = useAgents()?.filter(a => !(p.plan && a.id === p.by))
  if (!crew?.length) return null
  return <><Button icon={p.icon ?? L.CornerDownRight} disabled={p.disabled} onClick={() => set(true)}>{p.plan ? 'Hand to another agent' : p.also === 'accept' ? 'Accept and follow up' : p.also === 'approve' ? 'Approve and follow up' : 'Follow up'}</Button>{open && <Form {...p} crew={crew} onClose={() => set(false)} />}</>
}
function Form({ of, by, also, plan, note, crew, onDone, onClose }: Props & { crew: NonNullable<ReturnType<typeof useAgents>>; onClose: () => void }) {
  // Whoever got the last follow-up on this agent's work is likely to get the next one.
  const [last, keep] = useLocal(`follow:${by ?? ''}`, ''), [to, setTo] = useState(() => [last, by].find(id => crew.some(a => a.id === id)) ?? crew[0].id), [text, setText] = useState(''), [busy, setBusy] = useState(false)
  const who = crew.find(a => a.id === to) ?? crew[0], same = who.id === by, ready = !same || !!text.trim()
  const send = async () => { if (!ready || busy) return; setBusy(true); const r = await attempt(() => api<Task>('POST', '/api/follow-ups', { key: of, agent_id: who.id, text, note }), say.aye(who.name)); setBusy(false); if (r) { keep(who.id); onClose(); onDone(r) } }
  return <Dialog title={plan ? 'Who carries out this plan?' : 'What comes next?'} onClose={onClose}><form className="form" onSubmit={e => { e.preventDefault(); void send() }}>
    <Field label="Send to" wide>{i => <Select id={i} value={who.id} onChange={setTo} options={crew.map(a => [a.id, `${a.name}${a.role ? `, ${a.role}` : ''}${a.id === by ? ' (did this)' : ''}${a.enabled ? '' : ' (off duty)'}`])} />}</Field>
    <Field label="Question or instruction" wide hint={same ? `${who.name} goes on in the same conversation. The answer comes back to the bridge.` : `${who.name} gets all of it with your words. The result comes back to the bridge.`}>{i => <textarea id={i} autoFocus rows={4} value={text} onChange={e => setText(e.target.value)} placeholder={same ? 'What should happen next?' : 'Carry this out.'} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send() } }} />}</Field>
    <div className="form-end"><Button type="submit" kind="main" icon={L.Send} busy={busy} disabled={!ready}>{also === 'accept' ? 'Accept and send' : also === 'approve' ? 'Approve and send' : 'Send'}</Button></div></form></Dialog>
}
