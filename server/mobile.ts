import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { WebSocket } from 'ws'
import { config } from './config.ts'
import { all, one, run } from './db.ts'
import { changed } from './bus.ts'
import { Problem } from './threads.ts'

const origin = config.mobile?.origin ?? ''
const secret = () => randomBytes(32).toString('base64url')
const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const invites = new Map<string, number>()
const sessions = new Map<string, { id: string; expires: number }>()
export const cookieName = '__Host-figment_mobile'
type Device = { id: string; name: string; created: number; expires: number }
export type Access = { via: 'mobile'; name: string; id: string; expires: number; bearer: boolean }

export function status() {
  // Admins can still revoke previous pairings after changing or disabling the origin.
  return { origin, devices: all<Device>('select id, name, created, expires from mobile_devices where expires > ? order by created desc', Date.now()) }
}

export function invite() {
  if (!origin) throw new Problem('Mobile access is disabled.', 409)
  const now = Date.now(), expires = now + 5 * 60_000, code = secret()
  for (const [key, until] of invites) if (until <= now) invites.delete(key)
  invites.set(sha(code), expires)
  return { qr: JSON.stringify({ v: 1, origin, code }), expires }
}

export function pair(body: unknown) {
  if (!body || typeof body !== 'object' || !('name' in body) || typeof body.name !== 'string' ||
    !body.name.trim() || body.name.length > 80 || /[\p{Cc}\p{Bidi_Control}]/u.test(body.name)) throw new Problem('Give the device a short name.')
  if (!('code' in body) || typeof body.code !== 'string') throw new Problem('Missing pairing code.')
  // Consume synchronously, before issuing a credential. Even concurrent scans can only pair once.
  const key = sha(body.code), until = invites.get(key), created = Date.now()
  if (!origin || !until || until <= created) throw new Problem('Invalid or expired pairing code.', 403)
  invites.delete(key)
  const token = secret(), id = randomUUID(), expires = created + 90 * 86_400_000
  run('delete from mobile_devices where expires <= ?', created)
  run('insert into mobile_devices(id,name,origin,token_sha,created,expires) values(?,?,?,?,?,?)', id, body.name.trim(), origin, sha(token), created, expires)
  changed('mobile')
  return { id, token, expires }
}

/** An explicit Authorization header always wins, even when invalid. A cookie can never act as a bearer. */
export function identify(authorization: string | undefined, cookie: string): Access | undefined {
  if (!origin) return
  const now = Date.now()
  let device: Pick<Device, 'id' | 'name' | 'expires'> | undefined
  if (authorization !== undefined) {
    const match = /^Bearer ([\w-]{43})$/.exec(authorization)
    if (!match) return
    device = one('select id,name,expires from mobile_devices where origin=? and token_sha=?', origin, sha(match[1]))
  } else {
    const session = cookie && sessions.get(sha(cookie))
    if (!session || session.expires <= now) return
    device = one('select id,name,expires from mobile_devices where origin=? and id=?', origin, session.id)
    if (device) device.expires = Math.min(device.expires, session.expires)
  }
  if (!device || device.expires <= now) return
  return { via: 'mobile', ...device, bearer: authorization !== undefined }
}

export function session(access: Access) {
  const now = Date.now(), expires = Math.min(now + 15 * 60_000, access.expires), token = secret()
  for (const [key, s] of sessions) if (s.expires <= now) sessions.delete(key)
  sessions.set(sha(token), { id: access.id, expires })
  const cookie = `${cookieName}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${Math.floor((expires - now) / 1000)}`
  return { cookie, expires }
}

const sockets = new Map<WebSocket, string>()
export function track(ws: WebSocket, access: Access) {
  sockets.set(ws, access.id)
  // Device lifetimes can exceed Node's maximum timer delay.
  let timer: NodeJS.Timeout
  const expire = () => {
    const left = access.expires - Date.now()
    if (left <= 0) return ws.terminate()
    timer = setTimeout(expire, Math.min(left, 86_400_000))
  }
  ws.once('close', () => { clearTimeout(timer); sockets.delete(ws) })
  expire()
}

export function revoke(id: string) {
  if (!run('delete from mobile_devices where id=?', id).changes) throw new Problem('No such device.', 404)
  for (const [key, s] of sessions) if (s.id === id) sessions.delete(key)
  for (const [ws, device] of sockets) if (device === id) ws.terminate()
  changed('mobile')
}
