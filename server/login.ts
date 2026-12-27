// What Claude signs in with. A key in the environment wins over a login inside Claude Code and is billed per token, so it
// must never be used without anybody noticing: childEnv() takes it out everywhere, and only claudeKey() here puts it back.
import { execFile } from 'node:child_process'
import { childEnv, config } from './config.ts'
import { keyFor } from './keys.ts'
import type { Access } from './drivers/driver.ts'

const KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']
const given = () => Object.fromEntries(KEYS.flatMap(k => process.env[k] ? [[k, process.env[k]!]] : []))
/** There is a key in the environment of the service. */
export const envKey = () => !!Object.keys(given()).length
export type Login = {
  signedIn: boolean; method: string; email: string | null; plan: string | null; ends: string | null
  /** What sessions use. A key is billed per token. */
  using: 'login' | 'key' | 'none'; perToken: boolean; /** There is a key as well, and it is left alone. */ keyIgnored: boolean
}
let known: { at: number; value: Login } | undefined, asking: Promise<Login | undefined> | undefined
const FRESH = 60_000

/** Asks Claude Code with the key taken out, so the answer is about the login alone. Undefined when it gave no answer. */
function ask(): Promise<Login | undefined> {
  return asking ??= new Promise<Login | undefined>(done => execFile(config.claudePath, ['auth', 'status'], { env: childEnv(), timeout: 20_000 }, (_e, out) => {
    let v: any
    try { v = JSON.parse(out) } catch { return done(undefined) } // older CLI, or it did not start
    const key = !!Object.keys(given()).length
    // Claude's own settings can name a key too. That is no login, whatever else is there.
    const using = v.loggedIn && v.apiKeySource !== 'ANTHROPIC_API_KEY' ? 'login' : v.loggedIn || key ? 'key' : 'none'
    const value: Login = { signedIn: using !== 'none', method: using === 'key' ? 'api_key' : v.authMethod ?? 'none', email: v.email ?? null, plan: v.subscriptionType ?? null, ends: v.loginExpiresAt ?? null, using, perToken: using === 'key', keyIgnored: using === 'login' && key }
    known = { at: Date.now(), value }; done(value)
  })).finally(() => { asking = undefined })
}
export async function login(force = false): Promise<Login> {
  if (!force && known && Date.now() - known.at < FRESH) return known.value
  return await ask() ?? { signedIn: false, method: 'unknown', email: null, plan: null, ends: null, using: 'none', perToken: false, keyIgnored: false }
}
/** Sessions on the login use the key of the environment, because nobody is signed in. */
export const onEnvKey = () => known?.value.using === 'key' && envKey()
/** The one rule: with a login the key stays out, without one it is used. Unknown is neither, so then nothing starts.
 *  `paid`: the session is one that the captain has a key pay for. Only then the key entered under Settings is used. */
export async function claudeKey(paid = false): Promise<Access> {
  const env = given(), entered = keyFor('claude-api')
  if (paid) { if (!entered && !envKey()) throw new Error('There is no Anthropic key. Enter one under Settings.'); return { env: entered ? { ANTHROPIC_API_KEY: entered } : env, billed: true, paid } }
  // Somebody may have signed in since "no login" was the answer, so only a login is taken from memory.
  const l = known?.value.using === 'login' && Date.now() - known.at < FRESH ? known.value : await ask()
  if (!l && Object.keys(env).length) throw new Error('Could not find out whether Claude is signed in, and the API key would be billed per token. Try again in a moment.')
  return l?.using === 'login' ? { env: {}, billed: false, paid } : { env, billed: true, paid }
}
