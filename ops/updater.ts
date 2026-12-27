// Keeps an installed Figment on the newest release. systemd starts it as root: every few hours, and when the page asks.
//   Always: looks at the branch `release` of the repository and writes down what it found, for the page to read.
//   With <data>/update-now there: pulls, builds and installs it, and goes back if the new one does not answer.
// The service itself cannot do this, because it does not own its program. All it can say is "look" or "now"; what gets
// installed is decided here, from files that only root writes. docs/deploy.md describes it.
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO = 'https://github.com/dabaihk/figment.git', BRANCH = 'release'
type Release = { commit: string; date: string; /** Since when it is known here. */ since: number; changes: string[] }
export type Status = {
  /** current: nothing newer. newer: `available` can be installed. own: not a copy of a release. none: nothing was released yet. off: turned off in the settings file. */
  state: 'current' | 'newer' | 'own' | 'none' | 'off' | 'unknown'
  checkedAt: number; error?: string; available?: Release; /** Since when it is installing. */ working?: number
  last?: { at: number; to: string; date: string; ok: boolean; /** It was installed, did not answer, and was taken back. */ back?: boolean; error?: string; changes: string[] }
}

/** For tests only: a folder that stands for the root of the system. */
const root = process.env.FIGMENT_TEST_ROOT ?? '', name = process.env.FIGMENT_NAME || 'figment', P = name === 'lonevoyager' ? 'LONEVOYAGER' : 'FIGMENT'
const app = `${root}/opt/${name}`, folder = `${app}-updates`, source = join(folder, 'source'), file = join(folder, 'status.json')
const read = (f: string) => { try { return readFileSync(f, 'utf8') } catch { return '' } }
const parse = (f: string) => { try { return JSON.parse(read(f)) } catch { return undefined } }
const settings = read(`${root}/etc/${name}/${name}.env`), value = (k: string) => new RegExp(`^${P}_${k}=(.*)$`, 'm').exec(settings)?.[1].trim() ?? ''
const data = value('DATA') || `${root}/var/lib/${name}`, repo = value('UPDATES') || REPO

/** Only what a build needs. The keys in the settings file do not reach it. */
const env = { PATH: `${app}:${process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'}`, HOME: process.env.HOME || '/root', LANG: 'C.UTF-8', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: '/dev/null', FIGMENT_NAME: name, FIGMENT_USER: process.env.FIGMENT_USER || 'root' }
function sh(program: string, args: string[], minutes: number, cwd = folder) {
  const r = spawnSync(program, args, { cwd, env, encoding: 'utf8', timeout: minutes * 60_000, maxBuffer: 50_000_000 })
  // The page gets the first and the last of what it complained about, and never the rest: the installer can print a token there.
  const said = (r.error?.message ?? r.stderr ?? '').trim().split('\n').filter(l => l.trim()), short = said.length > 8 ? [...said.slice(0, 4), '…', ...said.slice(-3)] : said
  return { ok: r.status === 0, code: r.status, out: r.stdout ?? '', error: short.map(l => l.slice(0, 200)).join('\n') }
}
const git = (minutes: number, ...a: string[]) => sh('git', ['-c', 'core.hooksPath=/dev/null', ...a], minutes)
const here = (...a: string[]) => git(1, '-C', source, ...a)
const must = (r: ReturnType<typeof sh>, what: string) => { if (!r.ok) throw new Error(`${what}${r.error ? `: ${r.error}` : '.'}`); return r.out.trim() }

let status: Status = { state: 'unknown', ...parse(file), checkedAt: Date.now(), error: undefined, working: undefined }
const save = (more: Partial<Status>) => { status = { ...status, ...more }; writeFileSync(`${file}.new`, JSON.stringify(status)); chmodSync(`${file}.new`, 0o644); renameSync(`${file}.new`, file) }
const installed = () => parse(join(app, 'version.json')) as { commit: string; changed: boolean } | undefined

