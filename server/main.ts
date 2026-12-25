import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { extname, join, normalize } from 'node:path'
import { cpus, loadavg, totalmem, hostname, userInfo } from 'node:os'
import { createHash, randomBytes } from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'
import { childEnv, config } from './config.ts'
import { all, one, run, setSetting, setting } from './db.ts'
import { bus, changed } from './bus.ts'
import * as auth from './auth.ts'
import * as T from './threads.ts'
import * as team from './team.ts'
import { clearUp } from './processes.ts'
import * as trig from './triggers.ts'
import * as files from './files.ts'
import * as term from './term.ts'
import * as stats from './stats.ts'
import * as attention from './attention.ts'
import * as journal from './journal.ts'
import * as branches from './branches.ts'
import * as faces from './faces.ts'
import { subagent, readBack, fileOf, Items } from './transcripts.ts'

const { Problem } = T
const claude = config.claudePath
// With no way in configured, this is somebody trying it out: open it on this machine with a token for this run.
const trial = !config.hostname && !config.localSha ? randomBytes(18).toString('base64url') : ''
if (trial) config.localSha = createHash('sha256').update(trial).digest('hex')

// ---------------------------------------------------------------- account
let account: { at: number; value: any } = { at: 0, value: null }
function readAccount(force = false): Promise<any> {
  if (!force && Date.now() - account.at < 60_000) return Promise.resolve(account.value)
  return new Promise(done => execFile(claude, ['auth', 'status'], { env: childEnv(), timeout: 20_000 }, (_e, out) => {
    let v: any = {}
    try { v = JSON.parse(out) } catch { /* older CLI */ }
    account = { at: Date.now(), value: { signedIn: !!v.loggedIn, method: v.authMethod ?? 'none', email: v.email ?? null, plan: v.subscriptionType ?? null, ends: v.loginExpiresAt ?? null } }
    done(account.value)
  }))
}

// ---------------------------------------------------------------- routes
type Ctx = { q: URLSearchParams; body: any; p: string[]; who: auth.Who }
type Handler = (c: Ctx) => unknown
const routes: { method: string; match: RegExp; run: Handler }[] = []
const on = (method: string, path: string, h: Handler) => routes.push({ method, match: new RegExp(`^${path.replace(/:n/g, '(\\d+)').replace(/:id/g, '([\\w-]+)')}$`), run: h })
const need = (v: string | null, what: string) => { if (!v) throw new Problem(`Missing ${what}.`); return v }

on('GET', '/api/state', async c => ({
  who: c.who, account: await readAccount(), limits: setting('limits', {}), paused: setting('paused', false), mission: setting('mission', ''), dayLimit: team.dayLimit(), automatic: team.automaticToday(), timezone: config.timezone,
  models: T.models(), modes: T.MODES, efforts: T.EFFORTS, roots: files.rootList(), cwd: config.defaultCwd, asks: T.pendingAsks(), live: team.liveRuns(), spend: stats.spend(),
  slots: { used: T.liveThreads().length, ...T.capacity(), working: team.liveRuns().length, low: T.lowMemory(), chosen: { max: setting('max_live', 0), crew: setting('max_crew', 0) } }, port: config.port, title: config.title, host: { name: hostname(), user: userInfo().username, load: loadavg()[0] / cpus().length, memory: 1 - T.freeMemory() / totalmem() },
  folders: [...new Set(T.listThreads().map(t => t.cwd).filter(Boolean))].slice(0, 30),
}))
on('POST', '/api/account/check', () => readAccount(true).then(v => { changed('account'); return v }))
on('POST', '/api/account/signin', () => term.open(config.defaultCwd, 'Sign in to Claude', `${claude} auth login --console`))
on('PUT', '/api/settings', c => { for (const k of ['max_live', 'max_crew']) if (c.body[k] !== undefined) { setSetting(k, Math.min(100, Math.max(0, Math.floor(Number(c.body[k])) || 0))); changed('settings'); void team.dispatch() } if (c.body.paused !== undefined) team.setPaused(!!c.body.paused); if (c.body.day_limit !== undefined) { setSetting('day_limit', Math.max(0, Number(c.body.day_limit) || 0)); changed('settings') } if (c.body.trust) { T.trust(files.allowed(String(c.body.trust))); changed('settings') } if (c.body.mission !== undefined) { setSetting('mission', String(c.body.mission).slice(0, 4000)); changed('settings') } return {} })

