// Files and git, inside the configured folders only.
import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { config } from './config.ts'
import { Problem } from './threads.ts'

const SECRET = [/^\.env(\.(?!example$|sample$|template$).*)?$/, /\.env$/, /\.(pem|key|p12|pfx|kdbx)$/i, /^(id_[a-z0-9_]+|authorized_keys|known_hosts|credentials(\..*)?|\.credentials.*|\.netrc|\.npmrc|\.pypirc|\.git-credentials|token(s)?(\.(json|txt|env))?)$/i]
const SECRET_DIR = new Set(['.ssh', '.gnupg', '.aws', 'private', 'secrets'])
export const isSecret = (path: string) => { const parts = path.split(sep); return SECRET.some(r => r.test(parts.at(-1)!)) || parts.some(p => SECRET_DIR.has(p)) }
const roots = config.roots.filter(r => existsSync(r)).map(r => realpathSync(r))
const worktrees = config.worktrees
const app = realpathSync(config.appDir)
const inside = (p: string, r: string) => p === r || p.startsWith(r + sep)

/** The real path, if it may be shown. Links that lead out of the folders are refused. */
export function allowed(path: string): string {
  const p = resolve(path)
  if (!existsSync(p) && lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Problem('That link leads nowhere.', 403)
  const real = existsSync(p) ? realpathSync(p) : join(existsSync(dirname(p)) ? realpathSync(dirname(p)) : dirname(p), basename(p))
  if (![...rootList(), worktrees].some(r => inside(real, r))) throw new Problem('That path is outside the folders this site may open.', 403)
  if (isSecret(real)) throw new Problem('Files that hold keys or passwords are not shown here.', 403)
  return real
}
/** The folders from the settings, and the one new projects are kept in once there is one. */
export const rootList = () => existsSync(config.projects) ? [...new Set([...roots, realpathSync(config.projects)])] : roots
export function list(path: string) {
  const dir = allowed(path)
  const entries = readdirSync(dir, { withFileTypes: true }).filter(e => e.name !== '.git').slice(0, 3000).map(e => {
    const full = join(dir, e.name)
    let folder = e.isDirectory(), size = 0, mtime = 0
    try { const s = statSync(full); folder = s.isDirectory(); size = s.size; mtime = s.mtimeMs } catch { /* broken link */ }
    return { name: e.name, path: full, folder, size, mtime, secret: isSecret(full) }
  })
  return { path: dir, git: existsSync(join(dir, '.git')), entries: entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'en', { numeric: true })) }
}
const IMAGES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon' }
export function read(path: string) {
  const p = allowed(path), s = statSync(p)
  if (s.isDirectory()) throw new Problem('That is a folder.')
  if (!s.isFile()) throw new Problem('That is a pipe or a device, not a file.')
  const base = { path: p, size: s.size, mtime: s.mtimeMs }
  if (IMAGES[extname(p).toLowerCase()] && s.size < 12_000_000) return { ...base, kind: 'image' as const, text: `data:${IMAGES[extname(p).toLowerCase()]};base64,${readFileSync(p).toString('base64')}` }
  if (s.size > 2_000_000) return { ...base, kind: 'large' as const, text: '' }
  const b = readFileSync(p)
  if (b.subarray(0, 8000).includes(0)) return { ...base, kind: 'binary' as const, text: '' }
  return { ...base, kind: 'text' as const, text: b.toString('utf8') }
}
export function write(path: string, text: string, mtime?: number) {
  const p = allowed(path)
  if (inside(p, app)) throw new Problem('This site cannot change its own program.', 403)
  if (existsSync(p) && !statSync(p).isFile()) throw new Problem('That is not a file.')
  if (existsSync(p) && mtime && Math.abs(statSync(p).mtimeMs - mtime) > 1) throw new Problem('The file changed on disk since you opened it. Reload it first.', 409)
  writeFileSync(p, text)
  return { mtime: statSync(p).mtimeMs }
}
export const raw = (path: string) => { const p = allowed(path); if (!statSync(p).isFile()) throw new Problem('That is not a file.'); if (statSync(p).size > 50_000_000) throw new Problem('That file is too large to download here.'); return { name: basename(p), body: readFileSync(p) } }

// ---------------------------------------------------------------- git
const git = (cwd: string, args: string[], max = 4_000_000) => new Promise<string>((ok, no) =>
  execFile('git', ['-C', cwd, '--literal-pathspecs', '-c', 'core.quotepath=off', ...args], { maxBuffer: max, timeout: 30_000 }, (e, out, err) => e && !(e as any).killed && (e as any).code !== 1 ? no(new Problem(err.trim().split('\n')[0] || 'git failed')) : ok(out)))
