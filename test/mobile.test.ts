// Connect to the isolated test server exactly as the tunnel does, preserving the public Host.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import WebSocket from 'ws'
import { boot, CERT, check, EDGE, failures, HOST, LOCAL } from './harness.ts'

const port = 18995, dir = mkdtempSync(join(tmpdir(), 'figment-mobile-'))
const host = 'phone.test', origin = `https://${host}`, local = `127.0.0.1:${port}`, debug = `localhost:${port}`
const mobile = '/api/mobile', invite = mobile + '/invite', pair = mobile + '/pair', session = mobile + '/session', self = mobile + '/self'
const edge = { host: HOST, 'x-figment-edge': EDGE, 'x-figment-verified': 'true', 'x-figment-fingerprint': CERT }
const write = { 'x-figment': '1' }, bearer = (token: string) => ({ host, authorization: `Bearer ${token}` })
type Headers = Record<string, string>
type Reply = { status: number; body: any; cookie: string }
function http(path: string, headers: Headers, method = 'GET', body?: unknown) {
  return new Promise<Reply>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers, method, agent: false }, res => {
      let text = ''
      res.on('data', d => text += d).on('error', reject).on('end', () => {
        resolve({ status: res.statusCode!, body: res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : text, cookie: res.headers['set-cookie']?.[0] ?? '' })
      })
    })
    req.on('error', reject).end(typeof body === 'string' ? body : JSON.stringify(body))
  })
}
const refused = async (...args: Parameters<typeof http>) => { const { status } = await http(...args); return status >= 400 && status < 500 }
const sockets = new Set<WebSocket>()
function ws(headers: Headers) {
  return new Promise<WebSocket | undefined>((resolve, reject) => {
    const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers, handshakeTimeout: 3000 })
    w.on('open', () => { sockets.add(w); resolve(w) })
    w.on('close', () => sockets.delete(w))
    w.on('error', e => e.message.includes('Unexpected server response: 403') ? resolve(undefined) : reject(e))
  })
}
async function serve<T>(url: string, run: (s: Awaited<ReturnType<typeof boot>>) => Promise<T>) {
  const s = await boot(port, dir, false, url ? { FIGMENT_MOBILE_ORIGIN: url } : {})
  try { return await run(s) } finally { for (const w of sockets) w.terminate(); await s.stop() }
}