on('GET', '/api/threads', () => T.listThreads())
on('POST', '/api/threads', async c => { const t = await T.startThread({ ...pickStart(c.body), human: true, cwd: files.allowed(c.body.cwd || config.defaultCwd) }); return { id: t.id } })
const pickStart = (b: any) => ({ prompt: String(b.prompt ?? ''), images: b.images ?? [], model: b.model, effort: b.effort, mode: T.MODES.includes(b.mode) ? b.mode : 'default', title: b.title })
on('GET', '/api/threads/:id/earlier', c => {
  const file = fileOf(c.p[0]); if (!file) return { items: [], start: 0 }
  const r = readBack(file, Number(c.q.get('before'))), items = new Items(); r.items.forEach(i => items.put(i))
  return { items: items.list, start: r.start }
})
on('GET', '/api/threads/:id/subagent/:id', c => subagent(c.p[0], c.p[1]))
on('POST', '/api/threads/:id/send', c => T.thread(c.p[0]).send(String(c.body.text ?? ''), c.body.images ?? [], c.body.how, { human: true }))
on('POST', '/api/threads/:id/stop', c => T.thread(c.p[0]).stop())
on('POST', '/api/threads/:id/close', c => T.thread(c.p[0]).close())
on('POST', '/api/threads/:id/configure', c => T.thread(c.p[0]).configure(c.body))
on('POST', '/api/threads/:id/asks/:id', c => T.thread(c.p[0]).answer(c.p[1], c.body))
on('POST', '/api/threads/:id/fork', async c => ({ id: await branches.fork(c.p[0], c.body.upTo) }))
on('POST', '/api/threads/:id/side', async c => ({ id: await branches.side(c.p[0], String(c.body.text ?? ''), c.body.images ?? [], c.body.upTo) }))
on('POST', '/api/threads/:id/back', c => branches.bringBack(c.p[0], c.body.how === 'summary' ? 'summary' : 'answer'))
on('POST', '/api/threads/:id/discard', c => branches.discard(c.p[0]))
on('POST', '/api/threads/:id/takeover', c => T.takeOver(c.p[0]))
on('POST', '/api/threads/:id/rename', c => T.rename(c.p[0], String(c.body.title ?? '')))
on('POST', '/api/threads/:id/mark', c => T.mark(c.p[0], Object.fromEntries(['pinned', 'archived', 'unread'].filter(k => typeof c.body[k] === 'boolean').map(k => [k, c.body[k]]))))
on('POST', '/api/threads/:id/rewind', async c => { const t = T.thread(c.p[0]); if (!t.q) throw new Problem('Files can be rewound only while the session is running here.'); return t.q.rewindFiles(c.body.message, { dryRun: !!c.body.dry }) })
on('POST', '/api/threads/:id/background/:id/stop', c => T.thread(c.p[0]).q?.stopTask(c.p[1]))
on('GET', '/api/commands', c => T.commands(c.q.get('cwd') ?? ''))
on('PUT', '/api/queue/:n', c => { run('update queue set text=? where id=?', String(c.body.text ?? ''), Number(c.p[0])); poke(c.body.thread) })
on('DELETE', '/api/queue/:n', c => { const r = one('select thread_id from queue where id=?', Number(c.p[0])); run('delete from queue where id=?', Number(c.p[0])); if (r) poke(r.thread_id) })
const poke = (id: string) => { try { T.thread(id).emit('state') } catch { /* gone */ } }

