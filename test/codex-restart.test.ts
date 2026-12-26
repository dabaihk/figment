// What a restart and a crash leave of Codex: no process, and sessions that can go on.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { boot, check, failures } from './harness.ts'
import { startOpenAI } from './mock-openai.ts'

try { execFileSync('codex', ['--version'], { stdio: 'ignore' }) } catch { console.log('SKIPPED: codex is not installed, so nothing about it was tested'); process.exit(0) }
const dir = mkdtempSync(join(homedir(), '.figment-codex-test-')), home = join(dir, 'data-codex'), PORT = 18760, OPENAI = 18765
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
const openai = await startOpenAI(OPENAI), more = { FIGMENT_TEST_ROOT: join(dir, 'system'), FIGMENT_CODEX_TEST_API: `http://127.0.0.1:${OPENAI}/v1` }
let f = await boot(PORT, dir, false, more)
type Watch = Awaited<ReturnType<typeof f.watch>>
const start = async (prompt: string, o: any = {}) => { const { id } = await f.api('POST', '/api/threads', { backend: 'codex', cwd: f.work, mode: 'dontAsk', prompt, ...o }); return { id, w: await f.watch(id) } }
const last = (w: Watch) => w.list().filter(i => i.kind === 'text').at(-1)?.text ?? ''

const programs = () => readdirSync('/proc').filter(n => /^\d+$/.test(n)).flatMap(n => { try { return readFileSync(`/proc/${n}/environ`, 'utf8').includes(`CODEX_HOME=${home}`) ? [`${n} ${readFileSync(`/proc/${n}/cmdline`, 'utf8').replaceAll('\0', ' ')}`] : [] } catch { return [] } })
for (const how of ['stop', 'crash'] as const) {
  const what = how === 'stop' ? 'a restart' : 'a crash', busy = await start('run: echo begun > begun; sleep 97'), asks = await start('run: echo x > asked', { mode: 'default' })
  await f.until('both at work', async () => existsSync(join(f.work, 'begun')) && asks.w.view?.asks.length); check(`${what}: Codex is at work`, programs().some(p => p.includes('app-server')))
  busy.w.close(); asks.w.close(); await f[how](); rmSync(join(f.work, 'begun'), { force: true })
  if (how === 'stop') check(`${what} leaves no Codex process`, !programs().some(p => /codex/.test(p)), programs())
  const old = programs(); f = await boot(PORT, dir, false, more)
  await f.until('the processes to go', async () => !programs().length, 10_000).catch(() => {}); check(`${what}: none is left after the start, nor its command`, !programs().length, { old, now: programs() })
  for (const [name, t] of [['a turn that was cut off', busy], ['an open card', asks]] as const) {
    const w = await f.watch(t.id); await f.until('the session', async () => w.view); check(`${what}: the card of ${name} is gone`, !w.view.asks.length)
    await f.turn(w, () => f.api('POST', `/api/threads/${t.id}/send`, { text: 'hello after that' })); check(`${what}: ${name} can go on`, last(w) === 'You said: hello after that', last(w)); await f.api('POST', `/api/threads/${t.id}/close`); w.close()
  }
}
await f.stop(); openai.close(); process.exit(failures ? 1 : 0)
