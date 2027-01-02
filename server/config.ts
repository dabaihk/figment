// Everything that describes the deployment comes from the environment (ops/figment.env.example).
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'

// Only the tunnel setup needs this. Even children with an implicit environment (e.g. git) must not inherit it.
delete process.env.CLOUDFLARE_KEY

// Installations from before the name Figment keep their settings, their database and the headers their Cloudflare rules set.
// Adding the mobile origin alone does not migrate the admin login or the data directory.
const keys = Object.keys(process.env)
const old = keys.some(k => k.startsWith('LONEVOYAGER_')) && !keys.some(k => k.startsWith('FIGMENT_') && k !== 'FIGMENT_MOBILE_ORIGIN')
const env: Record<string, string | undefined> = old ? Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k.replace(/^LONEVOYAGER_/, 'FIGMENT_'), v])) : process.env
const list = (v: string | undefined) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean)
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d)
const fixed = (v: string | undefined, example: number) => (num(v, example) === example ? 0 : num(v, 0))

/** Match the authority the tunnel preserves. Reject paths and URL spellings that the parser silently rewrites. */
export function mobileOrigin(value = '', admin = '') {
  if (!value) return
  const url = URL.parse(value)
  const debug = /^http:\/\/(localhost|127\.0\.0\.1):[1-9]\d*$/i.test(value)
  if (!url || url.origin !== value.toLowerCase() || url.port === '0' || url.hostname.length > 253 ||
    (!debug && url.protocol !== 'https:') || !url.hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    url.hostname === admin.toLowerCase().split(':')[0]) {
    throw new Error('FIGMENT_MOBILE_ORIGIN requires a dedicated HTTPS origin without a path, or an HTTP loopback host and port for debugging.')
  }
  return url
}

/** The Claude Code program that comes with the Agent SDK for this platform. */
function bundled() {
  const near = createRequire(import.meta.resolve('@anthropic-ai/claude-agent-sdk')), exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
  for (const libc of ['', '-musl']) { try { return near.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${libc}/${exe}`) } catch { /* not installed for this platform */ } }
  return 'claude'
}
const dataDir = resolve(env.FIGMENT_DATA ?? join(homedir(), !existsSync(join(homedir(), '.figment')) && existsSync(join(homedir(), '.lonevoyager')) ? '.lonevoyager' : '.figment'))
export const config = {
  /** What this installation calls itself. A second one, for building Figment, says so in its title. */
  title: env.FIGMENT_TITLE || 'Figment',
  /** `x-<this>-edge` and so on: the headers the edge adds. */
  wire: old ? 'lonevoyager' : 'figment',
  port: num(env.FIGMENT_PORT, 8790),
  /** Public host name behind the edge. Requests for it must carry the edge's certificate assertion. */
  hostname: env.FIGMENT_HOSTNAME ?? '',
  mobile: mobileOrigin(process.env.FIGMENT_MOBILE_ORIGIN ?? env.FIGMENT_MOBILE_ORIGIN, env.FIGMENT_HOSTNAME),
  /** Only the hash is kept here, so reading this machine's files does not give the token away. */
  edgeSha: env.FIGMENT_EDGE_SHA256 ?? '',
  /** `fingerprint=name`, comma separated. Only these client certificates get in. */
  certs: new Map(list(env.FIGMENT_CERTS).map(p => {
    const [fp, name] = p.split('=')
    return [fp.toLowerCase().replaceAll(':', ''), name ?? 'owner'] as const
  })),
  /** Hash of the token that opens the site on this machine without the edge. Empty turns that way in off. */
  localSha: env.FIGMENT_LOCAL_SHA256 ?? '',
  dataDir,
  /** Beside the data folder, not in it: agents may work here, and may not touch the data. */
  worktrees: resolve(env.FIGMENT_WORKTREES ?? join(dirname(dataDir), `${basename(dataDir)}-worktrees`)),
  /** Where new projects are kept: a folder each. Beside the data folder for the same reason. */
  projects: resolve(env.FIGMENT_PROJECTS || join(dirname(dataDir), `${basename(dataDir)}-projects`)),
  /** Skills and plugins from elsewhere. Agents read them, so not in the data folder; only this service writes them. */
  plugins: resolve(env.FIGMENT_PLUGINS || join(dirname(dataDir), `${basename(dataDir)}-plugins`)),
  /** Pictures of the crew that the captain added or replaced: a folder per person, a picture per mood. */
  avatars: resolve(env.FIGMENT_AVATARS ?? join(dirname(dataDir), `${basename(dataDir)}-avatars`)),
  appDir: resolve(import.meta.dirname, '..'),
  /** What ops/updater.ts found. Beside the installed copy, and root's like it. The variables are for tests only. */
  updates: resolve(env.FIGMENT_TEST_UPDATES || `${resolve(import.meta.dirname, '..')}-updates`),
  /** Where bug reports go, when the person sends one (server/bugs.ts). The variable is for tests only. */
  bugs: env.FIGMENT_TEST_BUGS || 'https://usage.dabai.uk/v1/bugs',
  updatesEvery: num(env.FIGMENT_TEST_UPDATES_EVERY, 60_000),
  claudeDir: resolve(env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')),
  roots: (list(env.FIGMENT_ROOTS).length ? list(env.FIGMENT_ROOTS) : [homedir()]).map(p => resolve(p)),
  defaultCwd: resolve(env.FIGMENT_DEFAULT_CWD ?? list(env.FIGMENT_ROOTS)[0] ?? homedir()),
  /** List only the sessions in the folders above. */
  onlyRoots: env.FIGMENT_SESSIONS === 'roots',
  /** Memory in MB that sessions leave free. 0: a tenth of the machine's, at least 900. */
  keepFree: num(env.FIGMENT_KEEP_FREE_MB, 0) * 1e6,
  /** Claude processes alive at once, for who fixed a number here. Otherwise Settings > Parallel work decides. 4 and 2 only came with the example file. */
  maxLive: fixed(env.FIGMENT_MAX_LIVE, 4),
  /** Of those, how many the crew may use. */
  maxTeamRuns: fixed(env.FIGMENT_MAX_TEAM_RUNS, 2),
  idleMinutes: num(env.FIGMENT_IDLE_MINUTES, 15),
  timezone: env.FIGMENT_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  claudePath: env.FIGMENT_CLAUDE || bundled(),
  codexPath: env.FIGMENT_CODEX || 'codex',
  /** Figment's own Codex home, never the person's ~/.codex: Codex writes to it, and two homes with one login sign each other out. */
  codexHome: resolve(env.FIGMENT_CODEX_HOME || join(dirname(dataDir), `${basename(dataDir)}-codex`)),
  /** For tests only: where a stand-in for OpenAI listens. */
  codexTestApi: env.FIGMENT_CODEX_TEST_API ?? '',
  /** For tests only: put before the private folders of the system, so that a test tries its own instead of the real ones. */
  testRoot: env.FIGMENT_TEST_ROOT ?? '',
}
mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })

/** Keys that are billed per token. Each would win over a login without a word. */
const BILLED = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY']
/** Environment for Claude and shells: the service's own secrets never reach them, and no API key does. Claude's comes back in server/login.ts. */
export function childEnv(extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue
    if (/^(FIGMENT|LONEVOYAGER)_/.test(k) || k === 'CLOUDFLARE_KEY' || k === 'CLAUDECODE' || k === 'NODE_OPTIONS' || BILLED.includes(k)) continue
    if (k.startsWith('CLAUDE_') && !['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN'].includes(k)) continue
    out[k] = v
  }
  return { ...out, ...extra }
}