on('GET', '/api/attention', () => attention.queue())
on('POST', '/api/attend', () => journal.attend())
on('GET', '/api/briefing', () => journal.briefing())
on('GET', '/api/journal', c => journal.pages(c.q.get('before') ?? undefined))
on('POST', '/api/journal/write', () => { const why = journal.keepLog('you'); if (why) throw new Problem(why, 409) })
on('POST', '/api/attention/read', c => attention.markRead((c.body.keys ?? []).map(String), !!c.body.unread))
on('POST', '/api/attention/snooze', c => attention.snooze(String(c.body.key), Number(c.body.minutes) || 60))
on('POST', '/api/attention/caught-up', () => attention.caughtUp())
on('GET', '/api/agents', () => team.agents())
on('POST', '/api/agents', c => team.saveAgent(undefined, c.body))
on('PUT', '/api/agents/:id', c => team.saveAgent(c.p[0], c.body))
on('POST', '/api/agents/:id/checkin', c => team.createCheckin(c.p[0], c.body.note ?? ''))
on('GET', '/api/moods', () => faces.moods())
on('GET', '/api/avatars', () => faces.faces())
on('POST', '/api/avatars', c => faces.saveFace(undefined, c.body))
on('PUT', '/api/avatars/:id', c => faces.saveFace(c.p[0], c.body))
on('DELETE', '/api/avatars/:id', c => faces.dropFace(c.p[0]))
on('GET', '/api/tasks', () => team.tasks(`t.status not in ('done','canceled') or t.updated_at > ?`, Date.now() - 14 * 86_400_000))
on('POST', '/api/tasks', c => team.createTask(c.body))
on('GET', '/api/tasks/:n', c => team.taskPage(Number(c.p[0])))
on('PUT', '/api/tasks/:n', c => team.updateTask(Number(c.p[0]), c.body))
on('DELETE', '/api/tasks/:n', c => team.deleteTask(Number(c.p[0])))
on('POST', '/api/tasks/:n/comment', c => { team.comment(Number(c.p[0]), 'you', String(c.body.body ?? '')) })
on('POST', '/api/tasks/:n/review', c => team.review(Number(c.p[0]), c.body.verdict === 'accept' ? 'accept' : 'reject', c.body.note ?? ''))
on('GET', '/api/runs', c => all(`select r.*, t.title, t.kind from runs r join tasks t on t.id=r.task_id where (? is null or r.agent_id=?) order by r.id desc limit 100`, c.q.get('agent'), c.q.get('agent')))
on('POST', '/api/runs/:n/rate', c => team.rate(Number(c.p[0]), Number(c.body.rating)))
on('GET', '/api/reports', () => all('select id, run_id, task_id, agent_id, title, kind, metrics, created_at, read_at, substr(body,1,280) excerpt from reports order by id desc limit 300').map(r => ({ ...r, metrics: JSON.parse(r.metrics) })))
on('GET', '/api/reports/:n', c => { const r = one('select * from reports where id=?', Number(c.p[0])); if (!r) throw new Problem('That report does not exist.', 404); return { ...r, metrics: JSON.parse(r.metrics) } })
on('DELETE', '/api/reports/:n', c => { run('delete from reports where id=?', Number(c.p[0])); changed('reports') })
on('GET', '/api/triggers', () => trig.triggers())
on('POST', '/api/triggers', c => trig.saveTrigger(undefined, c.body))
on('PUT', '/api/triggers/:id', c => trig.saveTrigger(c.p[0], c.body))
on('DELETE', '/api/triggers/:id', c => trig.deleteTrigger(c.p[0]))
on('POST', '/api/triggers/:id/fire', c => { trig.fire(c.p[0], { title: 'Run by hand' }, true); return trig.triggerById(c.p[0]) })
on('GET', '/api/events', c => all(`select * from events where type not like 'hook.%' and id < ? order by id desc limit ?`, Number(c.q.get('before') ?? Number.MAX_SAFE_INTEGER), Math.min(200, Number(c.q.get('limit') ?? 60))).map(e => ({ ...e, payload: JSON.parse(e.payload) })))
on('GET', '/api/performance', c => stats.performance(Math.min(90, Math.max(7, Number(c.q.get('days') ?? 30)))))
on('GET', '/api/timeline', c => stats.timeline(Number(c.q.get('from')), Number(c.q.get('to'))))

on('GET', '/api/trust', c => T.trustOf(files.allowed(need(c.q.get('cwd'), 'folder'))))
on('GET', '/api/files', c => files.list(c.q.get('path') || config.defaultCwd))
on('GET', '/api/file', c => files.read(need(c.q.get('path'), 'path')))
on('PUT', '/api/file', c => files.write(need(c.body.path, 'path'), String(c.body.text ?? ''), c.body.mtime))
on('GET', '/api/find', c => files.find(need(c.q.get('cwd'), 'folder'), c.q.get('q') ?? ''))
on('GET', '/api/grep', c => files.grep(need(c.q.get('cwd'), 'folder'), c.q.get('q') ?? ''))
on('GET', '/api/git', c => files.status(need(c.q.get('cwd'), 'folder')))
on('GET', '/api/diff', async c => ({ text: await files.diff(need(c.q.get('cwd'), 'folder'), c.q.get('path') ?? undefined) }))
on('GET', '/api/worktrees', c => files.branches(need(c.q.get('cwd'), 'folder')))
on('POST', '/api/worktrees', c => files.addWorktree(c.body.cwd, String(c.body.name ?? '')))
on('GET', '/api/terms', () => term.list())
on('POST', '/api/terms', c => term.open(c.body.cwd ? files.allowed(c.body.cwd) : config.defaultCwd, c.body.title))
on('DELETE', '/api/terms/:id', c => term.close(c.p[0]))

