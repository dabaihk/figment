// Deterministic Bridge snapshots and interactions. No listening socket or provider required.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
const dist = process.env.BRIDGE_DIST || join(import.meta.dirname, '../dist')
const browser = await chromium.launch()
try {
  for (const width of [390, 1360]) for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: 'UTC' })
    page.setDefaultTimeout(6000)
    page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()) })
    const errors: string[] = []
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
    await page.addInitScript(theme => localStorage.setItem('figment:theme', JSON.stringify(theme)), theme)
    await page.clock.setFixedTime(new Date('2026-12-27T21:00:00Z'))
    await page.routeWebSocket('**/ws', () => {})
    const blocker = { key: 'task:1', kind: 'blocked', task: 1, level: 'decide', title: 'Import last night’s feed', holds: 2, priority: 0, since: Date.now(), acts: [{ id: 'again', label: 'Run again' }] }
    const agent = { id: 'ada', name: 'Ada', backend: 'codex', enabled: true, color: 1, icon: 'bot' }
    const live = ['waiting', 'active', 'asking'].map(thread => ({ thread, task: 1, agent: agent.id, since: Date.now() }))
    const backends = [{ id: 'claude', standard: true, enabled: true, program: 'claude' }, { id: 'codex', enabled: true, program: 'codex' }, { id: 'openai-api', enabled: false, program: 'codex' }]
    const state = { captain: { met: true, name: 'Sam' }, account: { signedIn: false }, codex: { account: 'in' }, project: { id: 'main' }, plans: [], slots: {}, live, asks: live.filter(l => l.thread !== 'active'), backends, spend: {}, host: {}, timezone: 'UTC' }
    const reportList = [{ id: 2, title: 'Routine', kind: 'report', run_id: 1, read_at: 1 }, { id: 1, title: 'Incident', kind: 'incident', run_id: 1, read_at: null }]
    let until = 0, mixed = true
    await page.route('**/*', async route => {
      const req = route.request(), path = new URL(req.url()).pathname
      if (!path.startsWith('/api/')) return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
      if (path === '/api/attention/snooze') until = req.postDataJSON().until
      if (path === '/api/attention/unsnooze') { assert.deepEqual(req.postDataJSON(), { key: blocker.key, until }); until = 0 }
      const replies: Record<string, unknown> = {
        state, backends, projects: [{ id: 'main', name: 'Bridge' }], agents: [agent], 'usage-sharing': { enabled: false }, quartermaster: null, timeline: { runs: [], due: [] },
        attention: { digest: {}, items: until ? [] : mixed ? [blocker, { ...blocker, task: null, kind: 'message', level: 'read', holds: 0, key: 'message:2', title: 'Update' }] : [blocker], snoozed: Number(!!until), snoozedItems: until ? [{ ...blocker, until }] : [] },
        'attention/snooze': { key: blocker.key, until }, 'attention/unsnooze': { restored: true },
        'tasks/1': { last_run: 2, runList: [{ id: 2, summary: 'Retry failed' }, { id: 1 }], commentList: [], reportList },
        'reports/1': { ...reportList[1], body: 'Earlier evidence', metrics: [] },
      }
      await route.fulfill({ json: Object.hasOwn(replies, path.slice(5)) ? replies[path.slice(5)] : [] })
    })
    await page.goto('https://bridge.test/')
    const row = page.locator('.qi.on')
    await row.getByText('Holds up 2 tasks').waitFor().catch(async e => { console.error(await page.locator('body').innerText()); throw e })
    await page.getByText('Codex ready').waitFor()
    await page.getByText(/1 running · 2 waiting for you/).waitFor()
    assert.equal(await page.locator('.now a').first().getAttribute('href'), '/threads/active')
    assert.equal(await page.locator('.qd').isVisible(), width === 1360)
    assert.ok(await row.evaluate(e => getComputedStyle(e).boxShadow.includes('inset')))
    assert.ok(await page.locator('main').evaluate(e => e.scrollWidth <= e.clientWidth + 1))
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `bridge-${theme}-${width}.png`) })
    await row.click()
    await page.getByText('No report from this run').waitFor()
    assert.equal(await page.locator('.rbody').count(), 0)
    await page.getByText('Earlier runs (1 unread · 1 incident)').click()
    await page.locator('.report-group button[aria-pressed]').first().click()
    await page.getByText('Earlier evidence').waitFor()
    if (width === 390) {
      mixed = false
      await page.reload()
      await row.click()
      await page.getByTitle('Snooze', { exact: true }).click()
      assert.equal(await page.getByText(/This evening/).count(), 0)
      await page.getByText(/Tomorrow morning/).click()
      await page.getByText('Undo', { exact: true }).waitFor()
      assert.equal(until, Date.parse('2026-12-28T08:30:00Z'))
      await page.reload()
      await page.getByText('1 decision snoozed until tomorrow 08:30').waitFor()
      await page.locator('.deferred').getByText('Show').click()
      await page.getByText('Bring back now').click()
      await row.getByText('Holds up 2 tasks').waitFor()
      assert.equal(await row.getAttribute('data-key'), blocker.key)
    }
    agent.backend = 'claude'
    state.codex.account = 'out'
    backends[2].enabled = true
    state.asks = live
    await page.reload()
    await page.getByText(/0 running · 3 waiting for you/).waitFor()
    await page.getByText('Codex ready').waitFor()
    await page.getByText('Set up Claude').waitFor()
    backends[2].enabled = false
    await page.reload()
    await page.getByText('Configure a provider').waitFor()
    assert.deepEqual(errors, [])
    await page.close()
    console.log('ok Bridge', width, theme)
  }
} finally { await browser.close() }
