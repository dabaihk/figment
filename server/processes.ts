// The Claude processes this service runs, and the jobs agents leave running in the background.
//
// systemd stops only the service itself (KillMode=process in ops/install.sh), so that an update does not end a job
// somebody waits for. Whoever leaves the jobs alone has to end the Claude processes: here, on the way out, or after a crash
// by the next start. Two of them at work on one task would be worse than none.
import { execFileSync, spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { setSetting, setting } from './db.ts'

/** A program to start for a session. */
export type Program = { command: string; args: string[]; cwd?: string; env: Record<string, string | undefined>; signal?: AbortSignal }

/** Parent and start time of a process; undefined when it is gone. Linux reads them for free, elsewhere `ps` is asked once per process. */
const parents = new Map<number, number>()
export function processOf(pid: number): { parent: number; start?: string } | undefined {
  if (process.platform === 'linux') {
    try { const stat = readFileSync(`/proc/${pid}/stat`, 'utf8'), f = stat.slice(stat.lastIndexOf(')') + 2).split(' '); return { parent: Number(f[1]), start: f[19] } } catch { return }
  }
  try { process.kill(pid, 0) } catch { parents.delete(pid); return }
  if (!parents.has(pid)) { try { parents.set(pid, Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { timeout: 2000 }).toString().trim())) } catch { return } }
  return { parent: parents.get(pid)! }
}

type Known = { pid: number; start?: string }
type Entry = Known & { thread: string; jobs: string[] }
type Left = { thread: string; jobs: string[]; pids: Known[] }
const running = new Map<number, Entry>()
const save = () => setSetting('processes', [...running.values()])
const there = (k: Known) => { const p = processOf(k.pid); return !!p && (!k.start || p.start === k.start) }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

export function launch(thread: string, o: Program, heard: (text: string) => void) {
  const p = spawn(o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  p.stderr.setEncoding('utf8').on('data', heard).on('error', () => {})
  if (p.pid) {
    const pid = p.pid; running.set(pid, { pid, start: processOf(pid)?.start, thread, jobs: [] }); save()
    p.once('exit', () => { running.delete(pid); save() })
  }
  return p
}
/** What a session has running in the background now, by name. */
export function hasJobs(thread: string, jobs: string[]) { for (const e of running.values()) if (e.thread === thread && e.jobs.join() !== jobs.join()) { e.jobs = jobs; save() } }

function childrenOf(pid: number): Known[] {
  try { return readdirSync('/proc').filter(n => /^\d+$/.test(n)).map(Number).flatMap(n => { const p = processOf(n); return p?.parent === pid ? [{ pid: n, start: p.start }] : [] }) } catch { return [] }
}
/** Asked politely, Claude stops the jobs it runs in the background before it leaves. So with jobs it is not asked. */
async function end(list: Entry[]) {
  const signal = (e: Entry, s: NodeJS.Signals) => { try { process.kill(e.pid, s) } catch { /* gone */ } }
  const left: Left[] = list.filter(e => e.jobs.length).map(e => ({ thread: e.thread, jobs: e.jobs, pids: childrenOf(e.pid) }))
  if (left.length) setSetting('left_running', [...setting<Left[]>('left_running', []).filter(l => l.pids.some(there)), ...left])
  for (const e of list) signal(e, e.jobs.length ? 'SIGKILL' : 'SIGTERM')
  for (const until = Date.now() + 5000; list.some(there) && Date.now() < until;) await wait(50)
  for (const e of list.filter(there)) signal(e, 'SIGKILL')
}
export const endAll = () => end([...running.values()])
/** After a crash the Claude processes of last time are still there. */
export async function clearUp() { await end(setting<Entry[]>('processes', []).filter(e => e.start && there(e))); save() }
/** Jobs of a session that outlived a restart and still run. */
export const stillRunning = (thread: string) => setting<Left[]>('left_running', []).filter(l => l.thread === thread).map(l => ({ jobs: l.jobs, pids: l.pids.filter(there).map(k => k.pid) })).filter(l => l.pids.length)
