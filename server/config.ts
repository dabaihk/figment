// Everything that describes the deployment comes from the environment (ops/lonevoyager.env.example).
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'

const env = process.env
const list = (v: string | undefined) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean)
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d)

/** The Claude Code program that comes with the Agent SDK for this platform. */
function bundled() {
  const near = createRequire(import.meta.resolve('@anthropic-ai/claude-agent-sdk')), exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
  for (const libc of ['', '-musl']) { try { return near.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${libc}/${exe}`) } catch { /* not installed for this platform */ } }
  return 'claude'
}
const dataDir = resolve(env.LONEVOYAGER_DATA ?? join(homedir(), '.lonevoyager'))
export const config = {
  port: num(env.LONEVOYAGER_PORT, 8790),
  /** Public host name behind the edge. Requests for it must carry the edge's certificate assertion. */
  hostname: env.LONEVOYAGER_HOSTNAME ?? '',
  /** Only the hash is kept here, so reading this machine's files does not give the token away. */
  edgeSha: env.LONEVOYAGER_EDGE_SHA256 ?? '',
  /** `fingerprint=name`, comma separated. Only these client certificates get in. */
  certs: new Map(list(env.LONEVOYAGER_CERTS).map(p => {
    const [fp, name] = p.split('=')
    return [fp.toLowerCase().replaceAll(':', ''), name ?? 'owner'] as const
  })),
  /** Hash of the token that opens the site on this machine without the edge. Empty turns that way in off. */
  localSha: env.LONEVOYAGER_LOCAL_SHA256 ?? '',
  dataDir,
  /** Beside the data folder, not in it: agents may work here, and may not touch the data. */
  worktrees: resolve(env.LONEVOYAGER_WORKTREES ?? join(dirname(dataDir), `${basename(dataDir)}-worktrees`)),
  /** Pictures of the crew that the captain added or replaced: a folder per person, a picture per mood. */
  avatars: resolve(env.LONEVOYAGER_AVATARS ?? join(dirname(dataDir), `${basename(dataDir)}-avatars`)),
  appDir: resolve(import.meta.dirname, '..'),
  claudeDir: resolve(env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')),
  roots: (list(env.LONEVOYAGER_ROOTS).length ? list(env.LONEVOYAGER_ROOTS) : [homedir()]).map(p => resolve(p)),
  defaultCwd: resolve(env.LONEVOYAGER_DEFAULT_CWD ?? list(env.LONEVOYAGER_ROOTS)[0] ?? homedir()),
  /** Claude processes alive at once. Each takes roughly 200 MB. */
  maxLive: num(env.LONEVOYAGER_MAX_LIVE, 4),
  /** Of those, how many the agent team may use. */
  maxTeamRuns: num(env.LONEVOYAGER_MAX_TEAM_RUNS, 2),
  idleMinutes: num(env.LONEVOYAGER_IDLE_MINUTES, 15),
  timezone: env.LONEVOYAGER_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  claudePath: env.LONEVOYAGER_CLAUDE || bundled(),
}
mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })

/** Environment for Claude and shells: the service's own secrets never reach them. */
export function childEnv(extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue
    if (k.startsWith('LONEVOYAGER_') || k === 'CLAUDECODE' || k === 'NODE_OPTIONS') continue
    if (k.startsWith('CLAUDE_') && !['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN'].includes(k)) continue
    out[k] = v
  }
  return { ...out, ...extra }
}
