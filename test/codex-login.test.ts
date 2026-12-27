// Codex with a ChatGPT login and its own provider, as on a real server. Only then does it read the settings of a session anew
// before each request. The other tests name a provider of their own (FIGMENT_CODEX_TEST_API) and never get there.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { boot, check, failures } from './harness.ts'
import { startOpenAI } from './mock-openai.ts'

try { execFileSync('codex', ['--version'], { stdio: 'ignore' }) } catch { console.log('SKIPPED: codex is not installed, so nothing about it was tested'); process.exit(0) }
const dir = mkdtempSync(join(homedir(), '.figment-codex-test-')), home = join(dir, 'data-codex'), PORT = 18970, OPENAI = 18975
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
const part = (v: any) => Buffer.from(JSON.stringify(v)).toString('base64url')
const jwt = `${part({ alg: 'none' })}.${part({ email: 'made-up@example.test', exp: 4e9, 'https://api.openai.com/auth': { chatgpt_plan_type: 'pro', chatgpt_account_id: 'made-up' } })}.x`
mkdirSync(home, { mode: 0o700 })
writeFileSync(join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: jwt, access_token: jwt, refresh_token: 'made-up', account_id: 'made-up' }, last_refresh: new Date().toISOString() }), { mode: 0o600 })
// Two names for one stand-in: Codex sends only what goes to the place of ChatGPT itself on to the workspace, and that has to be HTTPS.
writeFileSync(join(home, 'config.toml'), `chatgpt_base_url = "http://127.0.0.1:${OPENAI}/backend-api"\nopenai_base_url = "http://localhost:${OPENAI}/backend-api/codex"\n`)
const openai = await startOpenAI(OPENAI), f = await boot(PORT, dir, false, { FIGMENT_TEST_ROOT: join(dir, 'system') })
type Watch = Awaited<ReturnType<typeof f.watch>>
const results = (w: Watch) => w.list().filter(i => i.kind === 'result').length
const done = (w: Watch, n: number) => f.until(`turn ${n}`, async () => results(w) >= n && w.view.state === 'ready', 60_000).catch(e => { throw new Error(`${e.message}: ${w.view.state} ${JSON.stringify(w.list().slice(-3)).slice(0, 800)}`) })
const last = (w: Watch) => w.list().filter(i => i.kind === 'text').at(-1)?.text ?? '', errors = (w: Watch) => w.list().filter(i => i.tone === 'error').map(i => i.text)
const start = async (prompt: string, mode: string) => { const { id } = await f.api('POST', '/api/threads', { backend: 'codex', cwd: f.work, mode, prompt }), w = await f.watch(id); await done(w, 1); return { id, w } }
const say = async (id: string, w: Watch, text: string) => { const n = results(w); await f.api('POST', `/api/threads/${id}/send`, { text }); await done(w, n + 1) }

try {
  const { id, w } = await start('hello', 'dontAsk')
  check('it answers with a ChatGPT login', last(w) === 'You said: hello' && !errors(w).length, [last(w), errors(w)])
  check('and the login signed the request', openai.signed.length > 0 && openai.signed.every(s => s === `Bearer ${jwt}`), openai.signed.length)
  await say(id, w, 'run: echo one > one.txt'); check('it may write in its folder', existsSync(join(f.work, 'one.txt')) && !errors(w).length, errors(w))
  // Codex reads its settings again when this file has changed.
  writeFileSync(join(home, 'config.toml'), `\n[projects."/somewhere/else"]\ntrust_level = "trusted"\n`, { flag: 'a' })
  await say(id, w, 'after a change of the settings'); check('it goes on after its settings changed on the disk', last(w) === 'You said: after a change of the settings', [last(w), errors(w)])
  await f.api('POST', `/api/threads/${id}/configure`, { mode: 'plan' }); await say(id, w, 'run: echo two > two.txt')
  check('a change to plan mode holds, and the turn goes through', !existsSync(join(f.work, 'two.txt')) && /^Result:/.test(last(w)) && !errors(w).length, [last(w), errors(w)])
  w.close()
  const auto = await start(`outside: touch ${join(dir, 'reviewed')}`, 'auto'); check('auto works with it, the reviewer included', existsSync(join(dir, 'reviewed')) && !errors(auto.w).length, [last(auto.w), errors(auto.w)]); auto.w.close()
  check('the plugins and apps of the account stay off', openai.paths.length > 0 && !openai.paths.some(p => /\/mcp|plugin|connector|\/apps/.test(p)), openai.paths.filter(p => !p.endsWith('/responses')))
  const plan = await start('run: echo three > three.txt', 'plan'); check('a session that starts in plan mode may only read', !existsSync(join(f.work, 'three.txt')) && /^Result:/.test(last(plan.w)) && !errors(plan.w).length, [last(plan.w), errors(plan.w)]); plan.w.close()
} catch (e: any) { check(`it ran to its end (${e.message})`, false) } finally { await f.stop(); openai.close() }
process.exit(failures ? 1 : 0)
