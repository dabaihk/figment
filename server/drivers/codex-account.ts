// The ChatGPT login of Codex: whether there is one, signing in with a code, signing out. It takes a Codex process that
// belongs to no session and is ended as soon as it is not needed. The code is kept in memory only, and never logged.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '../config.ts'
import { setSetting } from '../db.ts'
import { changed } from '../bus.ts'
import { codex, isInstalled, limitsOf, modelsOf, Server } from './codex.ts'
import type { Model, RateLimits } from './codex-types/index.ts'

/** `key`: an API key is in the Codex home. Figment does not use one. */
export type Account = { state: 'in' | 'out' | 'key' | 'unknown'; email: string | null; plan: string | null }
const NOBODY: Account = { state: 'out', email: null, plan: null }, FRESH = 10 * 60_000, PATIENCE = 20 * 60_000
let known: { at: number; value: Account } | undefined, asking: Promise<Account> | undefined
type Flow = { server?: Server; loginId: string; url: string; code: string; timer?: NodeJS.Timeout }
let flow: Flow | undefined, failure = ''

async function open(note: (method: string, params: any) => void = () => {}) {
  await codex.prepare(false)
  const s: Server = new Server('codex-account', config.codexHome, { note, asked: a => s.refuse(a.id, 'Nothing runs here.') })
  try { await Promise.race([s.greet(), new Promise((_, no) => setTimeout(() => no(new Error('Codex does not answer.')), 20_000).unref())]) } catch (e) { s.leave(0); throw e }
  return s
}
async function read(s: Server): Promise<Account> {
  const { account: a } = await s.ask<{ account: { type: string; email?: string; planType?: string } | null }>('account/read', { refreshToken: false })
  const value: Account = !a ? NOBODY : a.type === 'chatgpt' ? { state: 'in', email: a.email ?? null, plan: a.planType ?? null } : { state: 'key', email: null, plan: null }
  known = { at: Date.now(), value }
  if (value.state === 'in') await Promise.all([
    s.ask<{ data: Model[] }>('model/list', {}).then(r => setSetting('models:codex', modelsOf(r.data))),
    s.ask<{ rateLimits: RateLimits }>('account/rateLimits/read', {}).then(r => setSetting('limits:codex', Object.fromEntries(limitsOf(r.rateLimits).map(l => [l.name, { ...l.info, at: Date.now() }])))),
  ].map(p => p.catch(() => {})))
  return value
}
const look = () => asking ??= (async () => {
  // Without this file nobody has signed in, and no process is needed to know it.
  if (!existsSync(join(config.codexHome, 'auth.json'))) { known = { at: Date.now(), value: NOBODY }; return NOBODY }
  const s = await open(); try { return await read(s) } finally { s.leave(2000) }
})().catch((): Account => { const value: Account = { state: 'unknown', email: null, plan: null }; known = { at: Date.now() - FRESH + 30_000, value }; return value }).finally(() => { asking = undefined; changed('account') })
/** What is known now. The page asks often, so it does not wait: it hears when there is more to say. */
export function account(): Account {
  if (!known || Date.now() - known.at > FRESH) void look()
  return known?.value ?? { state: 'unknown', email: null, plan: null }
}
/** For the page of the settings: who is signed in, and the sign-in that is under way. */
export async function page(force = false) {
  if (!await isInstalled()) return { installed: false as const }
  const value = force || !known ? await look() : account()
  return { installed: true as const, ...value, login: flow?.code ? { url: flow.url, code: flow.code } : null, failure }
}
export async function signIn() {
  if (flow) return page()
  const mine: Flow = flow = { loginId: '', url: '', code: '' }; failure = ''
  const end = (why: string) => { if (flow !== mine) return; clearTimeout(mine.timer); flow = undefined; failure = why; mine.server?.leave(2000); changed('account') }
  try {
    mine.server = await open((method, p) => {
      if (method !== 'account/login/completed' || (p.loginId && mine.loginId && p.loginId !== mine.loginId) || flow !== mine) return
      if (!p.success) return end('The sign-in did not work. Start it again.')
      void read(mine.server!).catch(() => { known = undefined }).then(() => end(''))
    })
    const r = await mine.server.ask<{ loginId: string; verificationUrl: string; userCode: string }>('account/login/start', { type: 'chatgptDeviceCode' })
    if (!/^https:\/\//.test(r.verificationUrl)) throw new Error('Codex named no safe address.')
    // Taken back in the meantime.
    if (flow !== mine) { mine.server.leave(0); return page() }
    Object.assign(mine, { loginId: r.loginId, url: r.verificationUrl, code: r.userCode })
    void mine.server.ended.then(() => end('Codex ended before the sign-in was done. Start it again.'))
    mine.timer = setTimeout(() => end('Nobody signed in within 20 minutes. Start it again.'), PATIENCE); mine.timer.unref()
  } catch (e: any) { end(`The sign-in did not start: ${e.message}`) }
  changed('account'); return page()
}
export async function cancel() {
  const f = flow; flow = undefined; failure = ''
  if (f) { clearTimeout(f.timer); if (f.server && f.loginId) await Promise.race([f.server.ask('account/login/cancel', { loginId: f.loginId }).catch(() => {}), new Promise(r => setTimeout(r, 3000))]); f.server?.leave(2000) }
  changed('account'); return page()
}
export async function signOut() {
  await cancel(); const s = await open()
  try { await s.ask('account/logout', undefined); known = { at: Date.now(), value: NOBODY }; setSetting('limits:codex', {}) } finally { s.leave(2000) }
  changed('account'); return page()
}
