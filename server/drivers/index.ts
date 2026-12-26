// Which program drives a session. It is settled when the session begins and never changes.
import { claude } from './claude.ts'
import { codex } from './codex.ts'
import type { Driver } from './driver.ts'

export type Backend = 'claude' | 'codex'
export const drivers: Record<Backend, Driver> = { claude, codex }
export const isBackend = (v: unknown): v is Backend => v === 'claude' || v === 'codex'
export const driverOf = (backend?: string): Driver => isBackend(backend) ? drivers[backend] : claude
