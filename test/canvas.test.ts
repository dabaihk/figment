// Draws and runs a workflow, talks to the crew and gives a skill, in a browser.
import { mkdirSync, writeFileSync } from 'node:fs'
import { boot, check, failures } from './harness.ts'
const { chromium } = await import('playwright-core')
const s = await boot(18905), b = await chromium.launch(), shots = process.env.SHOTS
try {
  const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await c.addCookies([{ name: 'figment_local', value: s.cookie, url: s.base }])
  const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e: any) => check('no script error', false, e.message)); const shot = async (n: string) => { if (shots) { await p.waitForTimeout(400); await p.screenshot({ path: `${shots}/${n}.png` }) } }
  await s.api('PUT', '/api/captain', { name: 'Robin' })
  for (const name of ['Ada', 'Bo']) await s.api('POST', '/api/agents', { name, role: name === 'Ada' ? 'Engineer' : 'Reviewer', cwd: s.work, review: 'none', mode: 'acceptEdits', face: name === 'Ada' ? 'yuna' : 'vera' })
  mkdirSync(`${s.work}/lib/skills/greeting`, { recursive: true }); writeFileSync(`${s.work}/lib/skills/greeting/SKILL.md`, '---\nname: greeting\ndescription: Use when greeting somebody\n---\n\n# Greeting\n\nSay ahoy.\n')
  // skills
  await p.goto(s.base + '/skills'); await p.getByRole('button', { name: 'Add a library' }).click(); await p.getByLabel('Repository or folder').fill(`${s.work}/lib`); await p.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click()
  await p.getByRole('button', { name: 'Who has greeting' }).click(); await p.getByRole('menuitem', { name: /Ada/ }).click(); await p.getByRole('button', { name: 'Who has greeting' }).filter({ hasText: 'Ada' }).waitFor(); check('a skill is added and given', true); await shot('skills')
  await p.getByRole('button', { name: /Use when greeting/ }).click(); await p.getByText('Say ahoy.').waitFor(); check('it can be read first', true); await p.keyboard.press('Escape')
  // drawing
  await p.goto(s.base + '/workflows/new'); await p.getByRole('button', { name: /Build and review/ }).click(); await p.waitForSelector('.react-flow__node'); await p.waitForSelector('.react-flow__edge-path'); check('a template opens on the canvas', await p.locator('.react-flow__node').count() === 5 && await p.locator('.react-flow__edge').count() === 6)
  await p.locator('.react-flow__node', { hasText: 'Build' }).first().click(); await p.getByLabel('Agent', { exact: true }).selectOption({ label: 'Ada' }); await p.getByLabel('Brief').fill('This step builds a page.'); await p.locator('.inspect').getByRole('button', { name: 'lib:greeting' }).click()
  await p.locator('.react-flow__node', { hasText: 'Check' }).click(); await p.getByLabel('Agent', { exact: true }).selectOption({ label: 'Bo' })
  await p.locator('.react-flow__pane').click({ position: { x: 300, y: 40 } }); await p.getByRole('button', { name: 'File a report' }).click(); await p.getByLabel('Title').fill('Shipped'); check('a step is added from the list', await p.locator('.react-flow__node').count() === 6)
  const node = p.locator('.react-flow__node', { hasText: 'File a report' }), box = (await node.boundingBox())!; await p.mouse.move(box.x + 60, box.y + 20); await p.mouse.down(); await p.mouse.move(box.x + 330, box.y + 220, { steps: 8 }); await p.mouse.up()
  await p.locator('.react-flow__node', { hasText: 'Tell the crew' }).locator('.source').dragTo(node.locator('.target')); await p.waitForFunction(() => document.querySelectorAll('.react-flow__edge').length === 7); check('steps are joined by pulling a line', true); await shot('canvas')
  await p.getByRole('button', { name: 'Save', exact: true }).click(); await p.getByRole('button', { name: 'Save', exact: true, disabled: true }).waitFor(); const [w] = await s.api('GET', '/api/workflows'); check('what was drawn is saved', !w.problems.length && w.graph.nodes.length === 6 && w.graph.nodes.find((n: any) => n.name === 'Build').data.skills[0] === 'lib:greeting', w.problems)
  // running
  await p.getByRole('button', { name: 'Start', exact: true }).click(); await p.getByLabel('What should it work on?').fill('A page about cats'); await p.getByRole('dialog').getByRole('button', { name: 'Start' }).click(); await p.waitForURL(/runs\/\d+/)
  await p.getByRole('button', { name: 'Approve', exact: true }).waitFor({ timeout: 40_000 }); await p.locator('.react-flow__node', { hasText: 'Build' }).first().click(); check('a run shows every step', await p.locator('.react-flow__node').evaluateAll((n: any) => n.filter((x: any) => getComputedStyle(x).visibility === 'visible').length) === 6); check('and its rounds', await p.locator('.visit').count() === 2); await shot('run')
  await p.goto(s.base + '/'); await p.locator('.qi', { hasText: 'Your approval' }).click(); await shot('bridge'); await p.getByRole('button', { name: 'Approve', exact: true }).click(); await s.until('done', async () => (await s.api('GET', '/api/flows'))[0].status === 'done'); check('it is approved from the bridge, and ends', (await s.api('GET', '/api/reports')).some((r: any) => r.title === 'Shipped'))
  // comms
  await p.goto(s.base + '/comms'); await p.locator('.msg', { hasText: 'Done and approved' }).waitFor(); const area = p.getByLabel('Message', { exact: true }); await area.fill('Well done. @A'); await p.keyboard.press('Tab'); check('a name is completed', await area.inputValue() === 'Well done. @Ada '); await area.pressSequentially('ping'); await p.keyboard.press('Enter'); await p.locator('.msg', { hasText: 'Well done' }).waitFor()
  await s.until('direct answer', async () => (await s.api('GET', '/api/channels')).length > 0 && (await s.api('GET', '/api/tasks')).some((t: any) => t.kind === 'message' && t.status === 'done')); check('a message wakes the agent it names', true); await shot('comms')
  await p.setViewportSize({ width: 390, height: 800 }); for (const x of ['comms', 'skills', `workflows/${w.id}`, 'workflows/runs/1']) { await p.goto(`${s.base}/${x}`); await p.waitForTimeout(500); check(`${x.split('/')[0]} fits a phone`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await shot(`phone-${x.replace(/\W/g, '-')}`) }
} finally { await b.close(); await s.stop() }
process.exit(failures ? 1 : 0)
