import { request } from 'node:http'
import { existsSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { connect } from 'node:net'
import WebSocket from 'ws'
import { boot, check, failures, CERT, EDGE, HOST } from './harness.ts'
const s = await boot(18835), { api, work, port } = s
const raw = (path: string, headers: Record<string, string>, method = 'GET', body = '') => new Promise<{ code: number; text: string }>(ok => { const r = request({ port, host: '127.0.0.1', path, method, headers }, res => { let t = ''; res.on('data', d => t += d); res.on('end', () => ok({ code: res.statusCode!, text: t })) }); r.end(body) })
const ws = (headers: Record<string, string>) => new Promise<boolean>(ok => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers }); w.on('open', () => { w.close(); ok(true) }); w.on('error', () => ok(false)) })
const edge = { host: HOST, 'x-figment-edge': EDGE, 'x-figment-verified': 'true', 'x-figment-fingerprint': CERT }, own = { origin: `https://${HOST}`, 'x-figment': '1' }
const code = async (path: string, h: Record<string, string>, m?: string, b?: string) => (await raw(path, h, m, b)).code
try {
  check('my certificate gets in', await code('/api/agents', edge) === 200)
  for (const [name, h] of Object.entries({
    'no headers': { host: HOST }, 'no edge token': { ...edge, 'x-figment-edge': '' }, 'a wrong edge token': { ...edge, 'x-figment-edge': 'x' }, 'an unverified certificate': { ...edge, 'x-figment-verified': 'false' },
    'another valid certificate': { ...edge, 'x-figment-fingerprint': 'bb'.repeat(32) }, 'an unknown host': { ...edge, host: 'evil.test' }, 'the local token through the edge': { host: HOST, authorization: 'Bearer local-token-for-tests' },
    'a local host name with edge headers': { host: `localhost:${port}`, 'cf-ray': 'x', authorization: 'Bearer local-token-for-tests' }, 'no token on this machine': { host: `localhost:${port}` },
  })) check(`refused: ${name}`, await code('/api/agents', h as any) === 403 && await code('/', h as any) === 403)
  check('refused: a change started by another site', await code('/api/settings', { ...edge, origin: 'https://evil.test', 'x-figment': '1' }, 'PUT', '{}') === 403)
  check('refused: a change without an origin', await code('/api/settings', { ...edge, 'x-figment': '1' }, 'PUT', '{}') === 403)
  check('refused: a plain form post', await code('/api/settings', { ...edge, origin: `https://${HOST}` }, 'PUT', '{}') === 403)
  check('a change from the site itself works', await code('/api/settings', { ...edge, ...own }, 'PUT', '{}') === 200)
  check('live updates: own page', await ws({ ...edge, origin: `https://${HOST}` }))
  check('refused: live updates from another site', !await ws({ ...edge, origin: 'https://evil.test' }))
  check('refused: live updates without a certificate', !await ws({ host: HOST, origin: `https://${HOST}` }))
  check('refused: hooks through the edge', await code('/hooks/' + 'a'.repeat(24), { ...edge, ...own }, 'POST', '{}') !== 202)
  check('refused: a page on this port of the visitor\'s own machine', !await ws({ ...edge, origin: `http://localhost:${port}` }))
  check('refused: reads that another site starts', await code('/api/agents', { ...edge, 'sec-fetch-site': 'cross-site' }) === 403)
  // One malformed request or oversized message must not end the service.
  await new Promise<void>(ok => { const c = connect(port, '127.0.0.1', () => c.write(`GET // HTTP/1.1\r\nHost: ${HOST}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`)); c.on('close', () => ok()); c.on('error', () => ok()); setTimeout(() => { c.destroy(); ok() }, 1500) })
  await new Promise<void>(ok => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: `figment_local=${s.cookie}`, origin: s.base } }); w.on('open', () => w.send('x'.repeat(9_000_000))); w.on('close', () => ok()); w.on('error', () => ok()) })
  check('it survives a malformed upgrade and an oversized message', await code('/api/agents', edge) === 200)
  check('the cookie is not the token', s.cookie !== 'local-token-for-tests' && s.cookie.length > 20)
  symlinkSync('/etc', `${work}/link`); symlinkSync('/tmp/figment-escape', `${work}/dangling`); execFileSync('mkfifo', [`${work}/pipe`])
  const no = async (p: string) => api('GET', `/api/file?path=${encodeURIComponent(p)}`).then(() => false, (e: any) => e.status === 403)
  for (const p of ['/etc/passwd', `${work}/../../etc/passwd`, `${work}/link/passwd`, `${work}/.env`, `${work}/private/x.txt`, `${s.dir}/data/figment.db`]) check(`file refused: ${p.replace(s.dir, '…')}`, await no(p))
  check('a normal file opens', (await api('GET', `/api/file?path=${work}/readme.md`)).text.startsWith('# Test'))
  check('writing outside is refused', await api('PUT', '/api/file', { path: '/tmp/figment-escape', text: 'x' }).then(() => false, (e: any) => e.status === 403))
  const refused = (m: string, p: string, b?: any) => api(m, p, b).then(() => false, (e: any) => e.status >= 400 && e.status < 500)
  check('writing through a dangling link is refused', await refused('PUT', '/api/file', { path: `${work}/dangling`, text: 'x' }) && !existsSync('/tmp/figment-escape'))
  check('a pipe does not hang the service', await refused('GET', `/api/file?path=${work}/pipe`) && await refused('GET', `/api/raw?path=${work}/pipe`))
  writeFileSync(`${work}/tracked.env`, 'KEY=1\n'); execFileSync('git', ['-C', work, 'add', '-f', 'tracked.env'])
  check('a diff cannot show a secret file', await refused('GET', `/api/diff?cwd=${work}&path=.`) && await refused('GET', `/api/diff?cwd=${work}&path=tracked.env`))
  check('agents, tasks and triggers stay inside the folders', await refused('POST', '/api/agents', { name: 'x', cwd: '/etc' }) && await refused('POST', '/api/tasks', { title: 'x', cwd: '/etc' }) && await refused('POST', '/api/triggers', { name: 'x', kind: 'git', spec: { path: work, branch: '--output=/tmp/x' }, action: { type: 'message', thread: 'x', text: 'x' } }))
  const term = await api('POST', '/api/terms', { cwd: work })
  const out = await new Promise<string>(ok => { let t = ''; const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: `figment_local=${s.cookie}`, origin: s.base } }); w.on('open', () => { w.send(JSON.stringify({ t: 'term', id: term.id })); setTimeout(() => w.send(JSON.stringify({ t: 'type', id: term.id, d: 'echo secrets-$(env | grep -c FIGMENT_)-end\r' })), 600) }); w.on('message', d => { const m = JSON.parse(String(d)); if (m.t === 'term') t += m.d; if (/secrets-\d+-end/.test(t)) { w.close(); ok(t) } }); setTimeout(() => ok(t), 6000) })
  check('the terminal works and holds none of the service\'s secrets', out.includes('secrets-0-end'), out.slice(-300))
  // An installation from before the name Figment: its settings, headers and database go on working, and nothing new gets in instead.
  const dir = mkdtempSync('/tmp/figment-old-'), was = await boot(18837, dir, true)
  try {
    const old = (h: any) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.replace('x-figment-', 'x-lonevoyager-'), v])) as Record<string, string>, ask = (h: any) => new Promise<number>(ok => request({ port: 18837, host: '127.0.0.1', path: '/api/agents', headers: h }, r => { r.resume(); ok(r.statusCode!) }).end())
    check('an older installation lets its certificate in', await ask(old(edge)) === 200); check('refused there: a wrong token, and headers its edge does not set', await ask(old({ ...edge, 'x-figment-edge': 'x' })) === 403 && await ask(edge) === 403 && await ask({ ...edge, 'x-lonevoyager-edge': EDGE }) === 403)
    await was.api('POST', '/api/agents', { name: 'Kept', cwd: was.work })
  } finally { await was.stop() }
  for (const end of ['', '-wal', '-shm']) if (existsSync(`${dir}/data/figment.db${end}`)) renameSync(`${dir}/data/figment.db${end}`, `${dir}/data/lonevoyager.db${end}`)
  const then = await boot(18837, dir, true)
  try { check('it keeps its database', (await then.api('GET', '/api/agents'))[0]?.name === 'Kept' && !existsSync(`${dir}/data/figment.db`)) } finally { await then.stop(); rmSync(dir, { recursive: true, force: true }) }
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
