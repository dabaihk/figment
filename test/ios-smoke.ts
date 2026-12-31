// Run explicitly with node --no-warnings test/ios-smoke.ts (requires Chrome with QR detection).
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium, type Locator } from 'playwright-core'
import WebSocket from 'ws'
import { withServer } from './ios-server.ts'

const timeout = 8000
const bearer = (token: string) => ({ authorization: 'Bearer ' + token })
const write = { 'x-figment': '1', 'content-type': 'application/json' }
async function request(url: string, headers: Record<string, string> = {}, method = 'GET', body?: unknown, status = 200) {
  const r = await fetch(url, { headers, method, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(timeout) })
  assert.equal(r.status, status, `${method} ${url} expected ${status}, got ${r.status}`)
  return r.json()
}

// Decode the displayed pixels independently of the encoder. Never save or log the invitation.
async function scan(qr: Locator) {
  const png = await qr.screenshot({ animations: 'disabled' })
  return qr.page().evaluate(async data => {
    const Detector = (window as any).BarcodeDetector
    if (!Detector || !(await Detector.getSupportedFormats()).includes('qr_code')) {
      throw new Error('Use Google Chrome on macOS with QR detection enabled')
    }
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const codes = await new Detector({ formats: ['qr_code'] }).detect(bitmap)
    if (codes.length !== 1) throw new Error('Expected one readable QR in Settings')
    return codes[0].rawValue as string
  }, png.toString('base64'))
}

