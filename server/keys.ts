// The API keys the captain entered. They are in a file of their own in the data folder, which is closed to the file tools of
// every session, and nowhere else: not in the database, and never in a log or an answer. A session that may run any command
// as root can still get at it, so the dependable guard is a spending limit set at the provider.
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from './config.ts'

export type Paid = 'claude-api' | 'openai-api'
const FILE = join(config.dataDir, 'keys.json')
const read = (): Partial<Record<Paid, string>> => { if (!existsSync(FILE)) return {}; try { return JSON.parse(readFileSync(FILE, 'utf8')) } catch { throw new Error('The file with the API keys cannot be read. Enter the key again under Settings.') } }
let keys: Partial<Record<Paid, string>> = {}
try { keys = read(); if (existsSync(FILE)) chmodSync(FILE, 0o600) } catch (e: any) { console.error('keys:', e.message) }
function write(next: typeof keys) {
  // Written beside it first, so that a full disk does not cost the keys that are there.
  writeFileSync(`${FILE}.new`, JSON.stringify(next), { mode: 0o600 }); chmodSync(`${FILE}.new`, 0o600); renameSync(`${FILE}.new`, FILE); keys = next
}
export const keyFor = (b: Paid) => keys[b]
export const lastFour = (b: Paid) => keys[b]?.slice(-4) ?? null
/** Why it cannot be a key for this backend. The answer never repeats it. */
export function wrongKey(b: Paid, key: string) {
  if (!/^[\x21-\x7e]{20,400}$/.test(key)) return 'That does not look like an API key.'
  if (/^sk-ant-(oat|ort)/.test(key)) return 'That is the token of a Claude plan, not an API key.'
  if (b === 'openai-api' && key.startsWith('sk-ant-')) return 'That is a key of Anthropic.'
  if (b === 'claude-api' && !key.startsWith('sk-ant-')) return 'A key of Anthropic begins with sk-ant-.'
  return ''
}
export const saveKey = (b: Paid, key: string) => write({ ...keys, [b]: key })
export const dropKey = (b: Paid) => { const { [b]: _, ...rest } = keys; write(rest) }
/** Takes the keys out of what a program said. */
export const scrub = (text: string) => { for (const k of Object.values(keys)) if (k && text?.includes(k)) text = text.replaceAll(k, `[key …${k.slice(-4)}]`); return text }
