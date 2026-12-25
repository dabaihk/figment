// What a deployment works on. Figment itself is one fixed copy; each project is a folder with a crew, a board, standing
// orders and a log of its own. New ones are kept in config.projects; a folder that is there already can be used in place.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { childEnv, config } from './config.ts'
import { all, insert, one, run, setSetting, setting, update } from './db.ts'
import { changed } from './bus.ts'
import { allowed } from './files.ts'
import { liveThreads, Problem } from './threads.ts'

/** The first project. Everything from before there were projects belongs to it, as does any session outside every project's folder. */
export const HOME = 'main'
export type Project = { id: string; name: string; folder: string; archived: number; created_at: number }
if (!one('select 1 from projects')) insert('projects', { id: HOME, name: basename(config.defaultCwd) || 'Home', folder: existsSync(config.defaultCwd) ? realpathSync(config.defaultCwd) : config.defaultCwd, created_at: Date.now() })

export const projects = () => all<Project>('select * from projects where archived=0 order by created_at, id')
export function projectById(id: string): Project { const p = one<Project>('select * from projects where id=? and archived=0', id); if (!p) throw new Problem('That project does not exist.', 404); return p }
export const isOpen = (id: string) => !!one('select 1 from projects where id=? and archived=0', id)
const inside = (p: string, r: string) => p === r || p.startsWith(r + sep)
/** The project a folder belongs to: the one whose folder holds it most closely. */
export const projectOf = (cwd: string) => projects().filter(p => inside(cwd, p.folder)).sort((a, b) => b.folder.length - a.folder.length)[0]?.id ?? HOME

/** Settings that each project has for itself. Those of the first keep the plain names they always had. */
const key = (project: string, name: string) => project === HOME ? name : `${name}@${project}`
export const own = <T>(project: string, name: string, fallback: T): T => setting(key(project, name), fallback)
export const setOwn = (project: string, name: string, value: unknown) => setSetting(key(project, name), value)

export const git = (args: string[], cwd: string, timeout = 60_000) => new Promise<void>((ok, no) => execFile('git', args, { cwd, timeout, maxBuffer: 20_000_000, env: childEnv({ GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -oBatchMode=yes' }) }, (e, _out, err) => e ? no(new Problem(`Git: ${err.trim().split('\n').pop() || e.message}`)) : ok()))
export const REPO = /^(https?:\/\/[^\s@]+|ssh:\/\/[^\s-][^\s]*|[\w.]+@[\w.-]+:[^\s]+)$/
function place(name: string) {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project'
  mkdirSync(config.projects, { recursive: true, mode: 0o700 })
  for (let n = 1; ; n++) { const dir = join(config.projects, n > 1 ? `${base}-${n}` : base); try { mkdirSync(dir); return allowed(dir) } catch (e: any) { if (e.code !== 'EEXIST') throw e } }
}
function existing(path: string, but = '') {
  const dir = allowed(path)
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Problem(`The folder ${path} does not exist.`)
  const taken = projects().find(p => p.folder === dir && p.id !== but); if (taken) throw new Problem(`${taken.name} already works in that folder.`)
  return dir
}
const named = (v: unknown) => { const name = String(v ?? '').trim().slice(0, 60); if (!name) throw new Problem('Give the project a name.'); return name }

/** `folder` uses one that exists, `repo` clones one, and neither starts an empty one. `crew_from` copies another project's crew. */
export async function createProject(b: any): Promise<Project> {
  const name = named(b.name), repo = String(b.repo ?? '').trim(), from = b.crew_from ? projectById(String(b.crew_from)) : undefined
  if (b.folder && repo) throw new Problem('Choose a folder or a repository, not both.')
  if (repo && !REPO.test(repo)) throw new Problem('Give the address of a repository, such as https://host/name.git, without a password in it.')
  let folder: string
  if (b.folder) {
    folder = existing(String(b.folder))
    const old = one<Project>('select * from projects where folder=? and archived=1 order by created_at desc', folder)
    if (old) { update('projects', 'id', old.id, { name, archived: 0 }); changed('projects', 'agents', 'tasks', 'triggers'); return projectById(old.id) }
  } else {
    folder = place(name)
    try {
      if (repo) await git(['clone', '--', repo, folder], config.projects, 10 * 60_000)
      // Worktrees need a commit to start from.
      else { await git(['init', '-q', '-b', 'main'], folder); await git(['-c', 'user.name=Figment', '-c', 'user.email=figment@localhost', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', `Start ${name}`], folder) }
    } catch (e) { rmSync(folder, { recursive: true, force: true }); throw e }
  }
  const id = randomUUID().slice(0, 8), now = Date.now()
  insert('projects', { id, name, folder, created_at: now })
  if (from) {
    const crew = all('select * from agents where project=? and archived=0 and duty=\'\' order by created_at', from.id), ids = new Map(crew.map(a => [a.id, randomUUID().slice(0, 8)]))
    crew.forEach((a, n) => insert('agents', { ...a, id: ids.get(a.id), project: id, cwd: folder, reports_to: ids.get(a.reports_to) ?? null, thread_id: null, created_at: now + n, updated_at: now }))
  }
  changed('projects', 'agents')
  return projectById(id)
}
export function saveProject(id: string, b: any) {
  const p = projectById(id), name = b.name === undefined ? p.name : named(b.name), folder = b.folder === undefined || b.folder === p.folder ? p.folder : existing(String(b.folder), id)
  update('projects', 'id', id, { name, folder })
  if (folder !== p.folder) run('update agents set cwd=? where project=? and cwd=?', folder, id, p.folder) // whoever worked in the project's folder still does
  changed('projects', 'agents', 'settings')
  return projectById(id)
}
/** Takes a project off the deployment. Its folder and its records stay, and come back when the folder is added again. */
export function closeProject(id: string) {
  const p = projectById(id)
  if (id === HOME) throw new Problem('The first project stays. You can give it another name and folder.')
  if (one(`select 1 from tasks where project=? and status='running'`, id)) throw new Problem(`${p.name} has work under way. Stop it first.`, 409)
  for (const t of liveThreads()) if (t.project === id) void t.close() // a question asked there would reach nobody
  update('projects', 'id', id, { archived: 1 }); changed('projects', 'agents', 'tasks', 'triggers')
}
