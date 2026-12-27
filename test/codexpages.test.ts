// Codex the way a person uses it: signing in, a session, cards on the bridge. The real codex runs, with a stand-in for OpenAI
// and made-up answers about the account.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { boot, check, failures } from './harness.ts'
import { startOpenAI } from './mock-openai.ts'
import { CODE, MAIL, mockLogin, TOKEN } from './mock-login.ts'

const { chromium } = await import('playwright-core')
const dir = mkdtempSync(join(homedir(), '.figment-codex-test-')), home = join(dir, 'data-codex'), PORT = 18780, OPENAI = 18785, out = process.env.SHOTS; if (out) mkdirSync(out, { recursive: true })
process.on('exit', () => rmSync(dir, { recursive: true, force: true })); const b = await chromium.launch()
const page = async (f: any, width = 1440, height = 900) => { const c = await b.newContext({ viewport: { width, height }, hasTouch: width < 500 }); await c.addCookies([{ name: 'figment_local', value: f.cookie, url: f.base }]); const p = await c.newPage(); p.setDefaultTimeout(15_000); p.on('pageerror', (e: any) => check('no script error', false, e.message)); return p }

// Without Codex nothing speaks of it.
{
  const f = await boot(18790, undefined, false, { FIGMENT_CODEX: '/nonexistent/codex' }); await f.api('PUT', '/api/captain', { name: 'Robin' }); const p = await page(f)
  try {
    check('without Codex the state has nothing of it', (await f.api('GET', '/api/state')).codex === null)
    for (const at of ['/threads', '/settings']) { await p.goto(f.base + at); await p.locator('main').getByText(at === '/threads' ? 'What should Claude work on?' : 'Claude on this server').waitFor(); check(`${at} does not speak of Codex`, !/codex/i.test(await p.locator('body').innerText())) }
    const no = await f.api('POST', '/api/threads', { backend: 'codex', cwd: f.work, prompt: 'hello' }).then(() => '', e => e.message); check('and a session with it is refused in plain words', /not installed/.test(no), no)
  } catch (e: any) { check(`the part without Codex ran to its end (${e.message})`, false) } finally { await p.close(); await f.stop() }
}
try { execFileSync('codex', ['--version'], { stdio: 'ignore' }) } catch { console.log('SKIPPED: codex is not installed, so its pages were not tested'); await b.close(); process.exit(failures ? 1 : 0) }

