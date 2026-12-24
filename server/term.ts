import pty from '@lydell/node-pty'
import { randomBytes } from 'node:crypto'
import { childEnv } from './config.ts'
import { changed } from './bus.ts'
import { Problem } from './threads.ts'

type Term = { id: string; title: string; cwd: string; p: pty.IPty; back: string; listeners: Set<(d: string) => void>; at: number }
const terms = new Map<string, Term>()
const KEEP = 200_000
export function open(cwd: string, title = 'Terminal', command?: string) {
  if (terms.size >= 8) throw new Problem('Eight terminals are open already. Close one first.')
  const p = pty.spawn(process.env.SHELL || '/bin/bash', ['-l'], { name: 'xterm-256color', cols: 100, rows: 30, cwd, env: childEnv({ TERM: 'xterm-256color' }) })
  const t: Term = { id: randomBytes(5).toString('hex'), title, cwd, p, back: '', listeners: new Set(), at: Date.now() }
  terms.set(t.id, t)
  p.onData(d => { t.back = (t.back + d).slice(-KEEP); for (const l of t.listeners) l(d) })
  p.onExit(() => { terms.delete(t.id); for (const l of t.listeners) l('\r\n[closed]\r\n'); changed('terms') })
  // Typed at the prompt but not run: the person presses Enter.
  if (command) setTimeout(() => p.write(command), 700)
  changed('terms')
  return info(t)
}
const info = (t: Term) => ({ id: t.id, title: t.title, cwd: t.cwd, at: t.at })
export const list = () => [...terms.values()].map(info)
export const get = (id: string) => terms.get(id)
export const close = (id: string) => { terms.get(id)?.p.kill() }
export const closeAll = () => { for (const t of terms.values()) t.p.kill() }
