// One stream of events. Triggers listen to it, the activity page shows it, browsers hear about changes from it.
import { EventEmitter } from 'node:events'
import { insert, run } from './db.ts'

export type CrewEvent = { id: number; at: number; type: string; source: string; title: string; payload: Record<string, any> }
export const bus = new EventEmitter()
bus.setMaxListeners(100)

let since = 0
/** `payload.project` says which project it happened in. */
export function emit(type: string, title: string, payload: Record<string, any> = {}, source = ''): CrewEvent {
  const at = Date.now()
  const id = insert('events', { at, type, source, title, payload, project: payload.project ?? 'main' })
  if (++since >= 500) { since = 0; run('delete from events where id < ?', id - 20000) }
  const e = { id, at, type, source, title, payload }
  bus.emit('event', e)
  return e
}
/** Runs something that may be taken back, without word of it getting out. Whoever calls this tells the pages what came of it. */
let hushed = false
export const isHushed = () => hushed
export function hush<T>(f: () => T): T { const was = hushed; hushed = true; try { return f() } finally { hushed = was } }
/** Tells open pages that a kind of record changed, so they read it again. */
const dirty = new Set<string>()
export function changed(...what: string[]) {
  if (hushed) return
  if (!dirty.size) setTimeout(() => { const w = [...dirty]; dirty.clear(); bus.emit('changed', w) }, 60)
  for (const w of what) dirty.add(w)
}
