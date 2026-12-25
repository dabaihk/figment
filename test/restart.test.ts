// An update restarts the service and nothing else, as systemd does with KillMode=process: jobs in the background go on,
// the Claude processes end, and a task that was cut off goes on in its own session.
import { join } from 'node:path'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { boot, check, failures } from './harness.ts'
const home = mkdtempSync('/tmp/figment-restart-'), PORT = 18920
let s = await boot(PORT, home)
const { work } = s, api = (m: string, p: string, b?: any) => s.api(m, p, b), until = <T,>(w: string, f: () => Promise<T | undefined | false>, ms?: number) => s.until(w, f, ms)
const nap = (ms: number) => new Promise(r => setTimeout(r, ms)), size = (f: string) => { try { return statSync(join(work, f)).size } catch { return 0 } }
/** Programs that work in the test's own folder, apart from the service. */
const programs = () => readdirSync('/proc').filter(n => /^\d+$/.test(n)).flatMap(n => { try { const env = readFileSync(`/proc/${n}/environ`, 'utf8'); return env.includes(`CLAUDE_CONFIG_DIR=${home}/claude`) ? [{ pid: Number(n), cmd: readFileSync(`/proc/${n}/cmdline`, 'utf8').replaceAll('\0', ' ') }] : [] } catch { return [] } })
const claudes = () => programs().filter(p => /--input-format/.test(p.cmd)), grows = async (f: string) => { const n = size(f); await nap(900); return size(f) > n }
const get = (t: any) => api('GET', `/api/tasks/${t.id}`), ended = (t: any, st = 'done') => until(`${t.title} to be ${st}`, async () => (await get(t)).status === st, 40_000)
try {
  const mei = await api('POST', '/api/agents', { name: 'Mei', role: 'Scientist', cwd: work, review: 'none', allow: ['Bash'] })
  const mk = (title: string, brief: string) => api('POST', '/api/tasks', { title, brief, agent_id: mei.id })
  const jobs = await mk('Mining', 'It leaves jobs behind.'), talk = await mk('Log', 'It hands in and talks on.'), mine = await api('POST', '/api/threads', { prompt: 'Be extremely slow', cwd: work })
  await until('both jobs', async () => size('detached.log') > 4 && size('background.log') > 4); await until('the hand-in', async () => JSON.stringify(s.mock.seen).includes('Handed in. End your turn now.')); await nap(700)
  const before = await get(jobs); check('three sessions are at work', claudes().length === 3, claudes().length)
  // an update
  const at = Date.now(); await s.stop(); check('the service leaves within seconds', Date.now() - at < 8000, Date.now() - at)
  check('and takes its Claude processes along', claudes().length === 0, claudes())
  check('a detached job goes on', await grows('detached.log')); check('a job from the background option goes on', await grows('background.log'))
  s = await boot(PORT, home); await ended(jobs); await ended(talk)
  const after = await get(jobs), log = await get(talk), said = after.commentList.map((c: any) => c.body).join('\n')
  check('the task goes on in the same session', after.runList.length === 2 && after.runList[0].thread_id === before.runList[0].thread_id && after.runList[0].summary === 'Went on, knowing what it did.', after.runList)
  check('the task says which job still runs', /Still running in the background: “Ticks every moment”/.test(said), said)
  check('and so its session is told', /are still running, whatever a notification says about them: \\*"Ticks every moment\\*" \(process \d+/.test(JSON.stringify(s.mock.seen)), s.mock.seen.length)
  check('a task that was handed in is not done twice', log.runList.length === 1 && log.runList[0].summary === 'Handed in before the restart.', log.runList)
  check('my own session can go on', !!(await until('my session', async () => { await api('POST', `/api/threads/${mine.id}/send`, { text: 'Hello again' }); return true })))
  check('both jobs still run after the start', await grows('detached.log') && await grows('background.log'))
  // a crash
  const two = await mk('Second', 'It leaves jobs behind.'); await until('the second task', async () => (await get(two)).status === 'running' && claudes().length > 0 && JSON.stringify(s.mock.seen.at(-1)).includes('Ticks every moment'))
  const old = claudes().map(p => p.pid); await s.crash(); s = await boot(PORT, home)
  check('after a crash no Claude process of before works on', old.length > 0 && !claudes().some(p => old.includes(p.pid)), { old, now: claudes() }); await ended(two)
  check('and its task goes on too', (await get(two)).runList.length === 2); check('the jobs do not notice', await grows('detached.log') && await grows('background.log'))
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally {
  await s.stop(); for (const p of programs()) try { process.kill(p.pid, 'SIGKILL') } catch { /* gone */ }
  await nap(200); if (existsSync(home)) rmSync(home, { recursive: true, force: true })
}
process.exit(failures ? 1 : 0)
