// Stands between Figment and the real codex and answers what is about the account with made-up words, so that signing in can
// be tried without one. What it says is read from files: `login` (out, in, key), `done` (yes, no) ends a sign-in, `used` is the percentage.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
export const CODE = 'MADE-UP7', MAIL = 'made-up@example.test', TOKEN = 'made-up-token-of-the-login'

/** Writes the program into a folder of its own and returns where it is and how to tell it what to say. */
export function mockLogin(dir: string, home: string) {
  const at = join(dir, 'login'); mkdirSync(at, { recursive: true }); mkdirSync(home, { recursive: true, mode: 0o700 }); const program = join(at, 'codex.mjs')
  const set = (name: 'login' | 'done' | 'used', v: string) => writeFileSync(join(at, name), v); set('login', 'out'); set('used', '42')
  writeFileSync(program, `#!${process.execPath}
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
const at = ${JSON.stringify(at)}, auth = ${JSON.stringify(join(home, 'auth.json'))}, get = n => existsSync(at + '/' + n) ? readFileSync(at + '/' + n, 'utf8') : ''
const p = spawn('codex', process.argv.slice(2), { stdio: ['pipe', 'pipe', 'inherit'] }), say = m => process.stdout.write(JSON.stringify(m) + '\\n')
const lines = (from, f) => { let rest = ''; from.setEncoding('utf8').on('data', d => { const l = (rest + d).split('\\n'); rest = l.pop(); l.forEach(f) }) }
let timer
const answers = {
  'account/read': () => ({ account: { in: { type: 'chatgpt', email: ${JSON.stringify(MAIL)}, planType: 'pro' }, key: { type: 'apiKey' } }[get('login')] ?? null, requiresOpenaiAuth: true }),
  'account/rateLimits/read': () => { const used = Number(get('used')), now = Math.floor(Date.now() / 1000); return { rateLimits: { primary: { usedPercent: used, windowDurationMins: 10080, resetsAt: now + 3 * 86400 }, secondary: { usedPercent: 5, windowDurationMins: 180, resetsAt: now + 3600 }, credits: { hasCredits: true, unlimited: false, balance: '12.50' }, planType: 'pro', rateLimitReachedType: null, spendControlReached: null } } },
  'account/login/start': q => {
    if (q.type === 'apiKey') return { type: 'apiKey' } // and what account/read says stays as it is
    if (q.type !== 'chatgptDeviceCode') throw new Error('Not this way.')
    rmSync(at + '/done', { force: true })
    timer = setInterval(() => { const d = get('done'); if (!d) return; clearInterval(timer); if (d === 'yes') { writeFileSync(auth, JSON.stringify({ made_up: ${JSON.stringify(TOKEN)} })); writeFileSync(at + '/login', 'in') } say({ method: 'account/login/completed', params: { loginId: 'l1', success: d === 'yes', error: d === 'yes' ? null : 'refused ' + ${JSON.stringify(CODE)} } }) }, 100)
    return { type: 'chatgptDeviceCode', loginId: 'l1', verificationUrl: 'https://login.example.test/device', userCode: ${JSON.stringify(CODE)} }
  },
  'account/login/cancel': () => { clearInterval(timer); writeFileSync(at + '/cancelled', 'yes'); return { status: 'canceled' } },
  'account/logout': () => { rmSync(auth, { force: true }); writeFileSync(at + '/login', 'out'); return {} },
}
lines(process.stdin, l => { let m; try { m = JSON.parse(l) } catch { return } const a = answers[m.method]; if (!a) return p.stdin.write(l + '\\n'); try { say({ id: m.id, result: a(m.params ?? {}) }) } catch (e) { say({ id: m.id, error: { code: -1, message: e.message } }) } })
process.stdin.on('end', () => { clearInterval(timer); p.stdin.end() }); p.stdin.on('error', () => {}); lines(p.stdout, l => process.stdout.write(l + '\\n')); p.on('exit', c => process.exit(c ?? 0))
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { p.kill(s); setTimeout(() => process.exit(1), 2000).unref() })
`); chmodSync(program, 0o755)
  return { program, set, at }
}