// ---------------------------------------------------------------- http
const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
}
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp' }
const dist = join(import.meta.dirname, '../dist')
const send = (res: ServerResponse, code: number, body: unknown) => { res.writeHead(code, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body ?? {})) }
async function readText(req: IncomingMessage, max: number) {
  const parts: Buffer[] = []; let n = 0
  for await (const c of req) { n += c.length; if (n > max) throw new Problem('That is too large to send.', 413); parts.push(c) }
  return Buffer.concat(parts).toString('utf8')
}
async function readBody(req: IncomingMessage, max = 25_000_000) {
  const text = await readText(req, max)
  if (!text) return {}
  try { return JSON.parse(text) } catch { throw new Problem('The request is not valid JSON.') }
}
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://x'), path = url.pathname
    // Hook calls come from this machine and carry their own secret in the path.
    const h = /^\/hooks\/([\w-]{20,})$/.exec(path)
    if (h && req.method === 'POST' && auth.isLocalHost(req)) { trig.hook(h[1], await readBody(req, 200_000)); return send(res, 202, { accepted: true }) }
    if (path === '/local' && config.localSha && auth.isLocalHost(req)) {
      if (req.method !== 'POST') { res.writeHead(200, { ...HEADERS, 'content-type': TYPES['.html'] }); return res.end('<title>Figment</title><h1>Figment</h1><p>They were once imaginary. You need a token to meet them.</p><form method="post"><label>Local token <input name="token" type="password" autofocus></label> <button>Open</button></form>') }
      const visit = auth.localLogin(new URLSearchParams(await readText(req, 2000)).get('token') ?? '')
      if (!visit) return send(res, 403, { error: 'Wrong token.' })
      res.writeHead(303, { 'set-cookie': `figment_local=${visit}; HttpOnly; SameSite=Strict; Path=/`, location: '/' }); return res.end()
    }
    const who = auth.identify(req)
    if (!who) return send(res, 403, { error: 'A client certificate on the access list is needed.' })
    if (path.startsWith('/api/') && auth.crossSite(req)) return send(res, 403, { error: 'This request did not come from the site itself.' })
    if (path === '/api/raw') { const f = files.raw(need(url.searchParams.get('path'), 'path')); res.writeHead(200, { ...HEADERS, 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` }); return res.end(f.body) }
    if (path === '/api/journal.md') { res.writeHead(200, { ...HEADERS, 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'attachment; filename="captains-log.md"' }); return res.end(journal.markdown()) }
    if (path.startsWith('/api/')) {
      if (req.method !== 'GET' && (!auth.ownPage(req) || req.headers['x-figment'] !== '1')) return send(res, 403, { error: 'This request did not come from the site itself.' })
      for (const r of routes) {
        const m = r.method === req.method && r.match.exec(path)
        if (m) return send(res, 200, await r.run({ q: url.searchParams, body: req.method === 'GET' ? {} : await readBody(req), p: m.slice(1), who }))
      }
      return send(res, 404, { error: 'No such address.' })
    }
    const face = /^\/avatars\/([a-z0-9-]+)\/([a-z]+)$/.exec(path)
    if (face) {
      const f = faces.picture(face[1], face[2]); if (!f) return send(res, 404, { error: 'No such picture.' })
      // An SVG opened by itself is a page of its own: it may run nothing and load nothing.
      res.writeHead(200, { ...HEADERS, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox", 'content-type': f.type, 'cache-control': url.searchParams.has('v') ? 'private, max-age=31536000, immutable' : 'no-cache' }); return res.end(f.body)
    }
    const file = join(dist, normalize(path)), hit = file.startsWith(dist + '/') && existsSync(file) && statSync(file).isFile() ? file : join(dist, 'index.html')
    if (!existsSync(hit)) return send(res, 503, { error: 'The pages have not been built.' })
    res.writeHead(200, { ...HEADERS, 'content-type': TYPES[extname(hit)] ?? 'application/octet-stream', 'cache-control': path.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache' })
    createReadStream(hit).on('error', () => res.destroy()).pipe(res)
  } catch (e: any) {
    const code = e instanceof Problem ? e.status : 500
    if (code === 500) console.error(e)
    if (!res.headersSent) send(res, code, { error: code === 500 ? `Something went wrong: ${e.message}` : e.message })
    else res.end()
  }
})

// ---------------------------------------------------------------- live updates
const wss = new WebSocketServer({ noServer: true, maxPayload: 8_000_000, perMessageDeflate: { threshold: 2048 } })
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy())
  try {
    if (req.url !== '/ws' || !auth.identify(req) || !auth.ownPage(req)) return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    wss.handleUpgrade(req, socket, head, ws => connect(ws))
  } catch { socket.destroy() }
})
const say = (ws: WebSocket, m: unknown) => { if (ws.readyState === 1 && ws.bufferedAmount < 30_000_000) ws.send(JSON.stringify(m)) }
bus.on('changed', what => { for (const ws of wss.clients) say(ws, { t: 'changed', what }) })
bus.on('event', e => { if (!e.type.startsWith('hook.')) for (const ws of wss.clients) say(ws, { t: 'event', e }) })

function connect(ws: WebSocket) {
  const watching = new Map<string, () => void>(), terms = new Map<string, () => void>()
  let alive = true
  ws.on('error', () => ws.terminate()) // a message that is too large, a broken frame
  ws.on('pong', () => { alive = true })
  const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping() }, 30_000)
  ws.on('message', raw => {
    let m: any
    try { m = JSON.parse(String(raw)) } catch { return }
    try {
      if (m.t === 'watch' && !watching.has(m.id)) {
        const t = T.thread(m.id); t.load(); t.viewers++; t.follow()
        run('update threads set unread=0 where id=? and unread=1', m.id)
        const ops = (o: T.Op[]) => say(ws, { t: 'ops', id: m.id, ops: o }), state = () => say(ws, { t: 'thread', id: m.id, view: t.view() })
        t.on('ops', ops); t.on('state', state)
        watching.set(m.id, () => { t.off('ops', ops); t.off('state', state); if (!--t.viewers) t.unfollow() })
        say(ws, { t: 'snapshot', id: m.id, items: t.items.list.slice(-400), start: t.start, view: t.view() })
      } else if (m.t === 'unwatch') { watching.get(m.id)?.(); watching.delete(m.id) }
      else if (m.t === 'term' && !terms.has(m.id)) {
        const t = term.get(m.id); if (!t) return say(ws, { t: 'term', id: m.id, d: '[This terminal is closed]\r\n' })
        const l = (d: string) => say(ws, { t: 'term', id: m.id, d })
        t.listeners.add(l); terms.set(m.id, () => t.listeners.delete(l)); say(ws, { t: 'term', id: m.id, d: t.back, first: true })
      } else if (m.t === 'unterm') { terms.get(m.id)?.(); terms.delete(m.id) }
      else if (m.t === 'type') term.get(m.id)?.p.write(String(m.d))
      else if (m.t === 'size') term.get(m.id)?.p.resize(Math.max(20, m.cols | 0), Math.max(5, m.rows | 0))
    } catch (e: any) { say(ws, { t: 'problem', id: m.id, error: e.message }) }
  })
  ws.on('close', () => { clearInterval(beat); for (const f of [...watching.values(), ...terms.values()]) f() })
}

await clearUp()
faces.castCrew(); attention.startAttention(); T.watchSessions(); team.startTeam(); trig.startTriggers()
server.listen(config.port, '127.0.0.1', () => {
  console.log(`Figment on 127.0.0.1:${config.port}, folders ${files.rootList().join(', ')}`)
  if (trial) console.log(`\n  Open   http://localhost:${config.port}/local\n  Token  ${trial}\n`)
})
let stopping = false
const stop = async () => { if (stopping) return; stopping = true; setTimeout(() => process.exit(0), 12_000); const gone = T.leave(); team.leave(); term.closeAll(); server.close(); await gone; process.exit(0) }
process.on('SIGTERM', stop); process.on('SIGINT', stop)
process.on('unhandledRejection', e => console.error('unhandled', e))
