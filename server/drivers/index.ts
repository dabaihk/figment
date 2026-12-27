// Which program drives a session, and what pays for it. The program is settled when the session begins and never changes.
// The way to pay may change between two turns, among those of the same program.
import { claude } from './claude.ts'
import { codex } from './codex.ts'
import type { Driver } from './driver.ts'

export type Program = 'claude' | 'codex'
/** A program plus a way to pay: its login, or an API key that is billed by token. */
export type Backend = Program | 'claude-api' | 'openai-api'
export const BACKENDS: Backend[] = ['claude', 'codex', 'claude-api', 'openai-api']
export const isBackend = (v: unknown): v is Backend => BACKENDS.includes(v as Backend)
export const programOf = (backend?: string | null): Program => backend === 'codex' || backend === 'openai-api' ? 'codex' : 'claude'
export const drivers: Record<Program, Driver> = { claude, codex }
export const driverOf = (backend?: string): Driver => drivers[programOf(backend)]