// boot(..., true) renames every setting. Here only the mobile origin has the new prefix.
async function legacyAdmin() {
  const cwd = join(import.meta.dirname, '..'), sha = (s: string) => createHash('sha256').update(s).digest('hex')
  const legacy = {
    HOME: dir, PATH: process.env.PATH, LONEVOYAGER_PORT: String(port), LONEVOYAGER_HOSTNAME: HOST, LONEVOYAGER_ROOTS: join(dir, 'work'),
    LONEVOYAGER_EDGE_SHA256: sha(EDGE), LONEVOYAGER_CERTS: `${CERT}=tester`, LONEVOYAGER_LOCAL_SHA256: sha(LOCAL),
  }
  const certificate = { host: HOST, 'x-lonevoyager-edge': EDGE, 'x-lonevoyager-verified': 'true', 'x-lonevoyager-fingerprint': CERT }
  for (const value of ['', origin]) {
    const mode = value ? 'enabled' : 'disabled', data = join(dir, 'legacy-' + mode)
    const env = { FIGMENT_MOBILE_ORIGIN: value, ...legacy, LONEVOYAGER_DATA: data, LONEVOYAGER_MOBILE_ORIGIN: 'https://previous.test' }
    const child = spawn(process.execPath, ['--no-warnings', 'server/main.ts'], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'], timeout: 15_000 })
    const exited = once(child, 'exit')
    try {
      let ready = false
      for await (const line of createInterface({ input: child.stdout })) {
        if (line.startsWith('Figment on ')) { ready = line.startsWith(`Figment on 127.0.0.1:${port},`); break }
      }
      check(`mobile ${mode} keeps the legacy port and data folder`, ready && existsSync(join(data, 'figment.db')))
      if (!ready) continue
      const cert = await http(mobile, certificate), token = await http(mobile, { host: local, authorization: 'Bearer ' + LOCAL })
      check(`mobile ${mode} preserves certificate admin and the explicit origin`, cert.status === 200 && cert.body.origin === value)
      check(`mobile ${mode} preserves local admin`, token.status === 200 && token.body.origin === value)
      check(`mobile ${mode} refuses new edge headers and invalid credentials`, await refused(mobile, edge) &&
        await refused(mobile, { ...certificate, 'x-lonevoyager-edge': 'invalid' }) && await refused(mobile, { host: local, authorization: 'Bearer invalid' }))
    } finally { child.kill(); await exited }
  }
  const probe = (extra: Record<string, string>) => spawnSync(process.execPath, ['--input-type=module', '-e',
    "import { config } from './server/config.ts'; console.log(config.wire, config.hostname)"], { cwd, env: { ...legacy, ...extra }, encoding: 'utf8' })
  const collision = probe({ FIGMENT_MOBILE_ORIGIN: 'https://' + HOST })
  check('the legacy admin hostname cannot be the mobile origin', collision.status === 1 && collision.stderr.includes('FIGMENT_MOBILE_ORIGIN requires'))
  const mixed = probe({ FIGMENT_HOSTNAME: 'modern.test', FIGMENT_MOBILE_ORIGIN: origin })
  check('other mixed installations still use modern settings', mixed.status === 0 && mixed.stdout.trim() === 'figment modern.test')
}

try {
  const phone = await serve(origin, async s => {
    const list = (await http(mobile, edge)).body
    check('the certificate sees the dedicated origin and no phones', list.origin === origin && list.devices.length === 0)
    check('a foreign page cannot read management or use a dummy bearer with a certificate', await refused(mobile, { ...edge, origin }) && await refused(invite, { ...edge, ...write, authorization: 'Bearer invalid' }, 'POST', {}))
    check('a proxy cannot use a local Host for login or management', await refused('/local', { host: local, 'x-forwarded-host': host }) && await refused(mobile, { ...bearer(LOCAL), host: local, 'cf-connecting-ip': '::1' }))
    check('invites still require a trusted page and write header', await refused(invite, { ...edge, ...write }, 'POST', {}) && await refused(invite, { ...edge, origin: `https://${HOST}` }, 'POST', {}))
    const qr = (await http(invite, { ...edge, origin: `https://${HOST}`, ...write }, 'POST', {})).body
    const payload = JSON.parse(qr.qr), { code } = payload, body = { code, name: 'First phone' }
    check('the QR has only the version, origin and one short-lived code', Object.keys(payload).sort().join() === 'code,origin,v' && payload.v === 1 && payload.origin === origin && code.length >= 24 && qr.expires > Date.now() && qr.expires <= Date.now() + 10 * 60_000)
    for (const path of ['/', '/assets/app.js', '/avatars/you', '/api/agents', '/api/journal.md', '/api/raw?path=anything']) {
      check(`${path} requires mobile authentication`, (await http(path, { host })).status === 403)
    }
    check('certificate headers and the local token cannot open the mobile host', await refused('/api/agents', { ...edge, host }) && await refused('/api/agents', bearer(LOCAL)))
    check('only the dedicated host accepts the invite', await refused(pair, { ...edge, ...write, origin: `https://${HOST}` }, 'POST', body) && await refused(pair, { ...write, host: 'elsewhere.test', 'x-forwarded-host': host }, 'POST', body))
    check('pairing requires the write header and rejects other origins', await refused(pair, { host }, 'POST', body) && await refused(pair, { host, ...write, origin: origin + '.evil.test' }, 'POST', body))
    check('malformed names and incorrect codes do not pair', await refused(pair, { host, ...write }, 'POST', { code, name: [] }) && await refused(pair, { host, ...write }, 'POST', { ...body, code: (code[0] === 'a' ? 'b' : 'a') + code.slice(1) }))
    const attempts = await Promise.all([1, 2].map(() => http(pair, { host, ...write }, 'POST', body)))
    check('only one copy of a raced invite works', attempts.filter(r => r.status === 200).length === 1 && attempts.some(r => r.status >= 400 && r.status < 500))
    const phone = attempts.find(r => r.status === 200)!.body, auth = bearer(phone.token)
    check('the phone receives its own expiring secret', !!phone.id && phone.token.length >= 24 && phone.token !== code && phone.expires > Date.now())
    const devices = (await s.api('GET', mobile)).devices, d = devices[0]
    check('the local admin sees only device metadata', devices.length === 1 && Object.keys(d).sort().join() === 'created,expires,id,name' && d.id === phone.id && d.name === body.name && d.created <= Date.now() && d.created > Date.now() - 60_000 && d.expires === phone.expires)
    check('bearer opens the API and authorizes native writes', (await http('/api/agents', auth)).status === 200 && (await http('/api/settings', { ...auth, ...write }, 'PUT', {})).status === 200)
    check('a mobile credential cannot open hooks or local login', await refused('/local', auth) && await refused('/hooks/' + 'a'.repeat(24), { ...auth, ...write }, 'POST', {}))
    check('tunnel headers do not replace the actual Host or the credential', (await http('/api/agents', { ...auth, 'cf-ray': 'test', 'x-forwarded-host': local })).status === 200 && await refused('/api/agents', { host, 'x-forwarded-host': local, cookie: `figment_local=${s.cookie}` }))
    check('the device credential cannot open local or certificate hosts', await refused('/api/agents', { ...auth, host: local }) && await refused('/api/agents', { ...auth, host: HOST }))
    check('native writes still reject a foreign Origin or absent write header', await refused(session, { ...auth, ...write, origin: `http://${host}` }, 'POST', {}) && await refused(session, auth, 'POST', {}))
    check('devices cannot list, invite or revoke via admin routes', await refused(mobile, auth) && await refused(invite, { ...auth, ...write }, 'POST', {}) && await refused(`${mobile}/devices/${phone.id}`, { ...auth, ...write }, 'DELETE'))
    return phone
  })

  await serve('https://replacement.test', async () => {
    const auth = { ...bearer(phone.token), host: 'replacement.test' }
    check('a new tunnel origin requires new pairing', await refused('/api/agents', auth) && !await ws(auth))
  })

  await serve(origin, async s => {
    const auth = bearer(phone.token), login = await http(session, { ...auth, ...write }, 'POST', {})
    const cookie = login.cookie.split(';')[0], web = { host, cookie }, page = { ...web, origin }
    check('a persisted phone obtains a short session after restart', login.status === 200 && Object.keys(login.body).join() === 'expires' && login.body.expires > Date.now() && login.body.expires < phone.expires)
    check('the web view gets a separate secure, host-only cookie', cookie.includes('=') && !cookie.includes(phone.token) && ['HttpOnly', 'Secure', 'Path=/', 'SameSite=Strict'].every(a => login.cookie.split(/;\s*/).includes(a)) && !/domain=/i.test(login.cookie))
    check('the web view can load the app and read the API', (!existsSync(join(import.meta.dirname, '../dist/index.html')) || (await http('/', web)).status === 200) && (await http('/api/agents', web)).status === 200)
    check('the cookie cannot renew, unpair or create invites', await refused(session, { ...page, ...write }, 'POST', {}) && await refused(self, { ...page, ...write }, 'DELETE') && await refused(invite, { ...page, ...write }, 'POST', {}))
    check('a bogus bearer cannot bypass the cookie origin check', await refused('/api/settings', { ...web, ...write, authorization: 'Bearer invalid' }, 'PUT', {}))
    check('the cookie needs the exact page origin for writes', (await http('/api/settings', { ...page, ...write }, 'PUT', {})).status === 200 && await refused('/api/settings', { ...web, ...write }, 'PUT', {}) && await refused('/api/settings', { ...web, ...write, origin: origin + ':444' }, 'PUT', {}))
    check('cross-site reads are refused', await refused('/api/agents', { ...web, 'sec-fetch-site': 'cross-site' }))
    check('foreign origins are refused for reads and assets even with a credential', await refused('/', { ...web, origin: 'null' }) && await refused('/api/agents', { ...auth, origin: origin + '/' }))
    check('WS refuses absent credentials and wrong or missing cookie origin', !await ws({ host, origin }) && !await ws({ ...auth, origin: 'https://elsewhere.test' }) && !await ws(web) && !await ws({ ...web, origin: `http://${host}` }))
    const second = JSON.parse((await s.api('POST', invite, {})).qr)
    const other = (await http(pair, { host, ...write, origin }, 'POST', { code: second.code, name: 'Other phone' })).body
    const native = await ws(auth), view = await ws(page), sibling = await ws(bearer(other.token))
    check('native and web view sockets open', !!native && !!view && !!sibling)
    await s.api('DELETE', `${mobile}/devices/${phone.id}`)
    await s.until('both revoked sockets to close', async () => native?.readyState === WebSocket.CLOSED && view?.readyState === WebSocket.CLOSED, 2000)
    check('revocation closes both sockets and leaves the other phone connected', sibling?.readyState === WebSocket.OPEN)
    check('revoked credentials cannot read, reconnect or renew', await refused('/api/agents', auth) && await refused('/api/agents', web) && !await ws(auth) && !await ws(page) && await refused(session, { ...auth, ...write }, 'POST', {}))
    check('unpairing requires a write header', await refused(self, bearer(other.token), 'DELETE'))
    check('the other phone can unpair itself', (await http(self, { ...bearer(other.token), ...write }, 'DELETE')).status === 200)
    await s.until('self-revocation to close the socket', async () => sibling?.readyState === WebSocket.CLOSED, 2000)
    check('neither phone is left', !(await s.api('GET', mobile)).devices.length && await refused('/api/agents', bearer(other.token)))
  })

  await serve('', async s => {
    const list = await s.api('GET', mobile)
    check('mobile is off by default, with no devices left after restart', list.origin === '' && list.devices.length === 0 && await refused(invite, { ...bearer(LOCAL), host: local, ...write }, 'POST', {}))
    check('the former mobile host refuses requests and upgrades', await refused(pair, { host, ...write }, 'POST', {}) && !await ws(bearer(phone.token)))
  })

  await serve(`http://${debug}`, async s => {
    const admin = { ...bearer(LOCAL), host: debug, cookie: `figment_local=${s.cookie}` }
    check('debug mobile host never accepts local credentials', await refused('/', admin) && await refused(mobile, admin) && !await ws({ ...admin, origin: `http://${debug}` }))
    check('local login stays off the debug host', await refused('/local', { host: debug }) && await refused('/local', { host: debug }, 'POST', `token=${LOCAL}`))
    const hook = await s.api('POST', '/api/triggers', { kind: 'webhook', name: 'Test hook', enabled: false, action: { type: 'message', thread: 'unused', text: 'Hi' } })
    const path = '/hooks/' + hook.secret
    check('a real local hook is unreachable on the debug host', (await http(path, { host: local }, 'POST', {})).status === 202 && await refused(path, { host: debug }, 'POST', {}))
    const qr = JSON.parse((await s.api('POST', invite, {})).qr)
    const paired = await http(pair, { host: debug, ...write }, 'POST', { code: qr.code, name: 'Simulator' })
    check('debug pairing still works', qr.origin === `http://${debug}` && paired.status === 200 && (await http('/api/agents', { ...bearer(paired.body.token), host: debug })).status === 200)
    const auth = { ...bearer(paired.body.token), host: debug }
    check('even an authenticated debug phone cannot fire a hook', await refused(path, { ...auth, ...write }, 'POST', {}))
    // Shorten this fixture's lifetime before opening its socket, without a production TTL override.
    const db = new DatabaseSync(join(dir, 'data/figment.db'))
    try { db.prepare('update mobile_devices set expires=? where id=?').run(Date.now() + 1500, paired.body.id) } finally { db.close() }
    const live = await ws(auth)
    check('the device connects before expiry', live?.readyState === WebSocket.OPEN)
    await s.until('an expired socket to close', async () => live?.readyState === WebSocket.CLOSED, 4000)
    check('expiry cuts off HTTP and WS', await refused('/api/agents', auth) && !await ws(auth))
  })
  await legacyAdmin()
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { rmSync(dir, { recursive: true, force: true }) }
process.exit(failures ? 1 : 0)
