// The ways to pay: an API key beside the login of each program, the month cap, and what takes over. The real codex and claude
// programs, stand-ins for both models, made-up logins and made-up keys.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { boot, check, failures } from './harness.ts'
import { mockLogin } from './mock-login.ts'
import { startOpenAI } from './mock-openai.ts'

try { execFileSync('codex', ['--version'], { stdio: 'ignore' }) } catch { console.log('SKIPPED: codex is not installed, so nothing about it was tested'); process.exit(0) }
const dir = mkdtempSync(join(homedir(), '.figment-codex-test-')), PORT = 18790, OPENAI = 18795
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
const OAI = 'sk-proj-madeUpForTests0123456789abcdefWXYZ', ANT = 'sk-ant-api03-madeUpForTests0123456789abcdefQRST', LOG = join(dir, 'service.log')
const home = join(dir, 'data-codex'), auth = join(home, 'auth.json'), part = (v: any) => Buffer.from(JSON.stringify(v)).toString('base64url')
mkdirSync(home, { mode: 0o700 })
const jwt = `${part({ alg: 'none' })}.${part({ email: 'made-up@example.test', exp: 4e9, 'https://api.openai.com/auth': { chatgpt_plan_type: 'pro', chatgpt_account_id: 'made-up' } })}.x`
writeFileSync(auth, JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: jwt, access_token: jwt, refresh_token: 'made-up', account_id: 'made-up' }, last_refresh: new Date().toISOString() }), { mode: 0o600 })
const login = readFileSync(auth)
// Codex asks ChatGPT for more with a login. Nobody is there, and waiting for that takes 20 seconds a turn.
writeFileSync(join(home, 'config.toml'), `chatgpt_base_url = "http://127.0.0.1:${OPENAI}/backend-api"\n`)
process.env.TEST_LOG = LOG
const openai = await startOpenAI(OPENAI), more = { FIGMENT_TEST_ROOT: join(dir, 'system'), FIGMENT_CODEX_TEST_API: `http://127.0.0.1:${OPENAI}/v1`, FIGMENT_MAX_LIVE: '9', FIGMENT_MAX_TEAM_RUNS: '6', CLAUDE_CODE_OAUTH_TOKEN: 'mock-login', ANTHROPIC_API_KEY: '' }
const f = await boot(PORT, dir, false, more), { until } = f

