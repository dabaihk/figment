// The ways to pay: a login or a key for each program. Which are on, how much a key may be billed in a month, and what takes
// over when one cannot go on. Nothing changes from a plan to a key by itself: only where the captain switched that on.
import { all, insert, one, run, setSetting, setting, update } from './db.ts'
import { changed, emit } from './bus.ts'
import { config } from './config.ts'
import { BACKENDS, isBackend, programOf, type Backend } from './drivers/index.ts'
import { dropKey, keyFor, lastFour, saveKey, wrongKey, type Paid } from './keys.ts'
import { envKey, onEnvKey } from './login.ts'
import { outUntil, ranOut, tryAgain } from './plans.ts'

export const isPaid = (b: string): b is Paid => b === 'claude-api' || b === 'openai-api'
export const NAME: Record<Backend, string> = { claude: 'Claude login', codex: 'ChatGPT login', 'claude-api': 'Anthropic key', 'openai-api': 'OpenAI key' }
/** Where a limit is set that holds whatever happens on this server. */
const LIMITS: Record<Paid, string> = { 'claude-api': 'https://platform.claude.com/settings/limits', 'openai-api': 'https://platform.openai.com/settings/organization/limits' }
for (const id of BACKENDS) run('insert or ignore into backends(id, name, program, sign_in, enabled) values(?,?,?,?,?)', id, NAME[id], programOf(id), isPaid(id) ? 'key' : 'login', isPaid(id) ? 0 : 1)

type Row = { id: Backend; name: string; program: string; sign_in: string; enabled: number; month_cap: number; fallback: string; broken: string }
const row = (b: Backend) => one<Row>('select * from backends where id=?', b)!
export class Wrong extends Error { status = 400 }

// ---------------------------------------------------------------- what an empty choice means
/** What pays for Claude where nobody chose: agents left on the default, what is built in, dictation. */
export const standard = (): Backend => setting<string>('standard', 'claude') === 'claude-api' ? 'claude-api' : 'claude'
export const chosen = (b?: string | null): Backend => isBackend(b) ? b : standard()

// ---------------------------------------------------------------- money
const month = (add = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + add, 1).getTime() }
/** Turns on the login that a key of the environment paid for belong to the Anthropic key. */
export const spentMonth = (b: Backend) => one<{ c: number }>(`select coalesce(sum(cost),0) c from usage where backend in (?, ?) and kind='billed' and at>=?`, b, b === 'claude-api' ? 'claude' : b, month())!.c
/** What running turns may still cost. Set by the thread layer. */
export const running: { held: (b: Backend, except?: string) => number } = { held: () => 0 }
export const capOf = (b: Backend) => isPaid(b) ? row(b).month_cap : 0
/** Billed dollars that are left this month. Without a cap there is no end. */
export const left = (b: Backend, except?: string) => { const cap = capOf(b); return cap > 0 ? Math.max(0, cap - spentMonth(b) - running.held(b, except)) : Infinity }
export const atCap = (b: Backend) => { const cap = capOf(b); return cap > 0 && spentMonth(b) >= cap - 1e-6 }
export const capText = (b: Backend) => `The month cap of $${capOf(b)} for the ${NAME[b]} is reached.`
/** What a turn is billed to. With a key in the service's environment and no login, `claude` is billed too. */
export const billsTo = (b: Backend, billed: boolean): Backend => billed && b === 'claude' ? 'claude-api' : b

// ---------------------------------------------------------------- whether one can go on
export type Stop = { kind: 'off' | 'key' | 'broken' | 'cap' | 'limit' | 'held'; why: string; until: number }
const LATER = 30 * 60_000
export function stopped(b: Backend, except?: string): Stop | undefined {
  const r = row(b), later = Date.now() + LATER, money = billsTo(b, b === 'claude' && onEnvKey())
  if (!r.enabled) return { kind: 'off', why: `The ${NAME[b]} is switched off under Settings.`, until: later }
  if (isPaid(b) && !hasKey(b)) return { kind: 'key', why: `There is no ${NAME[b]}. Enter one under Settings.`, until: later }
  if (r.broken) return { kind: 'broken', why: r.broken, until: later }
  if (atCap(money)) return { kind: 'cap', why: capText(money), until: month(1) }
  const out = outUntil(b)
  if (out) return { kind: 'limit', why: isPaid(b) ? `The provider's spending limit for the ${NAME[b]} is reached.` : `The ${b === 'codex' ? 'Codex' : 'Claude'} plan has run out.`, until: out }
  if (left(money, except) <= 0) return { kind: 'held', why: `What is left of the month cap for the ${NAME[money]} is held for turns that are running.`, until: Date.now() + 60_000 }
}
/** What pays for the next turn. The captain's own sessions are not held back by a plan: the program itself says no there. */
export function route(want: Backend, crew: boolean, except?: string): { use?: Backend; stop?: Stop } {
  const stop = stopped(want, except); if (!stop) return { use: want }
  const next = row(want).fallback
  if (isBackend(next) && programOf(next) === programOf(want) && !stopped(next, except)) return { use: next, stop }
  return !crew && stop.kind === 'limit' && !isPaid(want) ? { use: want } : { stop }
}
const hasKey = (b: Paid) => !!keyFor(b) || (b === 'claude-api' && envKey())
/** The provider said no to a turn. */
export function refusedBy(b: Backend, why: 'limit' | 'signin') {
  if (!isPaid(b)) return
  if (why === 'limit') ranOut(b)
  else run('update backends set broken=? where id=?', `The provider did not accept the ${NAME[b]}. Enter another one under Settings.`, b)
  emit('backend.stopped', why === 'limit' ? `The provider's spending limit for the ${NAME[b]} is reached` : `The provider did not accept the ${NAME[b]}`, { backend: b }, b)
  changed('account')
}
export const mend = (b: Backend) => { run(`update backends set broken='' where id=?`, b); tryAgain(b) }

