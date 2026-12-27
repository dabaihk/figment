// Updates in a browser: when the line at the top is there, and what the settings say.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boot, check, failures } from './harness.ts'
const { chromium } = await import('playwright-core')
const folder = mkdtempSync(join(tmpdir(), 'figment-updates-')), out = process.env.SHOTS; if (out) mkdirSync(out, { recursive: true })
const available = { commit: 'b'.repeat(40), date: '2026-01-02T00:00:00Z', since: Date.now(), changes: ['Let a crew have two leads', 'Show <b>who</b> waits'] }
const tell = (v: any) => writeFileSync(join(folder, 'status.json'), JSON.stringify({ checkedAt: Date.now(), ...v }))
tell({ state: 'current' })
const s = await boot(18870, undefined, false, { FIGMENT_TEST_UPDATES: folder, FIGMENT_TEST_UPDATES_EVERY: '3600000' }), browser = await chromium.launch()
try {
  await s.api('PUT', '/api/captain', { name: 'Tester' })
  const c = await browser.newContext({ viewport: { width: 1280, height: 900 } }); await c.addCookies([{ name: 'figment_local', value: s.cookie, url: s.base }]); const p = await c.newPage(), box = p.locator('#updates'), line = p.locator('.banner'), shot = async (n: string) => { if (out) { await box.scrollIntoViewIfNeeded(); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/updates-${n}.png` }) } }
  await p.goto(s.base + '/settings'); await box.getByText('Figment is up to date').waitFor(); check('up to date, there is nothing to install', await box.getByRole('button', { name: 'Update now' }).count() === 0)
  tell({ state: 'newer', available }); await box.getByText('Figment of').waitFor(); check('a new release shows by itself, and needs nobody', /installs itself as soon as nobody is at work/.test(await box.innerText()) && await line.count() === 0, await box.innerText())
  await box.getByRole('switch').click(); await line.waitFor(); check('without automatic updates a line at the top says so', /ready for the ship.*(2 January|January 2,) 2026/.test(await line.innerText()), await line.innerText())
  await box.getByText('What is new').click(); check('what is new is shown as text', await box.getByText('Show <b>who</b> waits').count() === 1); await shot('newer')
  await p.goto(s.base + '/'); await line.getByRole('button', { name: 'Look at it' }).click(); await box.getByRole('button', { name: 'Update now' }).click(); await p.getByRole('dialog').getByText('Nothing is under way').waitFor(); await p.getByRole('dialog').getByRole('button', { name: 'Update' }).click()
  await s.until('the request', async () => existsSync(join(s.dir, 'data/update-now'))); check('it installs after a yes', true); await line.waitFor({ state: 'detached' })
  rmSync(join(s.dir, 'data/update-now')); tell({ state: 'newer', available, working: Date.now() }); await box.getByText('Installing the new release').waitFor(); check('while it installs, there is nothing to press', await box.getByRole('button', { name: /Update|Check/ }).count() === 0)
  tell({ state: 'newer', available, last: { at: Date.now(), to: available.commit, date: available.date, ok: false, back: true, error: 'The new version did not answer. The one from before runs again.', changes: [] } }); await box.getByText('did not answer').waitFor(); await box.getByRole('switch').click(); await p.waitForTimeout(400); check('one that was taken back is said at the top, also with automatic updates', /could not be installed/.test(await line.innerText())); await shot('failed')
  await line.getByRole('button', { name: 'Later' }).click(); await line.waitFor({ state: 'detached' }); check('the line can be put away', true)
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300); const over = await p.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, document.querySelector('main')!.scrollWidth - document.querySelector('main')!.clientWidth)); check('it fits a phone', over <= 1, over); await shot('phone')
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await browser.close(); await s.stop(); rmSync(folder, { recursive: true, force: true }) }
process.exit(failures ? 1 : 0)