await withServer(async ({ admin, mobile, local, folder, thread }) => {
  const owner = { ...write, ...bearer(local) }, pair = mobile + '/api/mobile/pair'
  const status = () => request(admin + '/api/mobile', owner)
  assert.deepEqual(await status(), { origin: mobile, devices: [] })
  await request(mobile + '/api/state', {}, 'GET', undefined, 403)
  await request(mobile + '/api/state', owner, 'GET', undefined, 403)
  await request(admin + '/api/captain', owner, 'PUT', { name: 'Robin' })
  await request(admin + '/api/usage-sharing', owner, 'PUT', { enabled: false })
  await request(admin + '/api/settings', owner, 'PUT', { paused: true })
  await request(admin + '/api/tasks', owner, 'POST', { title: 'Main project only' })
  const project = (await request(admin + '/api/projects', owner, 'POST', { name: 'Sandbox', folder })).id
  const scoped = { ...owner, 'x-figment-project': project }
  await request(admin + '/api/settings', scoped, 'PUT', { paused: true })
  const agent = await request(admin + '/api/agents', scoped, 'POST', { name: 'Scout', enabled: false })
  console.log('ok isolated server and two paused projects')

  const browser = await chromium.launch({ channel: 'chrome', args: [
    '--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'
  ] })
  let native: WebSocket | undefined
  try {
    const errors: string[] = []
    async function pageFor(origin: string) {
      const phone = origin === mobile
      const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {})
      page.setDefaultTimeout(timeout)
      page.on('pageerror', e => errors.push(e.message))
      page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${new URL(r.url()).pathname}`) })
      await page.route('**/*', route => {
        const url = new URL(route.request().url())
        if (url.origin === origin) return route.continue()
        errors.push('Off-origin request')
        return route.abort()
      })
      return page
    }
    const desktop = await pageFor(admin), phone = await pageFor(mobile)
    const login = await desktop.request.post(admin + '/local', { form: { token: local }, maxRedirects: 0 })
    assert.equal(login.status(), 303)
    await desktop.goto(admin + '/settings')
    const phones = desktop.locator('#phones'), qr = desktop.locator('svg[aria-label="Pairing QR code"]')
    await phones.getByText(mobile, { exact: true }).waitFor()
    const inviteURL = admin + '/api/mobile/invite', issue = phones.getByRole('button', { name: 'Pair a phone' })
    // Simulate a disconnected request, then hold the retry before it reaches the real server.
    await desktop.route(inviteURL, route => route.abort('internetdisconnected'), { times: 1 })
    await issue.click()
    await phones.getByRole('alert').waitFor()
    assert.equal(await qr.count(), 0)
    let resume!: () => void
    const pending = new Promise<void>(done => { resume = done })
    await desktop.route(inviteURL, async route => { await pending; await route.continue() }, { times: 1 })
    await issue.click()
    assert.ok(await issue.isDisabled(), 'Prevent double submission during slow invitation')
    const invite = desktop.waitForResponse(inviteURL)
    resume()
    const invitation = await (await invite).json(), raw = await scan(qr)
    assert.ok(raw === invitation.qr && invitation.expires > Date.now(), 'Displayed invite must be current and match the server')
    const payload = JSON.parse(raw)
    assert.deepEqual(Object.keys(payload).sort(), ['code', 'origin', 'v'])
    // Match Invite.validSecret in ios/Figment/Connection.swift.
    const secret = /^[a-zA-Z0-9_-]{43}$/
    assert.ok(payload.v === 1 && payload.origin === mobile && secret.test(payload.code))
    const link = { code: payload.code, name: 'Test iPhone' }
    await request(pair, {}, 'POST', link, 403)
    await request(pair, write, 'POST', { ...link, name: '' }, 400)
    await request(pair, write, 'POST', { ...link, name: 'x'.repeat(1000) }, 400)
    const device = await request(pair, write, 'POST', link)
    await request(pair, write, 'POST', link, 403)
    await qr.waitFor({ state: 'hidden' })
    await phones.getByText(link.name, { exact: true }).waitFor()
    const { devices } = await status()
    assert.equal(devices.length, 1)
    assert.deepEqual(Object.keys(devices[0]).sort(), ['created', 'expires', 'id', 'name'])
    assert.ok(device.id && secret.test(device.token) && devices[0].id === device.id && devices[0].name === link.name)
    assert.ok(devices[0].created <= Date.now() && device.expires > Date.now() && device.expires === devices[0].expires)
    console.log('ok Settings QR, write header, invalid names, one-time pairing and live device list')

    const auth = bearer(device.token), ws = mobile.replace('http:', 'ws:') + '/ws'
    await request(admin + '/api/state', auth, 'GET', undefined, 403)
    await request(mobile + '/api/mobile', auth, 'GET', undefined, 403)
    await request(mobile + '/api/mobile/invite', { ...auth, ...write }, 'POST', {}, 403)
    assert.equal((await request(mobile + '/api/state', { ...auth, 'x-figment-project': project })).project.id, project)
    native = new WebSocket(ws, { headers: auth, origin: mobile, family: 4, handshakeTimeout: timeout })
    await once(native, 'open', { signal: AbortSignal.timeout(timeout) })
    const signal = AbortSignal.timeout(timeout)
    native.send(JSON.stringify({ t: 'watch', id: thread }))
    for (;;) {
      const [frame] = await once(native, 'message', { signal })
      const message = JSON.parse(String(frame))
      if (message.t !== 'snapshot') continue
      assert.equal(message.id, thread)
      assert.equal(message.items[0].text, 'Offline transcript fixture')
      break
    }
    const session = await phone.request.post(mobile + '/api/mobile/session', { headers: { ...auth, ...write }, data: {} })
    assert.equal(session.status(), 200)
    const { expires } = await session.json()
    assert.ok(expires > Date.now() && expires < device.expires)
    const header = session.headers()['set-cookie']
    assert.ok(header && !/;\s*domain=/i.test(header) && !header.includes(device.token), 'Expected a separate host-only session')
    const cookies = await phone.context().cookies()
    assert.equal(cookies.length, 1)
    const [cookie] = cookies
    assert.equal(cookie.name, '__Host-figment_mobile') // required by WebPanel.authorizeWeb
    assert.ok(cookie.secure && cookie.httpOnly && cookie.sameSite === 'Strict' && cookie.path === '/' && cookie.domain === 'localhost')
    const web = { cookie: cookie.name + '=' + cookie.value, origin: mobile }
    await request(mobile + '/api/mobile/session', { ...web, ...write }, 'POST', {}, 403)
    await request(mobile + '/api/mobile/self', { ...web, ...write }, 'DELETE', {}, 403)
    console.log('ok bearer API and WebSocket, separate WebView cookie and role boundaries')

    // Navigate as a WebView with only its session cookie. Check the first read on every load.
    async function open(page: string, path: string, ready: Locator, id?: string | number, selected = project) {
      // WebPanel loads a new document. From /, a fragment change alone would keep the current document.
      await phone.goto('about:blank')
      const args = new URLSearchParams({ project: selected, page })
      if (id !== undefined) args.set('id', String(id))
      const [first, response] = await Promise.all([
        phone.waitForRequest(r => r.url().startsWith(mobile + '/api/')),
        phone.goto(mobile + '/#mobile?' + args)
      ])
      assert.equal(response?.status(), 200)
      assert.equal(first.headers()['x-figment-project'], selected)
      assert.ok(!(await first.headerValue('authorization')))
      await ready.waitFor()
      assert.equal(phone.url(), mobile + path)
      assert.ok(await phone.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
        document.documentElement.scrollWidth <= innerWidth + 1), page + ' overflows the phone viewport')
      assert.deepEqual(errors, [])
    }
    const heading = (name: string) => phone.locator('main h1').filter({ hasText: name }).first()
    await open('board', '/board', phone.getByText('Main project only'), undefined, 'main')
    const [socket] = await Promise.all([phone.waitForEvent('websocket'), open('board', '/board', heading('Board'))])
    assert.equal(socket.url(), ws)
    assert.equal(await phone.locator('.tcard').count(), 0)
    const changed = socket.waitForEvent('framereceived', { timeout, predicate: frame => {
      const m = JSON.parse(String(frame.payload))
      return m.t === 'changed' && m.what.includes('tasks')
    } })
    const [task] = await Promise.all([request(admin + '/api/tasks', scoped, 'POST', { title: 'Live card' }), changed])
    await phone.locator('.tcard').getByText(task.title, { exact: true }).waitFor()
    assert.equal(await phone.locator('.tcard').count(), 1)
    await phone.reload()
    await phone.locator('.tcard').getByText(task.title, { exact: true }).waitFor()
    console.log('ok non-default Board, real socket update and project persistence')

    await open('task', '/tasks/' + task.id, heading(task.title), task.id)
    const comment = phone.getByLabel('Add a comment')
    await comment.fill('From the WebView')
    await comment.press('Enter')
    await phone.locator('.comment').getByText('From the WebView').waitFor()
    const detail = await request(admin + '/api/tasks/' + task.id, scoped)
    assert.deepEqual(detail.commentList.map((c: { body: string }) => c.body), ['From the WebView'])
    await open('agent', '/team/' + agent.id, heading(agent.name), agent.id)
    await open('threads', '/threads?list', phone.getByLabel('Search sessions'))
    await open('thread', '/threads/' + thread, phone.locator('.talk').getByText('Offline transcript fixture'), thread)
    await open('files', '/files', phone.getByText('smoke.md', { exact: true }))
    await open('task', '/board', heading('Board'), 'invalid')
    for (const [page, name] of Object.entries({
      team: 'My figment crew', comms: 'Comms', workflows: 'Workflows', triggers: 'Standing orders',
      skills: 'Skills', reports: 'Reports', performance: 'Performance', journal: "Captain's log",
      setup: 'Sandbox', projects: 'Projects', settings: 'Settings'
    })) await open(page, '/' + page, heading(name))
    assert.equal(await phone.locator('#phones').count(), 0)
    await open('bridge', '/', heading('Robin'))
    await open('crew', '/team', heading('My figment crew'))
    console.log('ok project pages, detail IDs, transcript snapshot, invalid ID fallback and mobile Settings')

    const [last] = await Promise.all([phone.waitForEvent('websocket'), open('home', '/', heading('Robin'))])
    assert.deepEqual(errors, [])
    const revoke = phones.getByRole('button', { name: 'Revoke', exact: true })
    await revoke.click()
    await desktop.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal((await status()).devices.length, 1)
    await revoke.click()
    assert.ok(!last.isClosed() && native.readyState === WebSocket.OPEN)
    await Promise.all([
      once(native, 'close', { signal: AbortSignal.timeout(timeout) }), last.waitForEvent('close', { timeout }),
      desktop.getByRole('button', { name: 'Revoke access', exact: true }).click()
    ])
    await revoke.waitFor({ state: 'hidden' })
    for (const headers of [auth, web]) await request(mobile + '/api/state', headers, 'GET', undefined, 403)
    assert.deepEqual((await status()).devices, [])
    const second = await request(admin + '/api/mobile/invite', owner, 'POST', {})
    const other = await request(pair, write, 'POST', { code: JSON.parse(second.qr).code, name: 'Other iPhone' })
    await request(mobile + '/api/mobile/self', { ...bearer(other.token), ...write }, 'DELETE', {})
    await request(mobile + '/api/state', bearer(other.token), 'GET', undefined, 403)
    assert.deepEqual((await status()).devices, [])
    console.log('ok cancel, administrator revocation closes both sockets and invalidates both credentials, self-revocation')
  } finally {
    native?.terminate()
    await browser.close()
  }
})