// ---- everything the service says, and what its processes are started with
let answers = '', argued = 0, envOpenAI = 0, envClaude = 0; const strays: string[] = []
const argsOf = (pid: string) => readFileSync(`/proc/${pid}/cmdline`, 'utf8'), parentOf = (pid: string) => /^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]
/** Claude itself, or something it started, which has its environment. */
const ofClaude = (pid: string): boolean => pid !== '0' && pid !== '1' && (/claude/.test(argsOf(pid).split('\0')[0]) || ofClaude(parentOf(pid)))
const api = async (method: string, path: string, body?: any) => { try { const v = await f.api(method, path, body); answers += JSON.stringify(v); return v } catch (e: any) { answers += e.message; throw e } }
const look = setInterval(() => {
  for (const pid of readdirSync('/proc').filter(n => /^\d+$/.test(n) && n !== String(process.pid))) try {
    const args = argsOf(pid), env = readFileSync(`/proc/${pid}/environ`, 'utf8')
    if (args.includes(OAI) || args.includes(ANT)) argued++; if (env.includes(OAI)) envOpenAI++; if (env.includes(ANT)) { if (ofClaude(pid)) envClaude++; else strays.push(args.replaceAll('\0', ' ').slice(0, 200)) }
  } catch { /* gone */ }
}, 150)
const no = (p: Promise<any>) => p.then(() => '', e => String(e.message))
const rows = (sql: string, ...a: any[]) => { const d = new DatabaseSync(join(dir, 'data/figment.db')); try { return d.prepare(sql).all(...a) as any[] } finally { d.close() } }
const put = (key: string, v: any) => { const d = new DatabaseSync(join(dir, 'data/figment.db')); try { d.exec('pragma busy_timeout=3000'); d.prepare('insert into settings(key,value) values(?,?) on conflict(key) do update set value=excluded.value').run(key, JSON.stringify(v)) } finally { d.close() } }
const way = async (id: string) => (await api('GET', '/api/backends')).find((b: any) => b.id === id), set = (id: string, p: any) => api('PUT', `/api/backends/${id}`, p)
const agent = (name: string, o: any = {}) => api('POST', '/api/agents', { name, cwd: f.work, mode: 'dontAsk', review: 'none', run_budget: 0, day_budget: 0, ...o })
const give = async (a: any, brief: string) => (await api('POST', '/api/tasks', { title: `For ${a.name}`, brief, agent_id: a.id })).id as number
const task = (id: number) => api('GET', `/api/tasks/${id}`), get = (id: number, status: string) => until(`T-${id} to be ${status}`, async () => { const t = await task(id); return t.status === status && t }, 40_000).catch(async e => { const t = await task(id); throw new Error(`${e.message}: ${t.status} ${JSON.stringify([t.runList, t.commentList]).slice(0, 1200)}`) })
const waits = (id: number) => until(`T-${id} to wait`, async () => { const t = await task(id); return t.status === 'ready' && t.runList[0]?.outcome === 'waiting' && t }).catch(async e => { const t = await task(id); throw new Error(`${e.message}: ${t.status} ${JSON.stringify([t.runList, t.commentList, await way('openai-api')]).slice(0, 1500)}`) })
const does = (...s: any[][]) => `does ${JSON.stringify(s)}`, later = (...s: any[][]) => `later ${JSON.stringify(s)}`, finish = (summary = 'Finished.') => ['crew', 'finish_task', { outcome: 'done', summary }]
const start = async (backend: string | undefined, prompt: string) => { const { id } = await api('POST', '/api/threads', { cwd: f.work, prompt, mode: 'default', backend }), w = await f.watch(id); return { id, w, over: () => until('the turn', async () => w.list().some(i => i.kind === 'result') && w.view.state === 'ready') } }
const uses = (id: string) => rows('select backend, kind, cost from usage where thread_id=? order by id', id)
const plan = (b: 'claude' | 'codex', until: number) => put(b === 'claude' ? 'limits' : 'limits:codex', until ? { w: { at: Date.now(), resetsAt: Math.floor(until / 1000), status: 'rejected', usedPercent: 100 } } : {})
const HOUR = 3_600_000

