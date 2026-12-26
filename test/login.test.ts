// An API key is billed per token, so it may only be used where there is no login. Reads what the processes really got.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { boot, check, failures } from './harness.ts'

const processes = (home: string) => readdirSync('/proc').filter(n => /^\d+$/.test(n)).flatMap(pid => {
  try {
    const env = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0'), cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ')
    return env.includes(`HOME=${home}`) && !cmd.includes('server/main.ts') ? [{ cmd, env }] : []
  } catch { return [] }
})
const keys = (p: { env: string[] }[]) => p.flatMap(x => x.env.filter(e => /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|CODEX_API_KEY)=/.test(e)).map(e => e.split('=')[0]))

async function look(port: number, more: Record<string, string>) {
  const f = await boot(port, undefined, false, { OPENAI_API_KEY: 'mock-openai', CODEX_API_KEY: 'mock-codex', ...more })
  const { id } = await f.api('POST', '/api/threads', { cwd: f.work, prompt: 'hello', mode: 'default' }), w = await f.watch(id)
  await f.until('an answer', async () => w.list().some(i => i.kind === 'result'))
  await f.api('POST', '/api/terms', { cwd: f.work })
  const all = await f.until('a terminal', async () => { const p = processes(f.dir); return p.some(x => / -l/.test(x.cmd)) && p })
  const claude = all.filter(p => p.cmd.includes('claude')), rest = all.filter(p => !p.cmd.includes('claude'))
  return { f, id, w, claude, rest, account: (await f.api('POST', '/api/account/check'), (await f.api('GET', '/api/state')).account) }
}

const without = await look(18700, {})
check('without a login Claude gets the key', without.claude.length > 0 && without.claude.every(p => keys([p]).join() === 'ANTHROPIC_API_KEY'), without.claude.map(p => keys([p])))
check('a terminal gets no key', without.rest.length > 0 && !keys(without.rest).length, keys(without.rest))
check('the state says it is billed per token', without.account.signedIn && without.account.perToken && without.account.using === 'key' && !without.account.keyIgnored, without.account)
without.w.close(); await without.f.stop()

const login = await look(18704, { CLAUDE_CODE_OAUTH_TOKEN: 'mock-login' })
check('with a login Claude does not get the key', login.claude.length > 0 && !keys(login.claude).length, keys(login.claude))
check('nor does a terminal', login.rest.length > 0 && !keys(login.rest).length, keys(login.rest))
check('the state says that the key is ignored', login.account.using === 'login' && !login.account.perToken && login.account.keyIgnored, login.account)

// The folder brings a key of its own, which Claude Code prefers to the login.
const { f } = login, own = join(f.work, 'own-key')
mkdirSync(join(own, '.claude'), { recursive: true }); writeFileSync(join(own, '.claude/settings.json'), JSON.stringify({ env: { ANTHROPIC_API_KEY: 'from-the-folder' } }))
await f.api('PUT', '/api/settings', { trust: own })
const { id } = await f.api('POST', '/api/threads', { cwd: own, prompt: 'hello', mode: 'default' }), w = await f.watch(id)
const said = await f.until('the session to be stopped', async () => w.list().find(i => i.tone === 'error')?.text)
check('a session that takes a key from elsewhere is stopped', /billed per token/.test(said) && !w.list().some(i => i.kind === 'text'), w.list())
w.close(); login.w.close(); await f.stop()
process.exit(failures ? 1 : 0)
