// The crew with Codex, alone and beside Claude: tasks, reviews, workflows, a change of program, budgets, and a plan that runs
// out. The real codex and claude programs, with stand-ins for both models. Nothing here has a login.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { boot, check, failures } from './harness.ts'
import { startOpenAI } from './mock-openai.ts'

try { execFileSync('codex', ['--version'], { stdio: 'ignore' }) } catch { console.log('SKIPPED: codex is not installed, so nothing about it was tested'); process.exit(0) }
const dir = mkdtempSync(join(homedir(), '.figment-codex-test-')), PORT = 18780, OPENAI = 18785
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
mkdirSync(join(dir, 'data-codex'))
const openai = await startOpenAI(OPENAI), f = await boot(PORT, dir, false, { FIGMENT_TEST_ROOT: join(dir, 'system'), FIGMENT_CODEX_TEST_API: `http://127.0.0.1:${OPENAI}/v1`, FIGMENT_MAX_LIVE: '9', FIGMENT_MAX_TEAM_RUNS: '6' }), { api, until } = f
const no = (p: Promise<any>) => p.then(() => '', e => String(e.message))
const agent = (name: string, more: any = {}) => api('POST', '/api/agents', { name, cwd: f.work, mode: 'dontAsk', review: 'none', run_budget: 0, day_budget: 0, ...more })
const codexer = (name: string, more: any = {}) => agent(name, { backend: 'codex', ...more })
const give = async (a: any, brief: string, more: any = {}) => (await api('POST', '/api/tasks', { title: `For ${a.name}`, brief, agent_id: a.id, ...more })).id as number
const task = (id: number) => api('GET', `/api/tasks/${id}`), get = (id: number, status: string, ms = 40_000) => until(`T-${id} to be ${status}`, async () => { const t = await task(id); return t.status === status && t }, ms).catch(async e => { const t = await task(id).catch(() => null); throw new Error(`${e.message}. It is ${t?.status}: ${JSON.stringify([t?.runList, t?.commentList]).slice(0, 1500)}`) })
const does = (...steps: any[][]) => `does ${JSON.stringify(steps)}`, later = (...steps: any[][]) => `later ${JSON.stringify(steps)}`, finish = (summary = 'Finished with Codex.') => ['crew', 'finish_task', { outcome: 'done', summary }]
const db = () => new DatabaseSync(join(dir, 'data/figment.db')), rows = (sql: string, ...a: any[]) => { const d = db(); try { return d.prepare(sql).all(...a) as any[] } finally { d.close() } }
const backendOf = (thread: string) => rows('select backend from threads where id=?', thread)[0]?.backend
const asked = (words: string) => openai.requests.some(r => JSON.stringify(r.input).includes(words))

