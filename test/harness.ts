// Starts figment on its own data folder, its own Claude folder and the mock API, so a test never touches the real ones.
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import WebSocket from 'ws'
import { startMock } from './mock-api.ts'
export const HOST = 'crew.test', EDGE = 'edge-token-for-tests', CERT = 'aa'.repeat(32), LOCAL = 'local-token-for-tests'
const sha = (t: string) => createHash('sha256').update(t).digest('hex')
/** `old` gives the settings the names from before Figment. */
export async function boot(port: number, keep?: string, old = false, more: Record<string, string> = {}) {
  const dir = keep ?? mkdtempSync(join(tmpdir(), 'figment-test-')), work = join(dir, 'work')
  mkdirSync(join(dir, 'claude'), { recursive: true }); mkdirSync(join(work, 'private'), { recursive: true })
  if (!keep || !execFileSync('ls', ['-A', work]).toString().includes('.git')) {
    writeFileSync(join(work, 'readme.md'), '# Test project\n\nA small folder for tests.\n'); writeFileSync(join(work, '.env'), 'SECRET=1\n'); writeFileSync(join(work, 'private/x.txt'), 'x')
    const git = (...a: string[]) => execFileSync('git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' })
    git('init', '-b', 'main'); git('add', 'readme.md'); git('commit', '-m', 'First commit')
  }
  const mock = await startMock(port + 1)
  const { CLAUDE_CONFIG_DIR: _, ...env } = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|LONEVOYAGER|FIGMENT)/.test(k))) as any
  const said = process.env.TEST_LOG ? openSync(process.env.TEST_LOG, 'a') : 'inherit' // a file, for a test that reads the log
  const p = spawn(process.execPath, ['--no-warnings', join(import.meta.dirname, '../server/main.ts')], { stdio: ['ignore', said, said], env: { ...env, HOME: dir, CLAUDE_CONFIG_DIR: join(dir, 'claude'), ANTHROPIC_BASE_URL: `http://127.0.0.1:${port + 1}`, ANTHROPIC_API_KEY: 'mock-key', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    ...Object.fromEntries(Object.entries({ FIGMENT_PORT: String(port), FIGMENT_DATA: join(dir, 'data'), FIGMENT_ROOTS: work, FIGMENT_HOSTNAME: HOST, FIGMENT_EDGE_SHA256: sha(EDGE), FIGMENT_CERTS: `${CERT}=tester`, FIGMENT_LOCAL_SHA256: sha(LOCAL), FIGMENT_MAX_LIVE: '4', FIGMENT_MAX_TEAM_RUNS: '2', FIGMENT_TEST_BUGS: 'http://127.0.0.1:9/', ...more }).map(([k, v]) => [old ? k.replace('FIGMENT', 'LONEVOYAGER') : k, v])) } })
  const base = `http://127.0.0.1:${port}`
  const api = async (method: string, path: string, body?: any, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${LOCAL}`, 'x-figment': '1', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
    const v: any = await r.json().catch(() => ({}))
    if (!r.ok) throw Object.assign(new Error(v.error), { status: r.status })
    return v
  }
  const until = async <T,>(what: string, f: () => Promise<T | undefined | false>, ms = 25_000): Promise<T> => { const end = Date.now() + ms; for (;;) { const v = await f().catch(() => undefined); if (v) return v as T; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await new Promise(r => setTimeout(r, 120)) } }
  await until('the service to start', async () => (await fetch(base + '/api/agents')).status === 403)
  const cookie = (await fetch(`${base}/local`, { method: 'POST', body: `token=${LOCAL}`, redirect: 'manual' })).headers.get('set-cookie')!.split(';')[0].split('=')[1]
  const watch = async (id: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: `figment_local=${cookie}`, origin: base } }), items = new Map<string, any>()
    const s = { view: undefined as any, items, deltas: 0, close: () => ws.close(), list: () => [...items.values()] }
    ws.on('message', d => { const m = JSON.parse(String(d)); if (m.t === 'snapshot') { m.items.forEach((i: any) => items.set(i.id, i)); s.view = m.view } if (m.t === 'thread') s.view = m.view; if (m.t === 'ops') for (const o of m.ops) { if (o[0] === 'put') items.set(o[1].id, o[1]); else if (o[0] === 'del') items.delete(o[1]); else { s.deltas++; const i = items.get(o[1]); if (i) i.text = (i.text ?? '') + o[2] } } })
    await new Promise(r => ws.on('open', r)); ws.send(JSON.stringify({ t: 'watch', id })); return s
  }
  const turn = async (w: Awaited<ReturnType<typeof watch>>, act: () => Promise<any>) => { const count = () => w.list().filter(i => i.kind === 'result').length, n = count(); await act(); await until('the turn to finish', async () => count() > n && w.view.state === 'ready') }
  return { api, until, watch, turn, cookie, env: { ...env, HOME: dir, CLAUDE_CONFIG_DIR: join(dir, 'claude'), ANTHROPIC_BASE_URL: `http://127.0.0.1:${port + 1}`, ANTHROPIC_API_KEY: 'mock-key', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } as Record<string, string>, base, port, dir, work, mock, crash: async () => { p.kill('SIGKILL'); mock.close(); await new Promise(r => p.on('exit', r)) }, stop: async () => { p.kill('SIGTERM'); mock.close(); await new Promise(r => p.on('exit', r)); if (!keep) rmSync(dir, { recursive: true, force: true }) } }
}
export let failures = 0
export const check = (name: string, ok: unknown, detail?: unknown) => { if (!ok) failures++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail !== undefined ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)?.slice(0, 600)}` : ''}`) }
