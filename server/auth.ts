// Who is asking. Three ways in, each on its own host:
//  1. Through the edge: Cloudflare checks the client certificate, then overwrites three headers that say which one it
//     was. The edge token proves the headers came from our rule; the fingerprint must be on our own list.
//  2. On this machine: the local token, for tests and for an SSH tunnel. Off unless its hash is configured.
//  3. On the dedicated mobile origin: a paired device or its short-lived WebView cookie.
import type { IncomingMessage } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { config } from './config.ts'
import * as mobile from './mobile.ts'

const known = (token: string, sha: string) => /^[0-9a-f]{64}$/.test(sha) && !!token && timingSafeEqual(createHash('sha256').update(token).digest(), Buffer.from(sha, 'hex'))
const header = (r: IncomingMessage, k: string) => String(r.headers[k] ?? '')
const cookie = (r: IncomingMessage, k: string) => header(r, 'cookie').split(/;\s*/).find(c => c.startsWith(`${k}=`))?.slice(k.length + 1) ?? ''
/** Any port: an SSH tunnel may use another one on the visitor's side. */
const LOCAL = /^(localhost|127\.0\.0\.1)(:\d+)?$/

export type Who = { name: string; via: 'certificate' | 'local' } | mobile.Access
const hostOf = (r: IncomingMessage) => header(r, 'host').toLowerCase()
export const isMobileHost = (r: IncomingMessage) => hostOf(r) === config.mobile?.host
const proxied = (r: IncomingMessage) => ['cf-ray', 'cf-connecting-ip', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'].some(k => k in r.headers)
export const isLocalHost = (r: IncomingMessage) => !isMobileHost(r) && LOCAL.test(hostOf(r)) && !proxied(r)

/** Shared by HTTP and upgrades, including the routes that run before authentication. */
export function validRequest(r: IncomingMessage) {
  if (r.headersDistinct.host?.length !== 1 || (r.headersDistinct.authorization?.length ?? 0) > 1 || !/^\/(?![\\/])/.test(r.url ?? '')) return false
  if (!isMobileHost(r)) return true
  return !(config.mobile?.protocol === 'http:' && proxied(r)) && !crossSite(r) &&
    (r.headers.origin === undefined || r.headers.origin === config.mobile?.origin)
}

export function identify(r: IncomingMessage): Who | undefined {
  if (isMobileHost(r)) return mobile.identify(r.headers.authorization, cookie(r, mobile.cookieName))
  const host = hostOf(r)
  if (config.hostname && host === config.hostname) {
    if (!known(header(r, `x-${config.wire}-edge`), config.edgeSha) || header(r, `x-${config.wire}-verified`) !== 'true') return
    const print = header(r, `x-${config.wire}-fingerprint`).toLowerCase().replaceAll(':', ''), name = config.certs.get(print)
    if (!name) console.warn(`refused: certificate ${print.slice(0, 16) || '(none)'} is not on the list`)
    return name ? { name, via: 'certificate' } : undefined
  }
  if (!config.localSha || !isLocalHost(r)) return
  const until = visits.get(cookie(r, 'figment_local'))
  if ((until && until > Date.now()) || known(header(r, 'authorization').replace(/^Bearer /, ''), config.localSha)) return { name: 'local', via: 'local' }
}
/** A browser sends the certificate with requests other sites start, so anything that changes state must come from our own pages. */
export function ownPage(r: IncomingMessage, who: Who) {
  const origin = r.headers.origin
  if (who.via === 'mobile') return origin === undefined ? who.bearer : origin === config.mobile?.origin
  if (origin === undefined) return who.via === 'local' && known(/^Bearer (.+)$/.exec(header(r, 'authorization'))?.[1] ?? '', config.localSha)
  const host = hostOf(r)
  return origin === (host === config.hostname ? `https://${host}` : `http://${host}`)
}
/** Requests that other sites start are refused for reading too: they carry the certificate all the same. */
export const crossSite = (r: IncomingMessage) => !['', 'same-origin', 'none'].includes(header(r, 'sec-fetch-site'))
// Cookies reach every port of this machine, so the cookie is a short-lived stand-in for the token.
const visits = new Map<string, number>()
export function localLogin(token: string) {
  if (!known(token, config.localSha)) return
  const id = randomBytes(24).toString('base64url')
  visits.set(id, Date.now() + 12 * 3_600_000)
  return id
}
