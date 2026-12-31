// Keep the real lifetimes. Only this process and its disposable database see the test clock.
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, failures } from './harness.ts'

const dir = mkdtempSync(join(tmpdir(), 'figment-expiry-')), origin = 'https://phone.test'
Object.assign(process.env, { HOME: dir, FIGMENT_DATA: dir, FIGMENT_MOBILE_ORIGIN: origin, FIGMENT_HOSTNAME: 'admin.test', CLOUDFLARE_KEY: 'dummy' })
const realTime = Date.now
try {
  const { mobileOrigin, childEnv } = await import('../server/config.ts')
  check('the tunnel key is absent from implicit and explicit child environments', !process.env.CLOUDFLARE_KEY && !childEnv().CLOUDFLARE_KEY)
  check('empty disables mobile, canonical HTTPS and debug loopback work', !mobileOrigin() && [origin, 'https://phone.test:8443', 'http://localhost:1234', 'http://127.0.0.1:8790'].every(value => mobileOrigin(value)?.origin === value))
  for (const value of ['http://phone.test', 'http://localhost', 'http://localhost.evil:80', 'http://127.0.0.2:443', 'http://127.1:8000', 'http://localhost:0', 'https://admin.test:8443', 'https://dev@phone.test', 'https://*.test', origin + '/', origin + '/..', origin + '?', origin + '#']) {
    let rejected = false
    try { mobileOrigin(value, 'admin.test') } catch { rejected = true }
    check(`refuses invalid origin ${value}`, rejected)
  }

  const mobile = await import('../server/mobile.ts'), { one } = await import('../server/db.ts')
  let now = realTime()
  Date.now = () => now
  const invite = mobile.invite(), name = 'Test phone'
  now = invite.expires
  let refused = false
  try { mobile.pair({ name, code: JSON.parse(invite.qr).code }) } catch (e: any) { refused = e.status === 403 }
  check('an unused invite expires', refused && !mobile.status().devices.length)
  const { code } = JSON.parse(mobile.invite().qr), phone = mobile.pair({ name, code })
  const row = one('select * from mobile_devices where id=?', phone.id)
  check('private database holds the SHA-256 digest alone', (statSync(join(dir, 'figment.db')).mode & 0o777) === 0o600 &&
    row?.token_sha === createHash('sha256').update(phone.token).digest('hex') && ![code, phone.token].some(v => JSON.stringify(row).includes(v)))
  const login = () => mobile.identify('Bearer ' + phone.token, '')
  const session = mobile.session(login()!), cookie = session.cookie.split(';')[0].split('=')[1]
  check('each credential has exactly one role', mobile.identify(undefined, cookie)?.id === phone.id && !mobile.identify('Bearer ' + cookie, '') && !mobile.identify(undefined, phone.token) && !mobile.identify('Bearer ' + code, ''))
  now = session.expires
  check('the session expires while the device is still valid', !mobile.identify(undefined, cookie) && login()?.bearer)
  now = phone.expires - 5000
  check('renewal cannot extend the device lifetime', mobile.session(login()!).expires === phone.expires)
  now = phone.expires
  check('expired devices lose access and leave the active list', !login() && !mobile.status().devices.length)
} finally { Date.now = realTime; rmSync(dir, { recursive: true, force: true }) }
process.exit(failures ? 1 : 0)
