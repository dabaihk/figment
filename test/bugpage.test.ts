// Reporting a bug in a browser: the person sees what goes out, can change it, and loses nothing when it does not arrive.
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { collector } from '../ops/usage.ts'
import { boot, check, failures } from './harness.ts'
const { chromium } = await import('playwright-core')
const db = new DatabaseSync(':memory:'), rows = () => db.prepare('select * from bugs').all() as any[], out = process.env.SHOTS; if (out) mkdirSync(out, { recursive: true })
const s = await boot(19020, undefined, false, { FIGMENT_TEST_BUGS: 'http://127.0.0.1:19030/v1/bugs' }), browser = await chromium.launch(), service = collector(db)
try {
  await s.api('PUT', '/api/captain', { name: 'Tester' })
  const c = await browser.newContext({ viewport: { width: 1280, height: 950 } }); await c.addCookies([{ name: 'figment_local', value: s.cookie, url: s.base }]); const p = await c.newPage()
  const what = p.getByLabel('What went wrong?'), details = p.getByLabel('Technical details'), send = p.getByRole('button', { name: 'Send report' }), shot = async (n: string) => { if (out) await p.screenshot({ path: `${out}/bug-${n}.png`, fullPage: true }) }
  const open = async () => { await p.keyboard.press('Control+k'); await p.getByRole('dialog', { name: 'Go to' }).getByRole('textbox').fill('report a bug'); await p.keyboard.press('Enter'); await p.waitForFunction(() => [...document.querySelectorAll('textarea')].some(t => t.value.startsWith('Figment:'))) }
  await p.goto(s.base + '/tasks/4711'); await p.waitForResponse(r => r.url().includes('/api/tasks/4711')); await p.waitForTimeout(300); await open()
  const text = await details.inputValue(); check('the details name the page and its error, without the number', text.includes('Page: /tasks/:id') && /GET \/api\/tasks\/:n 404/.test(text) && !text.includes('4711'), text)
  check('there is nothing to send without a description', await send.isDisabled())
  await what.fill('The task page is empty'); await shot('form')
  await send.click(); await p.getByText('could not be delivered').waitFor(); check('a report that does not arrive stays on the page', await what.inputValue() === 'The task page is empty')
  await p.reload(); await p.waitForFunction(() => !document.querySelector('textarea:disabled')); check('also after a reload', await what.inputValue() === 'The task page is empty')
  service.listen(19030, '127.0.0.1'); await once(service, 'listening')
  await details.fill('only this'); await send.click(); await p.getByText('Report 1 has arrived').waitFor(); await shot('sent')
  check('what was on the page is what arrives', rows().length === 1 && rows()[0].what === 'The task page is empty' && rows()[0].details === 'only this' && rows()[0].contact === '', rows())
  await p.goto(s.base + '/settings'); await p.getByRole('button', { name: 'Report a bug' }).click(); await what.waitFor(); check('the settings lead there, and the old text is gone', await what.inputValue() === '')
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300); const over = await p.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, document.querySelector('main')!.scrollWidth - document.querySelector('main')!.clientWidth)); check('it fits a phone', over <= 1, over); await shot('phone')
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await browser.close(); await s.stop(); service.close(); service.closeAllConnections() }
process.exit(failures ? 1 : 0)
