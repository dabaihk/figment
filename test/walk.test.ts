// Uses the pages the way a person does.
import { seeded } from './seed.ts'
import { check, failures } from './harness.ts'
const { chromium } = await import('playwright-core')
const s = await seeded(18860), b = await chromium.launch()
try {
  const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await c.addCookies([{ name: 'lonevoyager_local', value: s.cookie, url: s.base }])
  await c.addInitScript(() => { (window as any).SpeechRecognition = (window as any).webkitSpeechRecognition = class { constructor() { (window as any).recogniser = this } start() {} stop() { setTimeout(() => (this as any).onend?.()) } abort() {} } })
  const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e: any) => check('no script error', false, e.message))
  // the queue: answer in place
  await p.goto(s.base + '/'); await p.waitForSelector('.qi')
  const n = await p.locator('.qi .sq.decide').count()
  await p.getByRole('button', { name: /Pick a button colour/ }).first().click(); await p.locator('.opt', { hasText: 'Green' }).click()
  await p.waitForFunction((n: number) => document.querySelectorAll('.qi .sq.decide').length < n, n); check('a question is answered from the queue', true)
  await p.getByRole('button', { name: /Find why the library/ }).first().click(); await p.getByRole('button', { name: 'Accept', exact: true }).click(); await s.until('accepted', async () => (await s.api('GET', `/api/tasks/${s.ids.task}`)).status === 'done'); check('a review is accepted from the queue', true)
  await p.evaluate(() => (document.activeElement as HTMLElement)?.blur()); await p.keyboard.press('j'); check('the keyboard moves through the queue', await p.locator('.qi.on').count() === 1)
  // board: drag a card
  await p.goto(s.base + '/board'); const card = p.locator('.tcard', { hasText: 'Compare three charting' }); await card.waitFor(); await p.waitForTimeout(700); await card.dragTo(p.locator('.col[aria-label="Done"]')); await s.until('moved', async () => (await s.api('GET', '/api/tasks')).find((t: any) => t.title.startsWith('Compare three')).status === 'done'); await p.locator('.col[aria-label="Done"] .tcard', { hasText: 'Compare three' }).waitFor(); await p.waitForTimeout(200); check('a card can be dragged', true)
  await p.locator('.tcard', { hasText: 'Weekly summary' }).dragTo(p.locator('.col[aria-label="Up next"]')); await p.waitForSelector('.toasts .bad'); check('a card without an agent says why it cannot start', (await p.locator('.toasts .bad').innerText()).includes('Assign an agent'))
  // new session from the page, streaming, then the menu to steer
  await p.goto(s.base + '/threads'); await p.locator('textarea').fill('Hello from the browser'); await p.keyboard.press('Enter'); await p.waitForURL(/threads\/[0-9a-f-]{36}/); await p.waitForSelector('.m-end'); check('a session starts from the page', (await p.locator('.m-user').innerText()).includes('Hello from the browser'))
  await p.locator('textarea').fill('be slow'); await p.keyboard.press('Enter'); await p.waitForSelector('.m-note .spin'); await p.locator('textarea').fill('and then this'); await p.keyboard.press('Enter'); await p.waitForSelector('.queue div'); check('a follow-up is queued while it works', true); await p.waitForFunction(() => document.querySelectorAll('.m-user').length === 3, null, { timeout: 15000 }); check('the queued follow-up is sent', true)
  // side chat: from the message box, brought back, and a question asked differently
  const main = p.url(); await p.locator('.box textarea').fill('/btw which port is it'); await p.keyboard.press('Escape'); await p.keyboard.press('Enter'); await p.waitForURL(/with=[0-9a-f-]{36}/); await p.waitForSelector('.side-chat .m-end'); check('a question on the side opens beside the chat', await p.locator('.thread').count() === 2 && (await p.locator('.side-chat .m-user').last().innerText()).includes('which port is it'))
  check('the main chat marks it', (await p.locator('.thread').first().locator('.mark').innerText()).includes('which port'))
  await p.locator('.side-chat').getByRole('button', { name: /Bring back/ }).click(); await p.getByRole('menuitem', { name: /last answer/i }).click(); await p.waitForSelector('.brought'); await p.waitForURL(main); check('its answer comes back into the chat', (await p.locator('.brought').innerText()).includes('which port is it'))
  await p.locator('.m-user').first().hover(); const said = await p.locator('.m-user').count(); await p.locator('.m-user').nth(1).hover(); await p.locator('.m-user').nth(1).getByRole('button', { name: 'Edit in a fork' }).click(); await p.waitForURL((u: URL) => u.href !== main && /threads\/[0-9a-f-]{36}$/.test(u.href)); await p.waitForSelector('.m-user'); check('asking differently forks from just before', await p.locator('.m-user').count() < said && (await p.locator('.box textarea').inputValue()).includes('be slow'), await p.locator('.box textarea').inputValue())
  // terminal, and a lost connection
  await p.goto(s.base + '/files?tab=terminal'); await p.getByRole('button', { name: 'Open a terminal' }).click(); await p.waitForSelector('.xterm-screen'); await p.waitForTimeout(900); await p.keyboard.type('echo $((6*7))\n'); await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent?.includes('42')); check('the terminal takes commands', true)
  await c.setOffline(true); await p.evaluate(() => 0); await c.setOffline(false); await p.reload(); await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent?.includes('42'), null, { timeout: 8000 }); check('the terminal is still there after a reload', true)
  await p.goto(s.base + '/reports/1'); await p.waitForSelector('.md'); await s.until('read', async () => (await s.api('GET', '/api/reports')).find((r: any) => r.id === 1).read_at); check('opening a report marks it read', true); await p.keyboard.press('Control+k'); await p.keyboard.type('freya'); await p.keyboard.press('Enter'); await p.waitForURL(/team\//); check('the palette goes to an agent', true)
  // file editor
  await p.goto(`${s.base}/files?path=${s.work}/readme.md`); await p.getByRole('button', { name: 'Edit' }).click(); await p.locator('.cm-content').click(); await p.keyboard.type('Changed. '); await p.keyboard.press('Control+s'); await p.waitForSelector('.toasts'); check('a file is edited and saved', (await s.api('GET', `/api/file?path=${s.work}/readme.md`)).text.includes('Changed. '))
  // dictation, with a stand-in for the browser's recogniser
  await p.goto(s.base + '/threads'); await p.locator('.box textarea').fill(''); await p.getByRole('button', { name: /^Dictate/ }).click(); await p.waitForSelector('.hearing')
  const speak = (text: string, final: boolean) => p.evaluate(([t, f]: any) => { const r: any = [{ transcript: t }]; r.isFinal = f; (window as any).recogniser.onresult({ resultIndex: 0, results: [r] }) }, [text, final])
  await speak('fix the', false); check('words show while they are spoken', (await p.locator('.hearing').innerText()).includes('fix the') && await p.locator('.box textarea').inputValue() === '')
  await speak('fix the header', true); await speak('and test it', true); await p.waitForTimeout(100); check('spoken words land in the message', await p.locator('.box textarea').inputValue() === 'fix the header and test it', await p.locator('.box textarea').inputValue())
  await p.getByRole('button', { name: 'Stop dictation' }).click(); await p.waitForSelector('.hearing', { state: 'detached' })
  // the bridge: an order to an agent, spoken, and the log keeper
  await p.goto(s.base + '/'); await p.waitForSelector('.order'); await p.locator('.order').getByRole('button', { name: /^Dictate/ }).click(); await speak('Check the feed again. Tell me what is wrong', false); await p.getByRole('button', { name: 'Give the order' }).click()
  const order: any = await s.until('the order', async () => (await s.api('GET', '/api/tasks')).find((t: any) => t.title === 'Check the feed again.')); check('an order goes to the first officer, with words still being spoken', order.agent_id === (await s.api('GET', '/api/agents')).find((a: any) => a.name === 'Elena').id && order.brief.endsWith('what is wrong'), order)
  await p.getByRole('button', { name: 'Sign on the log keeper' }).click(); await p.waitForSelector('.brief .recap', { timeout: 20000 }); check('the log keeper signs on and briefs', (await p.locator('.brief').innerText()).includes('The header is in review') && !(await p.locator('.brief').innerText()).includes('Waiting for you: nothing'), await p.locator('.brief').innerText())
  await p.goto(s.base + '/journal'); await p.waitForSelector('.logbook li'); check('the journal shows its entries by time', /\d\d:\d\d/.test(await p.locator('.logbook').first().innerText()))
  // faces: replace a picture, add a person, wear it
  await p.goto(s.base + '/team/faces'); await p.locator('.person', { hasText: 'Lila' }).click(); await p.getByRole('button', { name: 'Change pictures' }).click()
  const png = await p.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }), file = (name: string) => ({ name, mimeType: 'image/png', buffer: png }), input = p.locator('input[type=file]')
  await p.getByRole('button', { name: 'Replace the happy picture' }).click(); await input.setInputFiles(file('whatever.png')); await p.waitForSelector('.mood img[src^="data:image/webp"]'); await p.getByRole('button', { name: 'Save' }).click(); await p.waitForURL(/faces\/lila$/)
  check('a picture is replaced from the page', (await s.api('GET', '/api/avatars')).find((f: any) => f.id === 'lila').changed.join() === 'happy')
  await p.goto(s.base + '/team/faces/new'); await p.getByLabel('Name').fill('Zed'); await p.getByRole('button', { name: 'Choose several' }).click(); await input.setInputFiles([file('calm.png'), file('Working.png'), file('holiday.png')]); await p.waitForSelector('.toasts .bad'); await p.getByRole('button', { name: 'Save' }).click(); await p.waitForURL(/faces\/zed$/)
  check('several files find their moods by name', Object.keys((await s.api('GET', '/api/avatars')).find((f: any) => f.id === 'zed').moods).sort().join() === 'calm,working')
  await p.goto(`${s.base}/team/${s.ids.agent}/edit`); await p.getByRole('button', { name: 'Zed' }).click(); await p.getByRole('button', { name: 'Save' }).click(); await p.waitForURL(/team\/\w{8}$/); await p.waitForSelector('.head .face img[src^="/avatars/zed/"]'); check('an agent wears the new face', true)
  // a new agent with a schedule
  await p.goto(s.base + '/team/new?role=Science officer'); await p.getByLabel('Name').fill('Remy'); await p.getByLabel('How often').selectOption('weekdays'); await p.getByRole('button', { name: 'Create agent' }).click(); await p.waitForURL(/team\/\w{8}$/); await p.waitForSelector('text=check-in'); check('an agent is created with its schedule', (await s.api('GET', '/api/triggers')).some((t: any) => t.name === "Remy's check-in" && t.spec.cron === '0 9 * * 1-5'))
} catch (e: any) { check(`the walk ran to its end (${e.message.slice(0, 400)})`, false) } finally { await b.close(); await s.stop() }
process.exit(failures ? 1 : 0)