export async function find(cwd: string, q: string) {
  const dir = allowed(cwd), words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const names = (await git(dir, ['ls-files', '--cached', '--others', '--exclude-standard'], 30_000_000).catch(() => '')).split('\n').filter(Boolean)
  const hits = names.filter(n => words.every(w => n.toLowerCase().includes(w)) && !isSecret(n))
  const score = (n: string) => (basename(n).toLowerCase().startsWith(words[0] ?? '') ? 0 : basename(n).toLowerCase().includes(words[0] ?? '') ? 1 : 2) * 1000 + n.length
  return hits.sort((a, b) => score(a) - score(b)).slice(0, 60).map(n => ({ name: n, path: join(dir, n) }))
}
export async function grep(cwd: string, q: string) {
  const dir = allowed(cwd)
  if (q.trim().length < 2) return []
  const text = await git(dir, ['grep', '-nIi', '--untracked', '-F', '-m', '5', '-e', q, '--', '.'], 8_000_000).catch(() => '')
  return text.split('\n').filter(Boolean).slice(0, 300).map(l => { const m = /^(.*?):(\d+):(.*)$/.exec(l); return m ? { path: join(dir, m[1]), name: m[1], line: Number(m[2]), text: m[3].slice(0, 300) } : null }).filter(x => x && !isSecret(x.name)).slice(0, 200)
}
export async function status(cwd: string) {
  const dir = allowed(cwd)
  if (!existsSync(join(dir, '.git'))) return { repo: false, branch: '', files: [], ahead: 0, behind: 0, log: [] }
  const text = await git(dir, ['status', '--porcelain=v2', '--branch', '-uall'], 8_000_000)
  const files: { path: string; state: string; staged: boolean }[] = []
  let branch = '', ahead = 0, behind = 0
  for (const l of text.split('\n')) {
    if (l.startsWith('# branch.head ')) branch = l.slice(14)
    else if (l.startsWith('# branch.ab ')) [ahead, behind] = l.slice(12).split(' ').map(v => Math.abs(Number(v)))
    else if (l.startsWith('? ')) files.push({ path: l.slice(2), state: 'new', staged: false })
    else if (/^[12u] /.test(l)) { const p = l.split(' '), xy = p[1]; files.push({ path: p.slice(l[0] === '1' ? 8 : l[0] === '2' ? 9 : 10).join(' ').split('\t')[0], state: xy.includes('D') ? 'deleted' : xy.includes('A') ? 'new' : l[0] === '2' ? 'renamed' : l[0] === 'u' ? 'conflict' : 'changed', staged: xy[0] !== '.' }) }
  }
  const log = (await git(dir, ['log', '-15', '--format=%h%x09%an%x09%at%x09%s']).catch(() => '')).split('\n').filter(Boolean).map(l => { const [hash, by, at, subject] = l.split('\t'); return { hash, by, at: Number(at) * 1000, subject } })
  return { repo: true, branch, ahead, behind, files: files.filter(f => !isSecret(f.path)).slice(0, 800), log }
}
export async function diff(cwd: string, path?: string) {
  const dir = allowed(cwd)
  if (path) {
    const full = allowed(join(dir, path))
    if (existsSync(full) && !statSync(full).isFile()) throw new Problem('Choose a file.')
    const known = await git(dir, ['ls-files', '--', path])
    if (!known.trim()) return git(dir, ['diff', '--no-index', '--', '/dev/null', path]).catch(() => '')
    return git(dir, ['diff', 'HEAD', '--', path])
  }
  return git(dir, ['diff', 'HEAD', '--stat'])
}
export async function branches(cwd: string) {
  const dir = allowed(cwd)
  return (await git(dir, ['worktree', 'list', '--porcelain'])).split('\n\n').filter(Boolean).map(b => ({ path: /^worktree (.*)$/m.exec(b)?.[1] ?? '', branch: /^branch refs\/heads\/(.*)$/m.exec(b)?.[1] ?? 'detached' }))
}
export async function addWorktree(cwd: string, name: string) {
  const dir = allowed(cwd)
  if (!/^[\w][\w./-]{0,60}$/.test(name) || name.includes('..')) throw new Problem('A branch name may use letters, digits, dots, dashes and slashes.')
  const target = `${dir}-${name.replaceAll('/', '-')}`
  allowed(target)
  if (existsSync(target)) throw new Problem(`${target} already exists.`)
  await git(dir, ['worktree', 'add', '-b', name, target])
  if (!existsSync(target)) throw new Problem(`Git could not create the worktree. The branch ${name} may already exist.`)
  return { path: target }
}
