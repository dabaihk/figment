// A session that another program holds: followed live, not written to, forked, then moved here.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { boot, check, failures } from './harness.ts'
const s = await boot(18845), { api, until, watch, turn, work } = s, id = randomUUID()
process.env.LONEVOYAGER_DATA = `${s.dir}/client`
const { config } = await import('../server/config.ts'), claude = config.claudePath
// Started through a shell, so it is not a child of lonevoyager.
const p = spawn(claude, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--session-id', id], { cwd: work, env: { ...s.env, PATH: process.env.PATH! } })
let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d)
const say = (text: string) => p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n'), row = async () => (await api('GET', '/api/threads')).find((t: any) => t.id === id)
try {
  say('Hello from the other program')
  const r: any = await until('the session to be listed as open elsewhere', async () => { const t = await row(); return t?.external && t })
  check('a session open elsewhere is listed as such', r.title.includes('Hello from the other') && r.mine === false, r)
  const w = await watch(id); await until('history', async () => w.list().some(i => i.kind === 'text'))
  say('A second message there')
  await until('the second message', async () => w.list().some(i => i.kind === 'user' && i.text === 'A second message there') && w.list().filter(i => i.kind === 'text').length === 2)
  check('its new messages appear here as they are written', true)
  const refused = await api('POST', `/api/threads/${id}/send`, { text: 'x' }).then(() => '', (e: any) => e.message)
  check('writing to it from here is refused', refused.includes('Close it there'), refused)
  await until('idle', async () => (await row()).external?.status === 'idle')
  await api('POST', `/api/threads/${id}/takeover`)
  check('taking over ends the other process', await until('exit', async () => p.exitCode !== null || p.signalCode !== null))
  await turn(w, () => api('POST', `/api/threads/${id}/send`, { text: 'Hello, now from here' }))
  check('the same session goes on here', w.list().filter(i => i.kind === 'user').map(i => i.text).join('|') === 'Hello from the other program|A second message there|Hello, now from here' && w.view.live, w.list().map(i => [i.kind, i.text?.slice(0, 40)]))
} catch (e: any) { console.log(out.slice(-800)); check(`the test ran to its end (${e.message})`, false) } finally { p.kill(); await s.stop() }
process.exit(failures ? 1 : 0)