/** The newest release, or nothing if there has been none. Only ever forward: a branch that was rewritten is not followed. */
function pull(): string | undefined {
  const there = git(2, 'ls-remote', '--exit-code', '--heads', repo, `refs/heads/${BRANCH}`)
  if (there.code === 2) return
  must(there, 'The repository did not answer')
  if (existsSync(source) && (!here('rev-parse', 'HEAD').ok || here('remote', 'get-url', 'origin').out.trim() !== repo)) rmSync(source, { recursive: true, force: true })
  if (!existsSync(source)) must(git(10, 'clone', '-q', '--single-branch', '--no-tags', '--branch', BRANCH, '--', repo, source), 'The release could not be fetched')
  else { must(here('reset', '-q', '--hard'), 'The copy of the source is damaged'); must(git(10, '-C', source, 'pull', '-q', '--ff-only', '--no-tags', 'origin', BRANCH), 'The release could not be pulled') }
  return must(here('rev-parse', 'HEAD'), 'The copy of the source is damaged')
}
function look() {
  const commit = pull(), now = installed()
  if (!commit) return save({ state: 'none', available: undefined })
  // A copy with changes of its own, or one that is ahead of the releases, is never replaced.
  const state = !now?.commit || now.changed ? 'own' : now.commit === commit ? 'current' : here('merge-base', '--is-ancestor', now.commit, commit).ok ? 'newer' : 'own'
  if (state !== 'newer') return save({ state, available: undefined })
  save({ state, available: { commit, date: here('log', '-1', '--format=%cI').out.trim(), since: status.available?.commit === commit ? status.available.since : Date.now(), changes: here('log', '--no-merges', '--format=%s', '-50', `${now!.commit}..${commit}`).out.trim().split('\n').filter(Boolean).map(l => l.slice(0, 200)) } })
}
async function answers() {
  for (let i = 0; i < 40; i++) { if (await fetch(`http://127.0.0.1:${value('PORT') || 8790}/`).then(r => r.status === 403, () => false)) return true; await new Promise(r => setTimeout(r, 250)) }
  return false
}
async function install(r: Release) {
  const end = (last: Partial<NonNullable<Status['last']>> & { ok: boolean }) => save({ working: undefined, last: { at: Date.now(), to: r.commit, date: r.date, changes: r.changes, ...last }, ...(last.ok ? { state: 'current', available: undefined } : {}) })
  const before = installed()!.commit
  save({ working: Date.now() })
  try {
    const npm = `${app}/npm/bin/npm-cli.js`; if (!existsSync(npm)) throw new Error('npm was not found when Figment was installed. Update by hand once, with npm on the PATH.')
    must(sh(process.execPath, [npm, 'ci', '--no-audit', '--no-fund'], 15, source), 'The packages could not be installed')
    if (installed()?.commit !== before) throw new Error('Somebody else updated Figment meanwhile.')
    const done = sh('bash', ['ops/install.sh'], 15, source)
    if (done.ok) return end({ ok: true })
    console.error(`${done.out}\n${done.error}`) // for the journal, which only root reads: a compiler complains there
    if (installed()?.commit !== r.commit) throw new Error(`It could not be built. Look at: journalctl -u ${name}-updater${done.error && `\n${done.error}`}`) // the running copy was not touched
    if (!existsSync(`${app}.old`)) throw new Error(`The new version does not answer, and there is no copy to go back to. ${done.error}`)
    rmSync(`${app}.new`, { recursive: true, force: true }); renameSync(app, `${app}.new`); renameSync(`${app}.old`, app)
    sh('systemctl', ['restart', name], 2); const up = await answers()
    rmSync(`${app}.new`, { recursive: true, force: true })
    end({ ok: false, back: true, error: up ? 'The new version did not answer. The one from before runs again.' : `The new version did not answer, and neither does the one from before. Look at: journalctl -u ${name}` })
  } catch (e: any) { end({ ok: false, error: e.message }) } finally { for (const d of ['node_modules', 'dist']) rmSync(join(source, d), { recursive: true, force: true }) }
}

mkdirSync(folder, { recursive: true, mode: 0o755 })
const now = existsSync(join(data, 'update-now')); for (const f of ['update-now', 'update-check']) rmSync(join(data, f), { force: true })
if (repo === 'off') save({ state: 'off', available: undefined })
else {
  try { look() } catch (e: any) { save({ error: e.message }) }
  if (now && !status.error && status.state === 'newer') await install(status.available!)
}
console.log([status.state, status.available && `release ${status.available.commit.slice(0, 7)}`, status.error, now && status.last && (status.last.ok ? `installed ${status.last.to.slice(0, 7)}` : `failed: ${status.last.error}`)].filter(Boolean).join(', '))
if (status.error || (now && status.last && !status.last.ok)) process.exitCode = 1
