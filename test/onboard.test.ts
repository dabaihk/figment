// From a new project to a crew, the way a person does it, and a proposal by an agent.
import { mkdirSync } from 'node:fs'
import { boot, check, failures } from './harness.ts'
const { chromium } = await import('playwright-core')
const out = process.env.SHOTS; if (out) mkdirSync(out, { recursive: true })
const s = await boot(18900), b = await chromium.launch()
try {
  await s.api('PUT', '/api/captain', { name: 'Robin' })
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } }); await c.addCookies([{ name: 'figment_local', value: s.cookie, url: s.base }])
  const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e: any) => check('no script error', false, e.message))
  const shot = async (n: string) => { if (out) { await p.waitForTimeout(400); await p.screenshot({ path: `${out}/${n}.png` }) } }
  const wide = () => p.evaluate(() => (document.querySelector('main')?.scrollWidth ?? 0) - (document.querySelector('main')?.clientWidth ?? 0)), opt = (n: string) => p.locator('.opt', { hasText: n }).first(), on = async (n: string) => await opt(n).getAttribute('aria-pressed') === 'true'
  await p.goto(s.base + '/projects/new'); await p.getByLabel('Name', { exact: true }).fill('Tides'); await p.getByRole('button', { name: 'Create project' }).click(); await p.waitForURL(/\/setup$/)
  const show = p.getByRole('button', { name: 'Show me the crew' }); await show.waitFor(); check('Pip meets a new project, and waits for the answers that are needed', await show.isDisabled())
  await opt('An iOS app').click(); check('the kind of project picks the roles', await on('Front-end developer') && await on('Back-end developer') && await on('UX and QA') && await on('Business development') && !await on('Operations') && await on('A first officer'))
  await p.getByLabel('What should come of it?').fill('An app that shows the tides.'); const own = p.getByPlaceholder('Another role, such as Data analyst')
  await own.pressSequentially('beekeeper'); check('typing passes over a choice without choosing it', await on('Back-end developer') && await own.inputValue() === 'beekeeper'); await own.fill(''); await shot('questions')
  await show.click(); await p.getByText('This is who I would sign on').waitFor(); await shot('plan')
  check('the crew is shown before anybody is there', await p.locator('.setup li.card').count() === 5 && !(await s.api('GET', '/api/projects')).find((x: any) => x.name === 'Tides').agents)
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(200); check('it fits a phone', await wide() <= 1, await wide()); await shot('plan-phone'); await p.setViewportSize({ width: 1280, height: 900 })
  await p.getByRole('button', { name: 'Change my answers' }).click(); check('the answers are kept', await on('An iOS app') && await p.getByLabel('What should come of it?').inputValue() !== '')
  await show.click(); await p.getByRole('button', { name: 'Sign them on' }).click(); await p.waitForURL(/\/team$/); await p.locator('.acard').nth(5).waitFor(); check('one click signs them on', await p.locator('a.acard').count() === 5); await shot('crew')
  // an agent asks for a change
  const { id } = (await s.api('GET', '/api/projects')).find((x: any) => x.name === 'Tides'), api = (m: string, path: string, body?: any) => s.api(m, path, body, { 'x-figment-project': id }), who = (await api('GET', '/api/agents'))[1]
  await api('POST', '/api/threads', { prompt: `proposes ${JSON.stringify({ agents: [{ name: who.name, mode: 'auto', goal: 'Fewer questions.' }, { name: 'Nemo', role: 'Data analyst', instructions: 'Count things.' }] })}` })
  await p.goto(s.base + '/'); await p.locator('.qi', { hasText: 'A change to the crew' }).click(); await shot('bridge'); await p.getByRole('button', { name: 'Open in full (O)' }).click(); await p.waitForURL(/\/setup\/\d+$/); await p.locator('.setup li.card').nth(1).waitFor(); await shot('proposal')
  const text = await p.locator('main').innerText(); check('a proposal shows what was, and what would be', /Accept edits\s*Auto/.test(text) && text.includes('Nemo') && text.includes(who.goal) && text.includes('Fewer questions.'), text)
  await p.getByRole('button', { name: 'Accept', exact: true }).click(); await p.waitForURL(/\/team$/); const now = await api('GET', '/api/agents'); check('accepting it puts it in place', now.length === 6 && now.find((a: any) => a.id === who.id).mode === 'auto')
  // Pip in person
  await p.goto(s.base + '/setup'); await p.getByRole('button', { name: 'Talk it over with Pip' }).click(); await p.waitForURL(/\/threads\/[\w-]+$/); check('Pip can be talked to', true)
  await p.goto(s.base + '/'); const card = p.locator('section.pip'); await card.waitFor(); await shot('pip')
  const box = card.getByLabel('Message for Pip'); await box.fill(`proposes ${JSON.stringify({ agents: [{ name: who.name, goal: 'Said on the bridge.' }] })}`); await box.press('Enter')
  await card.getByText('Waits for your yes').waitFor(); check('Pip is on the bridge, and proposes what is asked for there', await box.inputValue() === ''); await shot('pip-proposes')
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(200); check('Pip fits a phone', await wide() <= 1, await wide()); await shot('pip-phone')
  await p.setViewportSize({ width: 1280, height: 900 }); await card.getByRole('button', { name: 'Look it over' }).last().click(); await p.waitForURL(/\/setup\/\d+$/); check('the proposal opens from there', true)
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await b.close(); await s.stop() }
process.exit(failures ? 1 : 0)