// ---------------------------------------------------------------- the settings
export const list = () => all<Row>('select * from backends').sort((a, b) => BACKENDS.indexOf(a.id) - BACKENDS.indexOf(b.id)).map(r => {
  const paid = isPaid(r.id), stop = stopped(r.id)
  return {
    id: r.id, name: r.name, program: r.program, signIn: r.sign_in, enabled: !!r.enabled, cap: r.month_cap, fallback: r.fallback, standard: standard() === r.id,
    key: isPaid(r.id) ? lastFour(r.id) : null, /** The key is one of the service's environment. */ env: r.id === 'claude-api' && !keyFor('claude-api') && envKey(), /** And sessions on the login use it, for want of one. */ envUsed: r.id === 'claude-api' && onEnvKey(),
    spent: paid ? spentMonth(r.id) : 0, held: paid ? running.held(r.id) : 0, stop: stop && stop.kind !== 'off' ? stop : null, limits: isPaid(r.id) ? LIMITS[r.id] : null,
  }
})
/** For every page. Nothing here says more about a key than that there is one. */
export const brief = () => list().map(({ id, name, program, enabled, cap, fallback, standard }) => ({ id, name, program, enabled, cap, fallback, standard }))
export function save(b: Backend, p: { enabled?: unknown; cap?: unknown; fallback?: unknown; standard?: unknown }) {
  const r = row(b), cap = p.cap === undefined ? r.month_cap : Number(p.cap), on = p.enabled === undefined ? !!r.enabled : !!p.enabled
  if (!(cap >= 0) || cap > 100_000) throw new Wrong('The cap is an amount in dollars.')
  if (cap && !isPaid(b)) throw new Wrong('Only a key has a month cap.')
  if (isPaid(b) && on && !hasKey(b)) throw new Wrong('Enter a key first.')
  if (isPaid(b) && on && !cap) throw new Wrong(`Set a month cap for the ${NAME[b]} first. Without one it cannot be on.`)
  let fallback = p.fallback === undefined ? r.fallback : String(p.fallback ?? '')
  if (p.fallback !== undefined && fallback) {
    if (!isBackend(fallback) || fallback === b || programOf(fallback) !== programOf(b)) throw new Wrong('Only another way to pay for the same program can take over.')
    if (!row(fallback).enabled) throw new Wrong(`Switch the ${NAME[fallback]} on first.`)
  }
  if (p.standard !== undefined && programOf(b) !== 'claude') throw new Wrong('What nobody chose for works with Claude.')
  if (p.standard && !on) throw new Wrong(`Switch the ${NAME[b]} on first.`)
  update('backends', 'id', b, { month_cap: cap, enabled: on, fallback })
  if (!on) { run(`update backends set fallback='' where fallback=?`, b); if (standard() === b && b !== 'claude') setSetting('standard', 'claude') }
  if (p.standard !== undefined) setSetting('standard', p.standard ? b : 'claude')
  changed('account', 'settings')
}
export function enter(b: Backend, key: string) {
  if (!isPaid(b)) throw new Wrong('This one has a login, not a key.')
  const wrong = wrongKey(b, key.trim()); if (wrong) throw new Wrong(wrong)
  saveKey(b, key.trim()); mend(b); changed('account', 'settings')
}
export function forget(b: Backend) {
  if (!isPaid(b)) throw new Wrong('This one has a login, not a key.')
  dropKey(b); run(`update backends set broken='' where id=?`, b)
  if (!hasKey(b)) save(b, { enabled: false }); changed('account', 'settings')
}
/** A turn outside of any session, such as a correction of dictation. */
export const paidAside = (b: Backend, what: string, model: string, cost: number) => insert('usage', { at: Date.now(), thread_id: what, backend: b, model, cost, kind: 'billed' })