const log = join(dir, 'log.txt'), openai = await startOpenAI(OPENAI), login = mockLogin(dir, home); process.env.TEST_LOG = log
const f = await boot(PORT, dir, false, { FIGMENT_TEST_ROOT: join(dir, 'system'), FIGMENT_CODEX_TEST_API: `http://127.0.0.1:${OPENAI}/v1`, FIGMENT_CODEX: login.program }); await f.api('PUT', '/api/captain', { name: 'Robin' })
const p = await page(f), shot = async (name: string) => { if (out) await p.screenshot({ path: `${out}/codex-${name}.png` }) }, has = (n: string) => existsSync(join(f.work, n))
const start = async (prompt: string, o: any = {}) => { const { id } = await f.api('POST', '/api/threads', { backend: 'codex', cwd: f.work, mode: 'default', prompt, ...o }); return { id, w: await f.watch(id) } }
const ready = (w: any, n: number) => f.until(`turn ${n}`, async () => w.list().filter((i: any) => i.kind === 'result').length >= n && w.view.state === 'ready'), said = (w: any) => w.list().filter((i: any) => i.kind === 'text').at(-1)?.text ?? ''
/** Opens the one card there is on the bridge. */
const bridge = async (what: string) => { await p.goto(f.base + '/'); const card = p.locator('section.ask').first(); await card.or(p.locator('.qi').first()).first().waitFor(); if (!await card.isVisible()) await p.locator('.qi button').first().click(); await card.waitFor(); await shot(`bridge-${what}`); return card }
try {
  // signing in
  await p.goto(f.base + '/threads'); check('Claude is what a session starts with', await p.getByRole('tab', { name: 'Claude' }).getAttribute('aria-selected') === 'true')
  await p.getByRole('tab', { name: 'Codex' }).click(); await p.getByText('What should Codex work on?').waitFor(); await p.getByRole('button', { name: 'Sign in with ChatGPT' }).waitFor(); check('without a login the sign-in is offered', true); await shot('new-signed-out')
  await p.getByRole('button', { name: 'Sign in with ChatGPT' }).click(); await p.getByText(CODE).waitFor(); check('it shows the address and the code', await p.getByRole('link', { name: 'https://login.example.test/device' }).count() === 1)
  await p.goto(f.base + '/settings'); await p.getByText(CODE).waitFor(); await p.reload(); await p.getByText(CODE).waitFor(); check('both are still there after a reload', true); await shot('signin')
  await p.getByRole('button', { name: 'Cancel', exact: true }).click(); await p.getByRole('button', { name: 'Sign in with ChatGPT' }).waitFor(); check('it can be cancelled, and Codex hears of it', existsSync(join(login.at, 'cancelled')) && await p.getByText(CODE).count() === 0)
  await p.getByRole('button', { name: 'Sign in with ChatGPT' }).click(); await p.getByText(CODE).waitFor(); login.set('done', 'no'); await p.getByText('The sign-in did not work').waitFor(); check('a refusal is told', await p.getByText(CODE).count() === 0)
  await p.getByRole('button', { name: 'Sign in with ChatGPT' }).click(); await p.getByText(CODE).waitFor(); login.set('done', 'yes'); await p.getByText('Signed in with ChatGPT').waitFor(); check('the page notices the end by itself', await p.getByText(MAIL).count() === 1)
  await p.locator('.meters').getByText('Codex, week').waitFor(); const meters = await p.locator('.meters').innerText(); check('limits have the name of their length', /Codex, week\s+42%/.test(meters) && /Codex, 3 hour window\s+5%/.test(meters), meters)
  // An agent on Codex, and a plan that ran out.
  await p.getByRole('switch', { name: 'The crew may use ChatGPT credits' }).click(); await f.until('the setting', async () => (await f.api('GET', '/api/state')).credits); await f.api('PUT', '/api/settings', { codex_credits: false })
  const all = p.getByRole('switch', { name: 'Codex works with full access' }), isFull = async () => (await f.api('GET', '/api/state')).codex.full
  await all.click(); await p.getByRole('button', { name: 'Give full access' }).waitFor(); check('full access is asked about first', !await isFull()); await shot('full'); await p.getByRole('button', { name: 'Give full access' }).click(); await f.until('full access', isFull)
  await p.goto(`${f.base}/team/new?role=Engineer`); await p.getByLabel('Program', { exact: true }).selectOption('codex'); await p.getByText('Full access: no sandbox').waitFor(); check('the form says what full access means', true); await f.api('PUT', '/api/settings', { codex_full_access: false })
  await p.goto(`${f.base}/team/new?role=Engineer`); await p.getByLabel('Name', { exact: true }).fill('Cody'); await p.getByLabel('Allowed without asking').waitFor(); await p.getByLabel('Program', { exact: true }).selectOption('codex')
  check('with Codex the form has no rules, and says that the sandbox has no network', await p.getByLabel('Allowed without asking').count() === 0 && await p.getByText('has no network').count() === 1); await shot('agent')
  await p.getByRole('button', { name: 'Create agent' }).click(); const cody = await f.until('the agent', async () => (await f.api('GET', '/api/agents')).find((a: any) => a.name === 'Cody')); check('the agent works with Codex', cody.backend === 'codex')
  const d = new DatabaseSync(join(dir, 'data/figment.db')); d.prepare('insert into settings(key, value) values(?, ?)').run('stop:codex', JSON.stringify({ at: Date.now(), until: Date.now() + 3_600_000 })); d.close()
  await p.goto(f.base); await p.getByText('The Codex plan has run out', { exact: true }).waitFor(); await shot('plan'); check('the bridge says once that the plan ran out', await p.getByText('The Codex plan has run out', { exact: true }).count() === 1)
  await p.getByRole('button', { name: 'Try now' }).click(); await p.getByText('The Codex plan has run out', { exact: true }).waitFor({ state: 'detached' }); await f.api('PUT', `/api/agents/${cody.id}`, { archived: true }); await p.goto(f.base + '/settings'); await p.locator('.meters').getByText('Codex, week').waitFor()
  check('bought credits are shown', /bought credits \(12\.50\)/.test(await p.locator('#codex').innerText())); await p.locator('#codex').scrollIntoViewIfNeeded(); await shot('settings')
  const state = await f.api('GET', '/api/state'); check('the address of the account is only told to the settings', !JSON.stringify(state).includes(MAIL) && state.codex.account === 'in'); check('signing in took no place of a session', state.slots.used === 0)
  await f.until('its process to end', async () => !/app-server/.test(execFileSync('ps', ['-eo', 'args']).toString().split('\n').filter(l => l.includes(login.program)).join())); check('and its process is gone', true)

  // What pays: the four ways, a key with its cap, and what may take over.
  const KEY = 'sk-proj-madeUpForPages0123456789abcdefPAGE', row = (n: string) => p.getByRole('group', { name: n, exact: true }), sw = (n: string) => p.getByRole('switch', { name: n, exact: true }), on = async (n: string) => await sw(n).getAttribute('aria-checked') === 'true'
  await row('OpenAI key').waitFor(); check('the settings show four ways to pay, with the logins on', await on('Use the Claude login') && await on('Use the ChatGPT login') && !await on('Use the Anthropic key') && !await on('Use the OpenAI key'))
  check('no sign-in with a Claude plan is offered', !/sign in with (your |a )?claude (plan|pro|max)|claude\.ai/i.test(await p.locator('body').innerText()) && !/auth login --claudeai/.test(readFileSync(join(import.meta.dirname, '../server/main.ts'), 'utf8')))
  await p.getByLabel('Key for the OpenAI key').fill(KEY); await row('OpenAI key').getByRole('button', { name: 'Save the key' }).click(); await row('OpenAI key').getByText('ends in PAGE').waitFor(); await sw('Use the OpenAI key').click(); await p.getByText('Set a month cap for the OpenAI key first').waitFor(); check('it asks for a cap first', !await on('Use the OpenAI key'))
  await p.getByLabel('Month cap for the OpenAI key').fill('25'); await p.getByLabel('Month cap for the OpenAI key').blur(); await f.until('the cap', async () => (await f.api('GET', '/api/backends')).find((b: any) => b.id === 'openai-api').cap === 25); await sw('Use the OpenAI key').click()
  await sw('The OpenAI key takes over from the ChatGPT login').click(); const asks = p.getByRole('dialog'); await asks.waitFor(); check('before it may take over, the page says what can be charged', /billed by token, up to the cap of \$25\.00 a month/.test(await asks.innerText()), await asks.innerText()); await shot('fallback')
  await asks.getByRole('button', { name: 'Let it take over' }).click(); await f.until('the fallback', async () => (await f.api('GET', '/api/backends')).find((b: any) => b.id === 'codex').fallback === 'openai-api'); await row('OpenAI key').scrollIntoViewIfNeeded(); await shot('pay'); check('the key is not in the page', !(await p.content()).includes(KEY))
  await p.goto(`${f.base}/team/new?role=Engineer`); const programs = await p.getByLabel('Program', { exact: true }).evaluate((e: any) => [...e.options].map((o: any) => o.text)); check('an agent can have what is on, and the key is marked', programs.join() === 'Claude,Codex,Codex with the OpenAI key, billed by token', programs)
  await p.goto(f.base + '/threads'); await p.getByRole('tab', { name: 'Codex' }).click(); const pays = await p.getByTitle('What pays for it').first().evaluate((e: any) => [...(e.matches('select') ? e : e.querySelector('select')).options].map((o: any) => o.text)); check('so can a session', pays.join() === 'ChatGPT login,OpenAI key, billed by token', pays); await shot('new-pays')
  await f.api('PUT', '/api/backends/openai-api', { enabled: false })

  // a session
  await p.goto(f.base + '/threads'); await p.getByRole('tab', { name: 'Codex' }).click(); await p.getByText('Asks before changes').waitFor()
  const efforts = state.codex.models.find((m: any) => m.isDefault).supportedEffortLevels; check('the efforts are those of the model', JSON.stringify(efforts) === JSON.stringify((await p.getByTitle('Effort').first().evaluate((e: any) => [...(e.matches('select') ? e : e.querySelector('select')).options].map((o: any) => o.value))).slice(1)), efforts); await shot('new')
  const typed = 'hello, slowly please, with a long answer that takes its time to arrive here'; await p.getByLabel('Message').fill(typed); await p.getByRole('button', { name: 'Send', exact: true }).click(); await p.waitForURL(/\/threads\/[\w-]+/); const id = p.url().split('/').pop()!, w = await f.watch(id)
  await p.locator('.talk .md').getByText('You said').waitFor(); const early = await p.locator('.talk .md').last().innerText(); check('the answer streams', early.length < typed.length && w.view.state === 'running', early)
  await p.locator('.m-end').waitFor(); const end = await p.locator('.m-end').innerText(); check('a turn shows tokens and no dollars', /1\.?0?k? ?(k )?tokens in, 50 out/i.test(end) && !end.includes('$'), end)
  check('head and list say that it is Codex', await p.locator('.thread header .prog').count() === 1 && await p.locator('.titem .prog').count() === 1); await shot('thread')
  await p.getByLabel('Message').fill('/'); check('no commands of Claude are offered', !/\/compact|\/init/.test(await p.locator('.compose').innerText())); await p.getByLabel('Message').fill('')
  const bad = await f.api('POST', `/api/threads/${id}/configure`, { effort: 'nonsense' }).then(() => '', e => e.message); check('an effort the model does not know is refused', /does not know the effort/.test(bad), bad)
  await p.getByLabel('Message').fill('say this slowly as well, it will be stopped before the end of it all'); await p.keyboard.press('Enter'); await f.until('some words', async () => w.list().some((i: any) => i.live && i.text)); await p.getByTitle('Stop this turn (Esc)').click(); await ready(w, 2); check('it can be stopped', !said(w).includes('end of it all'), said(w))

  // cards on the bridge
  const say = (t: string) => f.api('POST', `/api/threads/${id}/send`, { text: t })
  await say('run: echo one > one.txt'); let card = await bridge('command'); check('a command waits on the bridge', /echo one > one\.txt/.test(await card.innerText()), await card.innerText())
  await p.goto(`${f.base}/threads/${id}`); await p.locator('.talk section.ask').waitFor(); check('and in its session', /echo one/.test(await p.locator('.talk section.ask').innerText())); await shot('card')
  card = await bridge('command'); await card.getByRole('button', { name: 'Allow for this session' }).click(); await ready(w, 3); check('it runs after a yes', has('one.txt'))
  rmSync(join(f.work, 'one.txt')); await say('run: echo one > one.txt'); await ready(w, 4); check('a yes for the session is not asked for again', has('one.txt')); rmSync(join(f.work, 'one.txt'))
  const other = await start('run: echo one > one.txt'); card = await bridge('refuse'); await card.getByRole('button', { name: 'Refuse' }).click(); await card.getByRole('button', { name: 'Send' }).click(); await ready(other.w, 1)
  check('another session asks for itself, and after a no the turn goes on', !has('one.txt') && /^Result/.test(said(other.w)), said(other.w))
  await say('patch: two.txt'); card = await bridge('patch'); const change = await card.innerText(); check('the card of a change shows it', /two\.txt/.test(change) && await card.locator('.diff .a').innerText().then(t => t.includes('hi')) && !has('two.txt'), change); await card.getByRole('button', { name: 'Allow once' }).click(); await ready(w, 5); check('and it is made after a yes', has('two.txt'))
  const free = await start(`outside: echo out > ${dir}/out.txt`, { mode: 'acceptEdits' }); card = await bridge('outside'); check('the card of a command that leaves the sandbox says what that means', /outside the sandbox/i.test(await card.innerText()) && /write anywhere on this server except in the private folders, also where this session otherwise may only read/.test(await card.innerText()), await card.innerText())
  await p.goto(`${f.base}/threads/${free.id}`); await p.locator('.talk section.ask').waitFor(); await p.getByTitle('Stop this turn (Esc)').click(); await ready(free.w, 1); await p.goto(f.base + '/'); check('stopping takes the card away, and nothing ran', !existsSync(join(dir, 'out.txt')) && !(await f.api('GET', '/api/state')).asks.length)
  await say('crew: ask_question {"question":"Which one?","options":[{"label":"Left"},{"label":"Right"}]}'); card = await bridge('question'); await card.getByText('Right').click(); await ready(w, 6); check('a question is a question card', /They answered: Right/.test(said(w)), said(w))

  // going on, and a copy
  await f.api('POST', `/api/threads/${id}/close`); await p.goto(`${f.base}/threads/${id}`); await p.getByLabel('Message').fill('hello again'); await p.keyboard.press('Enter'); await ready(w, 7); check('it goes on in a new process', said(w) === 'You said: hello again', said(w))
  await p.locator('.m-end').last().getByRole('button', { name: 'Fork from here' }).click(); await p.waitForURL((u: URL) => !u.pathname.endsWith(id)); const copy = p.url().split('/').pop()!, cw = await f.watch(copy); await p.locator('.thread header .prog').waitFor()
  await p.getByLabel('Message').fill('hello copy'); await p.keyboard.press('Enter'); await f.until('the copy to answer', async () => said(cw) === 'You said: hello copy' && cw.view.state === 'ready'); check('a fork goes on as Codex', cw.view.backend === 'codex')
  check('nowhere in it is a dollar', !(await p.locator('.thread').innerText()).includes('$'))

  // the plan is used up
  login.set('used', '100'); await f.api('POST', '/api/codex/check'); const last = await start('hello'); await ready(last.w, 1); check('using bought credits is said in the session', last.w.list().some((i: any) => /used up until .*goes on with the credits/.test(i.text ?? '')), last.w.list())
  await f.api('POST', `/api/threads/${last.id}/send`, { text: 'reach the limit' }); await ready(last.w, 2); check('and until when nothing goes', last.w.list().some((i: any) => i.tone === 'error' && /The plan is used up until \w+/.test(i.text)), last.w.list().filter((i: any) => i.tone === 'error'))
  await p.goto(f.base + '/settings'); await p.getByText('Codex is using them now').waitFor()

  // on a phone
  const phone = await page(f, 390, 844); for (const [name, at] of [['new', '/threads'], ['thread', `/threads/${id}`], ['settings', '/settings']]) {
    await phone.goto(f.base + at); if (name === 'new') { await phone.getByRole('tab', { name: 'Codex' }).click(); await phone.getByText('Asks before changes').waitFor() } else await phone.getByText(name === 'thread' ? 'tokens in' : 'Signed in with ChatGPT').first().waitFor()
    if (name === 'settings') await phone.locator('#codex').scrollIntoViewIfNeeded(); await phone.waitForTimeout(300); if (out) await phone.screenshot({ path: `${out}/codex-phone-${name}.png` })
    const over = await phone.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, (document.querySelector('main')?.scrollWidth ?? 0) - (document.querySelector('main')?.clientWidth ?? 0))); check(`${name} fits a phone`, over <= 1, over)
  } await phone.close()

  // what must not be possible
  const kim = await f.api('POST', '/api/agents', { name: 'Kim', cwd: f.work, allow: ['Bash(ls)'] }), ruled = await f.api('PUT', `/api/agents/${kim.id}`, { backend: 'codex' }).then(() => '', e => e.message); check('an agent with rules cannot be set to Codex, and nothing of it is kept', /Bash\(ls\)/.test(ruled) && kim.backend === '' && (await f.api('GET', '/api/agents')).find((a: any) => a.id === kim.id).backend === '', ruled)
  const set = await f.api('POST', '/api/setup/check', { agents: [{ name: 'Kim', backend: 'codex' }] }).then(() => '', e => e.message); check('nor by a setup', /Bash\(ls\)/.test(set), set)
  const pip = (await f.api('GET', '/api/agents?all=1')).find((a: any) => a.duty === 'setup'); check('what is built in stays on Claude', /built in/.test(await f.api('PUT', `/api/agents/${pip.id}`, { backend: 'codex' }).then(() => '', e => e.message)))
  check('a busy session keeps the login', /at work/.test(await (async () => { const x = await start('run: echo busy > busy.txt'); await f.until('a card', async () => x.w.view?.asks.length); const m = await f.api('POST', '/api/codex/signout').then(() => '', e => e.message); await f.api('POST', `/api/threads/${x.id}/stop`); return m })()))
  await p.getByRole('button', { name: 'Sign out' }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click(); await p.getByRole('button', { name: 'Sign in with ChatGPT' }).waitFor(); check('signing out', !existsSync(join(home, 'auth.json')))
  login.set('login', 'key'); const { writeFileSync } = await import('node:fs'); writeFileSync(join(home, 'auth.json'), '{}'); await p.getByRole('button', { name: 'Check again' }).click(); await p.getByText('There is an API key in the Codex folder').waitFor(); await shot('key')
  const asked = openai.requests.length, keyed = await start('hello'); await f.until('the refusal', async () => keyed.w.list().some((i: any) => /API key here, billed per token/.test(i.text ?? ''))); check('nothing starts with an API key', openai.requests.length === asked && !said(keyed.w))
  // Codes and tokens: not in the log, nor in anything Figment writes down.
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : e.isFile() ? [join(d, e.name)] : []), kept = [log, ...files(join(dir, 'data'))].filter(x => { const t = readFileSync(x, 'latin1'); return [CODE, TOKEN, MAIL].some(s => t.includes(s)) })
  check('no code, token or address in the log or the database', readFileSync(log, 'utf8').length > 0 && !kept.length, kept)
} catch (e: any) { check(`the test ran to its end (${e.message})`, false); await shot('failed') } finally { await b.close(); await f.stop(); openai.close() }
if (failures) console.log(readFileSync(log, 'utf8').slice(-1500))
process.exit(failures ? 1 : 0)