async function choice() {
  const old = await agent('Plain', { model: 'claude-sonnet-5-6', effort: 'max' }); check('an agent is on Claude unless something else is said', old.backend === '')
  const now = await api('PUT', `/api/agents/${old.id}`, { backend: 'codex' }); check('another program clears the model and effort of the first', now.backend === 'codex' && !now.model && !now.effort, now)
  const ruled = await no(codexer('Ruled', { allow: ['Bash(git log:*)', 'WebFetch'] })); check('rules cannot go with Codex, and are named', /Bash\(git log:\*\), WebFetch/.test(ruled), ruled)
  check('nor be added later', /WebSearch/.test(await no(api('PUT', `/api/agents/${now.id}`, { allow: ['WebSearch'] }))))
  const free = await agent('Free', { allow: ['WebFetch'] }); await api('POST', '/api/setup', { agents: [{ name: 'Set', backend: 'codex', mode: 'plan' }] }); const read = (await api('GET', '/api/setup')).agents; check('a setup can choose it, and says it', read.find((a: any) => a.name === 'Set').backend === 'codex' && read.find((a: any) => a.name === 'Free').backend === '', read)
  check('but not for an agent with rules', /WebFetch/.test(await no(api('POST', '/api/setup/check', { agents: [{ name: free.name, backend: 'codex' }] }))))
  const g = db(); g.prepare(`insert into grants(project, plugin, skill, agent_id) values('main', 'x', 'house-style', ?)`).run(free.id); g.close(); check('nor for one with skills', /house-style/.test(await no(api('PUT', `/api/agents/${free.id}`, { backend: 'codex', allow: [] }))))
  const d = db(); d.prepare('update agents set allow=? where id=?').run('["Bash(ls)"]', now.id); d.close()
  const t = await get(await give(now, does(finish())), 'blocked'); check('and it does not start with them', t.commentList.some((c: any) => /Bash\(ls\)/.test(c.body)), t.commentList)
}
async function work() {
  const lead = await agent('Claudia'), cody = await codexer('Cody', { worktree: true, review: 'lead', reports_to: lead.id })
  const id = await give(cody, does(['run', 'echo made > made.txt && git add made.txt && git -c user.name=t -c user.email=t@t commit -m "Made by Codex"'], ['crew', 'side_chat', { request: 'Look up the port', keep: 'result' }], finish())), t = await get(id, 'done')
  check('a Codex agent takes a task, commits in its worktree and hands in', execFileSync('git', ['-C', t.worktree, 'log', '-1', '--format=%s']).toString().trim() === 'Made by Codex' && t.runList[0].summary === 'Finished with Codex.' && backendOf(t.thread_id) === 'codex' && t.runList[0].backend === 'codex', t.runList)
  check('a Claude agent reviews it', t.runList[0].verdict === 'accepted' && t.runList[0].reviewed_by === 'Claudia', t.runList[0])
  check('a side chat splits off and comes back', rows(`select backend from threads where branch='side' and parent_id=?`, t.thread_id)[0]?.backend === 'codex' && !asked('"success":false'))
  check('it is told about its sandbox', JSON.stringify(openai.requests).includes('You work in a sandbox. ') && JSON.stringify(openai.requests).includes('systemctl'))
  const boss = await codexer('Coda'), claude = await agent('Clara', { review: 'lead', reports_to: boss.id }), back = await get(await give(claude, 'Check the site.'), 'done')
  check('and a Codex agent reviews Claude', back.runList[0].reviewed_by === 'Coda' && back.runList[0].score === 80 && back.runList[0].backend === 'claude', back.runList[0])
  const use = rows('select * from usage where run_id in (?, ?)', t.runList[0].id, back.runList[0].id), own = use.filter(u => u.backend === 'codex'), x = own.find(u => u.thread_id === t.thread_id), c = use.find(u => u.backend === 'claude')
  check('every turn has a row of what it used', x?.kind === 'estimate' && x.tokens_in >= 3000 && x.cached === x.tokens_in * 0.4 && x.tokens_out === x.tokens_in / 20 && x.cost > 0 && c?.kind === 'billed' && c.cost > 0, use)
  check('and the run its cost with that of its side chat, marked as an estimate', own.length === 2 && Math.abs(t.runList[0].cost - own[0].cost - own[1].cost) < 1e-9 && t.runList[0].estimate === 1 && back.runList[0].estimate === 0, [t.runList[0].cost, use, back.runList])
}
async function beside() {
  const a = await codexer('Twin', { run_budget: 500, day_budget: 500 }), ids = await Promise.all([1, 2, 3].map(() => give(a, does(['run', 'sleep 4'], finish())))), ts = await Promise.all(ids.map(i => get(i, 'done'))), runs = ts.flatMap(t => t.runList)
  check('one Codex agent works on three tasks at once', new Set(runs.map(r => r.thread_id)).size === 3 && Math.max(...runs.map(r => r.started_at)) < Math.min(...runs.map(r => r.ended_at)), runs.map(r => [r.started_at, r.ended_at]))
}
async function mixed() {
  const a = await codexer('Mixa'), b = await agent('Mixb'), w = await api('POST', '/api/workflows', { name: 'Mixed', graph: { nodes: [{ id: 's', type: 'start', name: 'Start', x: 0, y: 0, data: {} }, { id: 'a', type: 'agent', name: 'One', x: 1, y: 0, data: { agent: a.id, brief: does(finish('From the first step.')), review: 'none' } }, { id: 'b', type: 'decide', name: 'Two', x: 2, y: 0, data: { agent: b.id, brief: 'Look at it.', choices: 'Good\nNeeds work' } }],
    edges: [{ from: 's', port: 'out', to: 'a' }, { from: 'a', port: 'done', to: 'b' }] } })
  const run = await api('POST', `/api/workflows/${w.id}/start`, {}), done = await until('the workflow', async () => { const x = rows('select * from flows where id=?', run.id)[0]; return x?.status !== 'running' && x })
  const steps = rows('select node, output, port from steps where flow_id=?', run.id); check('a workflow with a step of each', done.status === 'done' && steps.find(s => s.node === 'a')?.output.includes('From the first step.') && steps.find(s => s.node === 'b')?.port === 'Needs work', [done.status, done.error, steps])
  const loop = await get(await give(a, does(['crew', 'finish_task', { outcome: 'again', summary: 'Once more.' }]), { loop_max: 2 }), 'done'); check('rounds', loop.runList.length === 2 && loop.iteration === 2, loop.runList)
}
async function change() {
  const a = await agent('Switch', { context: 'continuous' }), one = await get(await give(a, 'Check the site.'), 'done')
  await api('PUT', `/api/agents/${a.id}`, { backend: 'codex' }); const two = await get(await give(a, does(finish('The second one.'))), 'done')
  check('a change to Codex starts a new session, with what was done before', two.thread_id !== one.thread_id && backendOf(two.thread_id) === 'codex' && asked('Checked every page and filed a report'), two.runList)
  const more = await get(await give(a, does(finish('The third one.'))), 'done'); check('after that it stays in it', more.thread_id === two.thread_id)
  await api('PUT', `/api/agents/${a.id}`, { backend: '' }); const back = await get(await give(a, 'Check the site.'), 'done'), w = await f.watch(back.thread_id); await until('the session', async () => w.view)
  check('and the same on the way back', back.thread_id !== more.thread_id && backendOf(back.thread_id) === 'claude' && /A new session[\s\S]*The third one\./.test(w.list().find(i => i.kind === 'user')?.text ?? ''), w.list()[0]); w.close()
}
async function rights() {
  const a = await codexer('Asker', { mode: 'default', timeout_min: 0.15 }), id = await give(a, does(['run', 'touch asked.txt'], finish()))
  const q = await until('a card', async () => (await api('GET', '/api/attention')).items.find((i: any) => i.task === id && i.kind === 'permission')); check('what it asks is on the bridge under its name', q.agent_name === 'Asker' && /touch asked/.test(q.line + JSON.stringify(q.ask.input)), q)
  await new Promise(r => setTimeout(r, 10_000)); check('waiting for the captain does not use up its time', (await task(id)).status === 'running')
  await api('POST', '/api/attention/settle', { key: q.key, act: 'allow' }); await get(id, 'done')
}
async function money() {
  const a = await codexer('Spender', { run_budget: 0.01 }), t = await get(await give(a, does(['run', 'true'], ['run', 'true'], ['run', 'sleep 9'], finish())), 'blocked')
  check('the budget of a run stops a Codex turn', t.runList[0].status === 'failed' && /maximum budget/.test(t.runList[0].error) && t.runList[0].cost >= 0.01, t.runList[0])
  await api('PUT', `/api/agents/${a.id}`, { run_budget: 0, day_budget: 0.001 }); const next = await give(a, does(finish())); await new Promise(r => setTimeout(r, 1500)); check('the budget of a day counts it', (await task(next)).status === 'ready')
  const s = await api('GET', '/api/state'); check('so does the day', s.automatic >= t.runList[0].cost && s.spend.estimatedToday >= t.runList[0].cost && s.prices.source.includes('openai.com') && /^\d{4}-\d\d-\d\d$/.test(s.prices.date), s.spend)
  await api('PUT', `/api/tasks/${next}`, { status: 'canceled' })
}
/** The rules for both programs, from what they tell. Claude cannot be tried with a plan here: the stand-in is used with a key. */
async function rules() {
  Object.assign(process.env, { FIGMENT_DATA: join(dir, 'rules') }); const { setSetting } = await import('../server/db.ts'), { outUntil, ranOut, tryAgain } = await import('../server/plans.ts'), { dollars, PRICES } = await import('../server/prices.ts'), { outranks, lesser } = await import('../server/team.ts')
  const at = Date.now(), s = Math.floor(at / 1000), set = (k: string, v: any) => setSetting(k, v)
  set('limits', { five_hour: { at, status: 'rejected', resetsAt: s + 100, key: false }, seven_day: { at, status: 'rejected', resetsAt: s + 900, key: false }, other: { at, status: 'allowed', resetsAt: s + 9999 } }); check('it waits for the latest reset of what is used up', outUntil('claude') === (s + 900) * 1000 && outUntil('codex') === 0)
  set('limits', { five_hour: { at, status: 'rejected', resetsAt: s + 100, key: true } }); check('the limits of a key are not those of a plan', outUntil('claude') === 0)
  set('limits:codex', { a: { at, usedPercent: 100, resetsAt: s - 5 }, b: { at, usedPercent: 40, resetsAt: s + 50 } }); check('a window that has passed does not count', outUntil('codex') === 0)
  const until = ranOut('codex'); check('without a reset time it tries again after half an hour', Math.abs(until - at - 1_800_000) < 5000 && outUntil('codex') === until); await new Promise(r => setTimeout(r, 5)); tryAgain('codex'); check('or when the captain says so', outUntil('codex') === 0)
  check('a model without a price counts as the dearest', dollars('unheard-of', { inputTokens: 1e5, cachedInputTokens: 0, outputTokens: 1e5 }) === Math.max(...Object.keys(PRICES).map(m => dollars(m, { inputTokens: 1e5, cachedInputTokens: 0, outputTokens: 1e5 }))))
  const cx = { mode: 'dontAsk', allow: [], backend: 'codex' }, cl = { mode: 'dontAsk', allow: [] }; check('Codex may do more unasked than its mode says of Claude', outranks(cx, { mode: 'acceptEdits', allow: [] }) && !outranks({ mode: 'auto', allow: [], backend: 'codex' }, { mode: 'auto', allow: [] }) && lesser(cx, cl).mode === 'plan' && lesser(cl, cx).mode === 'dontAsk' && lesser({ mode: 'auto', allow: [] }, cx).mode === 'auto' && outranks(cx, { mode: 'acceptEdits', allow: [], backend: 'codex' }))
  const asks = { mode: 'default', allow: [], backend: 'codex' }, auto = { mode: 'auto', allow: [] }; set('codex_full_access', true); check('with full access every mode of Codex but plan counts as the most', outranks(asks, { mode: 'acceptEdits', allow: [] }) && !outranks(asks, auto) && lesser(asks, { mode: 'default', allow: [] }).mode === 'plan' && !outranks({ ...asks, mode: 'plan' }, cl)); set('codex_full_access', false)
}
/** Alone at the end: it holds up every Codex agent. */
async function plan() {
  const a = await codexer('Waiter'), b = await agent('Other'), id = await give(a, `${does(['run', 'echo half > half.txt'], ['full', 10])}\n${later(finish('Went on.'))}`)
  const t = await until('the task to wait', async () => { const t = await task(id); return t.status === 'ready' && t.runList[0]?.outcome === 'waiting' && t }), events = () => rows(`select type from events where payload like ? and type like 'run.%'`, `%"task":${id},%`).map(e => e.type)
  check('a task whose plan ran out waits for the reset', t.not_before === openai.plan.resetsAt * 1000 && t.commentList.length === 1 && t.iteration === 0, [t.not_before, openai.plan, t.commentList]); check('one event, and no failure', events().join() === 'run.started,run.waiting', events())
  const second = await give(a, does(finish())), [p, ...more] = (await api('GET', '/api/state')).plans; check('the bridge says it once', !more.length && p?.backend === 'codex' && p.until === t.not_before && p.tasks === 2, [p, more])
  await get(await give(b, 'Check the site.'), 'done'); check('Claude works on meanwhile', Date.now() < t.not_before && (await task(second)).status === 'ready', t.not_before - Date.now())
  const over = await get(id, 'done'); check('then it goes on in the same session', over.runList[0].thread_id === t.runList[0].thread_id && over.runList[0].summary === 'Went on.' && over.runList.length === 2 && Date.now() >= t.not_before, over.runList); await get(second, 'done')
  // At 100 % Codex would go on with credits.
  const costly = `${does(['credits', 3600], ['run', 'sleep 2'], finish('With credits.'))}\n${later(finish('After the wait.'))}`, c = await give(a, costly), held = await until('the crew to stop', async () => { const t = await task(c); return t.status === 'ready' && t.runList[0]?.outcome === 'waiting' && t })
  check('the crew does not use credits by itself', held.not_before === openai.plan.resetsAt * 1000 && held.runList.length === 1, held.runList)
  openai.plan.resetsAt = 1; await api('POST', '/api/plans/codex/try'); check('"try now" starts it at once', (await get(c, 'done')).runList[0].summary === 'After the wait.')
  await api('PUT', '/api/settings', { codex_credits: true }); const paid = await get(await give(a, costly), 'done'); check('with the setting on it does', paid.runList.length === 1 && paid.runList[0].summary === 'With credits.', paid.runList)
}
try {
  // One name runs that part alone.
  const only = process.env.ONLY, parts = [[choice, work, change], [mixed, rights, money, rules], [beside]].map(g => g.filter(p => !only || p.name === only))
  for (const part of parts) for (const r of await Promise.allSettled(part.map(p => p()))) if (r.status === 'rejected') check('it ran to the end', false, r.reason?.stack ?? r.reason)
  if (!only || only === 'plan') await plan()
} catch (e: any) { check('it ran to the end', false, e.message) }
await f.stop(); openai.close()
process.exit(failures ? 1 : 0)
