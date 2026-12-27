import { useState } from 'react'
import * as L from 'lucide-react'
import { clock, plural } from './store.ts'
import { Button, Menu } from './ui.tsx'

export type Deadline = { key: string; until: number }
export type Sleeping = Deadline & { level: 'decide' | 'read'; title: string; holds: number }

function time(until: number) {
  const d = new Date(until), today = new Date(), tomorrow = new Date()
  tomorrow.setDate(today.getDate() + 1)
  const day = d.toDateString() === today.toDateString() ? 'today' : d.toDateString() === tomorrow.toDateString() ? 'tomorrow' : d.toLocaleDateString()
  return `${day} ${clock(until)}`
}

export function SnoozeMenu({ onChoose }: { onChoose: (until: number) => void }) {
  const [now, setNow] = useState(Date.now)
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const options: [string, number][] = [['An hour', now + 3600000], ['This evening', new Date(now).setHours(19, 0, 0, 0)], ['Tomorrow morning', tomorrow.setHours(8, 30, 0, 0)]]
  return <Menu button={open => <Button small kind="quiet" icon={L.Clock} title="Snooze" onClick={() => { setNow(Date.now()); open() }} />}
    items={options.filter(([, at]) => at > now + 300000).map(([label, at]) => ({ label: `${label} · ${time(at)}`, icon: L.Clock, run: () => onChoose(at) }))} />
}

export function Snoozed({ items, last, restore }: { items: Sleeping[]; last?: Deadline; restore: (d: Deadline) => void }) {
  const [show, setShow] = useState(false)
  if (!items.length) return null
  const decisions = items.filter(i => i.level === 'decide').length, reading = items.length - decisions
  const summary = [decisions && plural(decisions, 'decision'), reading && `${reading} to read`].filter(Boolean).join(' · ')
  const recent = items.find(i => i.key === last?.key && i.until === last.until)
  return <section className="card pad deferred">
    <div className="row wrap"><b className="grow">{summary} snoozed {items.length === 1 ? 'until' : '· next'} {time(items[0].until)}</b>
      <Button small aria-expanded={show} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</Button></div>
    {recent && <div role="status" className="row wrap"><span className="grow">{recent.title} snoozed until {time(recent.until)}</span><Button small onClick={() => restore(recent)}>Undo</Button></div>}
    {show && items.map(i => <div className="row wrap" key={i.key}><span className="grow">{i.title} · {time(i.until)}{i.holds > 0 && ` · Holds up ${plural(i.holds, 'task')}`}</span>
      <Button small onClick={() => restore(i)}>Bring back now</Button></div>)}
  </section>
}