try {
  // ---- before anything is entered
  const fresh = await api('GET', '/api/backends')
  check('at first only the logins are on, and nothing takes over', fresh.map((b: any) => `${b.id} ${b.enabled} ${b.fallback}`).join() === 'claude true ,codex true ,claude-api false ,openai-api false ', fresh)
  check('a key is needed first', /Enter a key/.test(await no(set('openai-api', { enabled: true, cap: 5 }))))
  check('and has to fit', /key of Anthropic/.test(await no(api('PUT', '/api/backends/openai-api/key', { key: ANT }))) && /plan/.test(await no(api('PUT', '/api/backends/claude-api/key', { key: 'sk-ant-oat01-0123456789012345678901234' }))))
  await api('PUT', '/api/backends/openai-api/key', { key: OAI }); await api('PUT', '/api/backends/claude-api/key', { key: ANT })
  const entered = await way('openai-api'); check('the page shows the last four characters, and the key alone switches nothing on', entered.key === 'WXYZ' && !entered.enabled, entered)
  check('without a month cap it cannot be on', /month cap/.test(await no(set('openai-api', { enabled: true }))) && !(await way('openai-api')).enabled)
  check('nor can an agent or a session have it while it is off', /not switched on/.test(await no(agent('Early', { backend: 'openai-api' }))) && /switched off/.test(await no(start('claude-api', 'hello'))))
  await set('openai-api', { enabled: true, cap: 50 }); await set('claude-api', { enabled: true, cap: 50 })
  check('nor lose the cap while it is on', /month cap/.test(await no(set('openai-api', { cap: 0 }))))
  check('only the same program can take over', /same program/.test(await no(set('codex', { fallback: 'claude-api' }))) && /same program/.test(await no(set('claude', { fallback: 'claude' }))))

  // ---- a turn with each, side by side
  const [c1, c2, x1, x2] = await Promise.all([start('claude', 'hello'), start('claude-api', 'hello'), start('codex', 'hello, slowly please'), start('openai-api', 'hello, slowly please')])
  await Promise.all([c1, c2, x1, x2].map(s => s.over()))
  const kinds = [c1, c2, x1, x2].map(s => uses(s.id).map(u => `${u.backend} ${u.kind}`).join()); check('each turn says what paid for it', kinds.join() === 'claude estimate,claude-api billed,codex estimate,openai-api billed', kinds)
  check('and what is billed has a price', [c2, x2].every(s => uses(s.id)[0].cost > 0) && x2.w.view.used === 'openai-api' && x2.w.view.backend === 'codex' && c2.w.list().some(i => i.meta?.billed))
  check('the key signed the requests of its own session only', openai.signed.filter(s => s === `Bearer ${OAI}`).length === 1, openai.signed.map(s => s.slice(0, 12)))
  check('the login of Codex is byte for byte the same', readFileSync(auth).equals(login))
  const spent = await way('openai-api'); check('the month counts what is billed, and no estimate', Math.abs(spent.spent - uses(x2.id)[0].cost) < 1e-9 && (await way('codex')).spent === 0, spent)
  const model = await no(start('openai-api', 'x').then(() => api('POST', '/api/threads', { cwd: f.work, prompt: 'hello', backend: 'openai-api', model: 'made-up-model' }))); if (!model) { const t = await until('a refusal', async () => rows(`select id from threads where model='made-up-model'`)[0]), w = await f.watch(t.id); check('a model without a price is refused', await until('the words', async () => w.list().some(i => /no price|does not offer/i.test(i.text ?? '')))); w.close() } else check('a model without a price is refused', /no price|does not offer/.test(model), model)

  // ---- between two turns
  plan('codex', Date.now() + HOUR)
  await set('codex', { fallback: 'openai-api' }); await f.turn(x1.w, () => api('POST', `/api/threads/${x1.id}/send`, { text: 'count the turns', images: [] }))
  check('a session goes from the login to the key', uses(x1.id).map(u => u.backend).join() === 'codex,openai-api' && x1.w.view.used === 'openai-api' && x1.w.view.pays === 'codex', uses(x1.id))
  check('says so, and keeps its conversation', x1.w.list().some(i => /goes on with the OpenAI key, billed by token, up to \$50/.test(i.text ?? '')) && x1.w.list().some(i => i.text === 'I see 2 messages.'), x1.w.list().map(i => i.text))
  plan('codex', 0); await f.turn(x1.w, () => api('POST', `/api/threads/${x1.id}/send`, { text: 'hello again', images: [] }))
  check('and back when the plan goes on', uses(x1.id).map(u => u.backend).join() === 'codex,openai-api,codex', uses(x1.id)); check('still the same login', readFileSync(auth).equals(login))
  await set('codex', { fallback: '' })

  // ---- the crew when a plan runs out
  const cody = await agent('Cody', { backend: 'codex' }), clara = await agent('Clara')
  plan('claude', Date.now() + HOUR)
  const stay = await give(clara, 'Check the site.'), cut = await give(cody, `${does(['run', 'echo half > half.txt'], ['full', 3600])}\n${later(finish('Went on.'))}`), cutAt = await waits(cut)
  await new Promise(r => setTimeout(r, 1500)); check('with nothing allowed the work waits', (await task(stay)).status === 'ready' && !(await task(stay)).runList.length && (await task(cut)).runList.length === 1 && cutAt.runList[0].backend === 'codex', cutAt.runList)
  await set('codex', { fallback: 'openai-api' }); await set('claude', { fallback: 'claude-api' })
  const [wentX, wentC] = await Promise.all([get(cut, 'done'), get(stay, 'done')])
  check('once allowed it goes on, and the run says with what', wentX.runList[0].backend === 'openai-api' && wentX.runList[0].thread_id === cutAt.runList[0].thread_id && wentC.runList[0].backend === 'claude-api', [wentX.runList, wentC.runList])
  check('billed and estimate stay apart', wentX.runList[0].billed > 0 && wentX.runList[1].billed === 0 && wentX.billed > 0 && wentX.billed < wentX.cost, [wentX.billed, wentX.cost])
  const told = (await api('GET', '/api/state')).plans; check('the bridge says what goes on in its place', told.length === 2 && told.every((p: any) => /key/.test(p.next)), told)
  plan('codex', 0); plan('claude', 0); openai.plan.resetsAt = 0; await set('codex', { fallback: '' }); await set('claude', { fallback: '' })

  // ---- the cap
  const spender = await agent('Spender', { backend: 'openai-api' }), sofar = async (b: string) => (await way(b)).spent
  await set('openai-api', { cap: await sofar('openai-api') + 0.004 }); const n = openai.requests.length
  const many = await give(spender, `${does(...Array.from({ length: 14 }, () => ['run', 'true']), finish('Never.'))}\n${later(finish('After the cap.'))}`), capped = await waits(many)
  check('a turn of Codex is stopped at the cap', openai.requests.length - n < 12 && capped.commentList.some((c: any) => /month cap/.test(c.body)) && capped.runList[0].cost > 0, [openai.requests.length - n, capped.commentList, capped.runList])
  const at = new Date(); check('and waits for the next month', capped.not_before === new Date(at.getFullYear(), at.getMonth() + 1, 1).getTime(), capped.not_before)
  check('nothing new starts, not even for the captain', /month cap/.test(await no(start('openai-api', 'hello'))))
  const says = (await api('GET', '/api/state')).plans; check('the bridge says it once', says.length === 1 && says[0].kind === 'cap' && says[0].backend === 'openai-api' && says[0].tasks === 1, says)
  await set('openai-api', { cap: 50 }); check('a higher cap lets it go on', (await get(many, 'done')).runList[0].summary === 'After the cap.')
  await set('claude-api', { cap: await sofar('claude-api') + 0.001 }); const seen = f.mock.seen.length, small = await start('claude-api', 'write a file'), stopped = await until('Claude to stop', async () => small.w.list().find(i => i.tone === 'error' && /month cap/.test(i.text ?? '')))
  check('a turn of Claude is stopped at the cap as well', !!stopped && f.mock.seen.length > seen && /month cap/.test(await no(api('POST', `/api/threads/${small.id}/send`, { text: 'hello', images: [] }))), stopped)
  await set('claude-api', { cap: 50 })

  // ---- the provider says no
  const quota = await give(spender, 'spend it all'), q = await waits(quota); check('a spending limit of the provider is a stop without a failure', q.commentList.some((c: any) => /spending limit/.test(c.body)), q.commentList)
  await api('DELETE', `/api/tasks/${quota}`)
  await api('POST', '/api/plans/openai-api/try'); const bad = await give(spender, `refuse the key`), b = await waits(bad)
  check('a key that is refused is marked, and the work waits', (await way('openai-api')).stop?.kind === 'broken' && b.commentList.some((c: any) => /did not accept/.test(c.body)), b.commentList)
  await api('DELETE', `/api/tasks/${bad}`)
  await until('the sessions to rest', async () => { try { await api('PUT', '/api/backends/openai-api/key', { key: OAI }); return true } catch { return false } }); check('another key mends it', !(await way('openai-api')).stop)

  const no2 = await start('claude-api', 'refuse the key'); await until('the key of Anthropic to be marked', async () => (await way('claude-api')).stop?.kind === 'broken').catch(e => { throw new Error(`${e.message}: ${JSON.stringify([no2.w.view.retry, no2.w.list()]).slice(0, 900)}`) }); check('the same for Claude', true); no2.w.close()
  await until('it to rest', async () => { try { await api('PUT', '/api/backends/claude-api/key', { key: ANT }); return true } catch { return false } })

  // ---- where the keys are
  const found: string[] = [], walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) { const t = readFileSync(p); if (t.includes(OAI) || t.includes(ANT)) found.push(p) } } }
  walk(dir); check('the keys are in their file and in no other: not in the Codex home, the database, a record or the log', found.join() === join(dir, 'data/keys.json') && existsSync(LOG), found)
  check('which only the service can read', (statSync(join(dir, 'data/keys.json')).mode & 0o777) === 0o600)
  for (const p of ['/api/state', '/api/backends', '/api/events?limit=500', '/api/usage', '/api/codex', '/api/threads']) await api('GET', p)
  const shown = [c1, c2, x1, x2, small].map(s => JSON.stringify([s.w.list(), s.w.view])).join(); check('no answer of the service holds one', ![answers, shown].some(t => t.includes(OAI) || t.includes(ANT)))
  check('no process was started with one, and the OpenAI key was in no environment', !argued && !envOpenAI, [argued, envOpenAI]); check('nor the one of Anthropic, but for Claude and what Claude starts', !strays.length, strays); check('Claude got its own where it was chosen', envClaude > 0)
  check('the login is still the same', readFileSync(auth).equals(login))

  // ---- signed in another way than it should be
  const own = join(f.work, 'other-key'); mkdirSync(join(own, '.claude'), { recursive: true }); writeFileSync(join(own, '.claude/settings.json'), JSON.stringify({ env: { ANTHROPIC_API_KEY: '' } })); await api('PUT', '/api/settings', { trust: own })
  const asks = f.mock.seen.length, { id } = await api('POST', '/api/threads', { cwd: own, prompt: 'hello', mode: 'default', backend: 'claude-api' }), w = await f.watch(id), why = await until('Claude to be stopped', async () => w.list().find(i => i.tone === 'error')?.text)
  check('Claude on another account than chosen is ended before a turn', /signed in another way/.test(why) && f.mock.seen.length === asks, [why, f.mock.seen.length - asks]); w.close()
  await api('DELETE', '/api/backends/claude-api/key'); const gone = await way('claude-api'); check('a deleted key takes its backend with it', !gone.key && !gone.enabled && !readFileSync(join(dir, 'data/keys.json'), 'utf8').includes(ANT))
  for (const s of [c1, c2, x1, x2, small]) s.w.close()
} catch (e: any) { check('it ran to the end', false, e.stack) }
await f.stop()
try {
  const fake = mockLogin(dir, home); fake.set('login', 'in'); const g = await boot(PORT, dir, false, { ...more, FIGMENT_CODEX: fake.program }), n = openai.requests.length
  check('keys and settings outlive a restart', (await g.api('GET', '/api/backends')).find((b: any) => b.id === 'openai-api').key === 'WXYZ')
  const { id } = await g.api('POST', '/api/threads', { cwd: g.work, prompt: 'hello', mode: 'default', backend: 'openai-api' }), w = await g.watch(id), why = await g.until('Codex to be stopped', async () => w.list().find(i => i.tone === 'error')?.text)
  check('Codex on another account than chosen is ended before a turn', /signed in another way \(chatgpt\)/.test(why) && openai.requests.length === n, why); w.close()
  await g.stop()
} catch (e: any) { check('it ran to the end', false, e.stack) }
clearInterval(look); openai.close()
process.exit(failures ? 1 : 0)
