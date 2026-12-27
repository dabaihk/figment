// When the plan behind a program has run out, and until when. It follows from the limits the program told last, so a restart
// changes nothing about it. Only the crew waits for a plan: the captain's own sessions go on as the program lets them.
import { setting, setSetting } from './db.ts'
import { changed } from './bus.ts'
import type { Backend } from './drivers/index.ts'

const UNKNOWN = 30 * 60_000
type Window = { at: number; /** Seconds. */ resetsAt?: number | null; /** Claude. */ status?: string; key?: boolean; /** Codex. */ usedPercent?: number; reached?: string | null; spendControl?: boolean | null; credits?: { hasCredits: boolean; unlimited: boolean } | null }
/** Models and limits belong to a program. Claude's have the plain name. */
export const keyOf = (key: string, backend: Backend) => backend === 'claude' ? key : `${key}:${backend}`
export const usesCredits = () => setting('codex_credits', false)
const windows = (b: Backend) => Object.values(setting<Record<string, Window>>(keyOf('limits', b), {}))
const end = (w: Window) => w.resetsAt ? w.resetsAt * 1000 : w.at + UNKNOWN
const usedUp = (b: Backend, w: Window) => b === 'claude' ? w.status === 'rejected' && !w.key : (w.usedPercent ?? 0) >= 100
const latest = (ends: number[]) => Math.max(0, ...ends.filter(e => e > Date.now()))
/** When the crew may use the program again, in milliseconds. 0 while it may. */
export function outUntil(b: Backend): number {
  const tried = setting(`tried:${b}`, 0), known = windows(b).filter(w => w.at > tried), stop = setting(`stop:${b}`, { at: 0, until: 0 }), last = known.reduce<Window | undefined>((a, w) => !a || w.at >= a.at ? w : a, undefined)
  const ends = stop.at > tried ? [stop.until] : [], bought = b === 'codex' && usesCredits() && !!(last?.credits?.hasCredits || last?.credits?.unlimited)
  if (!bought) ends.push(...known.filter(w => usedUp(b, w)).map(end))
  // It says that nothing goes any more, but no window says until when.
  if (b === 'codex' && last && !latest(ends) && (last.spendControl || (last.reached && !bought))) ends.push(last.at + UNKNOWN)
  return latest(ends)
}
/** A turn was refused because of the plan, or by the provider's own limit for a key, which names no time. */
export function ranOut(b: Backend): number {
  const until = outUntil(b) || latest(windows(b).filter(w => usedUp(b, w)).map(end)) || Date.now() + UNKNOWN
  setSetting(`stop:${b}`, { at: Date.now(), until }); changed('account'); return until
}
/** The captain says that it goes again. What is told from now on counts, and nothing from before. */
export const tryAgain = (b: Backend) => { setSetting(`tried:${b}`, Date.now()); changed('account') }
