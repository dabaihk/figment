// Skills and plugins: what agents can learn from outside. The format is that of Claude Code and of the open Agent Skills
// standard, so libraries made for those work as they are: folders with a SKILL.md, in a repository, a folder, or written here.
//   A skill is instructions. It is off until it is given to somebody, and loads without anything else the plugin holds.
//   Trusting a plugin also loads its hooks, servers, agents and commands, which run without asking.
// A plugin made for Figment adds steps and workflows in `figment.json` and `workflows/*.json`. Those are data, never code.
import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'
import { config } from './config.ts'
import { all, insert, one, run, update } from './db.ts'
import { changed, emit } from './bus.ts'
import { allowed } from './files.ts'
import { git, REPO } from './projects.ts'
import { extensions, Problem } from './threads.ts'
import { agentById } from './team.ts'
import { addPreset, dropNodeTypes } from './nodes.ts'
import type { Template } from './templates.ts'

const OURS = 'ours', MAX_SKILLS = 400, DEEP = 6
export type Skill = { key: string; name: string; about: string; path: string; files: number; notes: string[] }
type Contents = { skills: Skill[]; runs: string[]; manifest: boolean; templates: Template[]; steps: any[] }
/** Where to look first. Checked by hand to be in the standard format. */
export const LIBRARIES = [
  { name: 'Anthropic skills', repo: 'https://github.com/anthropics/skills', about: 'Documents, design, web testing, building MCP servers and skills' },
  { name: 'Superpowers', repo: 'https://github.com/obra/superpowers', about: 'How to plan, test first, debug and review, step by step' },
  { name: 'Vercel agent skills', repo: 'https://github.com/vercel-labs/agent-skills', about: 'React, web interface and deployment practice' },
]
const root = () => { mkdirSync(config.plugins, { recursive: true, mode: 0o700 }); return realpathSync(config.plugins) }
const bundles = () => join(root(), '.bundles')
const slug = (v: unknown) => String(v ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50)

// ---------------------------------------------------------------- reading a folder
/** The few forms of YAML that the head of a SKILL.md is written in: plain, quoted, and folded over several lines. */
export function head(text: string): { fields: Record<string, string>; body: string } {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text), fields: Record<string, string> = {}
  if (!m) return { fields, body: text }
  let key = ''
  for (const l of m[1].split(/\r?\n/)) {
    const k = /^([\w-]+):\s*(.*)$/.exec(l)
    if (k) { key = k[1].toLowerCase(); fields[key] = /^[|>][+-]?$/.test(k[2]) ? '' : k[2] }
    else if (key && /^\s+\S|^- /.test(l)) fields[key] = `${fields[key]} ${l.trim()}`.trim()
  }
  for (const k in fields) { const v = fields[k].trim(); if (/^".*"$/s.test(v)) { try { fields[k] = JSON.parse(v) } catch { fields[k] = v.slice(1, -1) } } else fields[k] = /^'.*'$/s.test(v) ? v.slice(1, -1).replaceAll("''", "'") : v }
  return { fields, body: text.slice(m[0].length) }
}
const small = (f: string) => { try { return lstatSync(f).isFile() && lstatSync(f).size < 1_000_000 ? readFileSync(f, 'utf8') : '' } catch { return '' } }
const json = (f: string) => { try { return JSON.parse(small(f)) } catch { return undefined } }
/** Real files and folders only: a link could lead out of the plugin. */
function walk(dir: string, visit: (path: string, folder: boolean) => void, depth = DEEP) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', '.bundles'].includes(e.name) || e.isSymbolicLink()) continue
    const p = join(dir, e.name); visit(p, e.isDirectory()); if (e.isDirectory() && depth > 0) walk(p, visit, depth - 1)
  }
}
function scan(folder: string): Contents {
  const found: string[] = []; walk(folder, (p, d) => { if (!d && basename(p) === 'SKILL.md') found.push(p) })
  // Many repositories also hold templates and test cases. Where there is a folder for skills, only that counts.
  const at = found.map(f => relative(folder, f)), kept = at.some(f => /(^|\/)skills\//.test(f)) ? at.filter(f => /(^|\/)skills\//.test(f) && !/(^|\/)(tests?|fixtures|templates?)\//.test(f)) : at
  const skills: Skill[] = [], keys = new Set<string>()
  for (const f of kept.sort().slice(0, MAX_SKILLS)) {
    const text = small(join(folder, f)), { fields, body } = head(text), dir = f === 'SKILL.md' ? '' : f.slice(0, -9), key = slug(fields.name || basename(dir) || basename(folder))
    if (!text || !key || keys.has(key)) continue
    keys.add(key); let files = 0, scripts = 0
    walk(join(folder, dir), (p, d) => { if (d) return; files++; if (/\.(sh|py|js|mjs|cjs|ts|rb|pl|ps1|bash)$/.test(p)) scripts++ }, 4)
    skills.push({ key, name: fields.name || key, about: (fields.description ?? '').slice(0, 1000), path: dir, files, notes: [scripts && `Brings ${scripts} script${scripts > 1 ? 's' : ''} for the agent to run`, /(^|[\s])!`/.test(body) && 'Runs a command when it loads', fields.hooks !== undefined && 'Sets hooks', fields['allowed-tools'] && `Asks for tools: ${fields['allowed-tools'].slice(0, 120)}`].filter(Boolean) as string[] })
  }
  const has = (...p: string[]) => existsSync(join(folder, ...p)), manifest = json(join(folder, '.claude-plugin/plugin.json')), fig = json(join(folder, 'figment.json'))
  const templates: Template[] = has('workflows') ? readdirSync(join(folder, 'workflows')).filter(f => f.endsWith('.json')).slice(0, 50).flatMap(f => { const t = json(join(folder, 'workflows', f)); return Array.isArray(t?.graph?.nodes) ? [{ key: f.slice(0, -5), name: String(t.name ?? f).slice(0, 80), about: String(t.about ?? '').slice(0, 300), graph: t.graph }] : [] }) : []
  return { skills, manifest: !!manifest, templates, steps: Array.isArray(fig?.steps) ? fig.steps.slice(0, 50) : [], runs: [(has('hooks') || manifest?.hooks) && 'hooks', (has('.mcp.json') || manifest?.mcpServers) && 'MCP servers', has('agents') && 'agents', has('commands') && 'commands'].filter(Boolean) as string[] }
}

// ---------------------------------------------------------------- the shelf
const row = (id: string) => { const p = one('select * from plugins where id=?', id); if (!p) throw new Problem('That plugin does not exist.', 404); return { ...p, trusted: !!p.trusted, contents: JSON.parse(p.contents) as Contents } as any }
const shelf = () => all('select id from plugins order by created_at').map(p => row(p.id))
export function plugins(project: string) {
  const given = all('select plugin, skill, agent_id from grants where project=?', project)
  return shelf().map(({ contents: { steps, templates, ...c }, ...p }) => ({ ...p, ...c, steps: steps.length, templates: templates.length, skills: c.skills.map((s: Skill) => ({ ...s, given: given.filter(g => g.plugin === p.id && g.skill === s.key).map(g => g.agent_id) })) }))
}
export const templates = () => shelf().flatMap(p => p.contents.templates.map((t: Template) => ({ ...t, key: `${p.id}/${t.key}`, plugin: p.name })))
function offer(id: string) { dropNodeTypes(id); const p = one('select contents from plugins where id=?', id); if (p) for (const s of JSON.parse(p.contents).steps) addPreset(id, s) }
/** Reads a plugin's folder again and keeps what it found. */
function take(id: string, patch: Record<string, any> = {}) {
  const p = row(id), contents = scan(p.folder), m = json(join(p.folder, '.claude-plugin/plugin.json')) ?? {}
  update('plugins', 'id', id, { contents, about: String(m.description ?? p.about).slice(0, 400), license: String(m.license ?? (['LICENSE', 'LICENSE.md', 'LICENSE.txt'].map(f => small(join(p.folder, f)).split('\n').find(l => l.trim())?.trim()).find(Boolean) ?? '')).slice(0, 80), ...patch, updated_at: Date.now() })
  offer(id); changed('plugins', 'workflows'); return row(id)
}
const revision = (folder: string) => { try { const h = small(join(folder, '.git/HEAD')).trim(); return h.startsWith('ref: ') ? (small(join(folder, '.git', h.slice(5))).trim() || small(join(folder, '.git/packed-refs')).split('\n').find(l => l.endsWith(h.slice(5)))?.slice(0, 40) || '') : h } catch { return '' } }
const HARDEN = ['-c', 'core.symlinks=false', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.ext.allow=never']
/** `repo` with an optional `ref`, or `folder`, one of the captain's own, used where it is. */
export async function addPlugin(b: any) {
  const repo = String(b.repo ?? '').trim().replace(/^([\w.-]+\/[\w.-]+)$/, 'https://github.com/$1'), ref = String(b.ref ?? '').trim()
  const own = !repo && b.folder ? allowed(String(b.folder)) : ''
  if (!repo && !own) throw new Problem('Give a repository or a folder.')
  if (repo && !REPO.test(repo)) throw new Problem('Give the address of a repository, such as https://github.com/anthropics/skills, without a password in it.')
  if (ref && !/^\w[\w./-]*$/.test(ref)) throw new Problem('That is not a branch or a tag.')
  if (one('select 1 from plugins where source=?', repo || own)) throw new Problem('That one is already here.')
  const parts = (repo || own).replace(/\.git$/, '').split(/[/:]/).filter(Boolean), words = parts.slice(repo ? -2 : -1)
  const plain = slug(words.at(-1)), name = ['skills', 'agent-skills', 'plugins', 'claude-skills'].includes(plain) ? slug(words.join('-')) : plain
  let id = name || 'plugin'; for (let n = 2; id === OURS || one('select 1 from plugins where id=?', id); n++) id = `${name}-${n}`
  let folder = own
  if (repo) {
    const fresh = join(root(), `.new-${randomUUID().slice(0, 8)}`); folder = join(root(), id)
    try { await git([...HARDEN, 'clone', '-q', '--depth', '1', ...(ref ? ['--branch', ref] : []), '--', repo, fresh], root(), 5 * 60_000); if (existsSync(folder)) throw new Problem(`The folder ${folder} is in the way.`); renameSync(fresh, folder) }
    catch (e) { rmSync(fresh, { recursive: true, force: true }); throw e }
  }
  const c = scan(folder)
  if (!c.skills.length && !c.steps.length && !c.templates.length) { if (repo) rmSync(folder, { recursive: true, force: true }); throw new Problem('There is no skill in it: no folder with a SKILL.md.') }
  insert('plugins', { id, name: String(b.name || words.at(-1)).slice(0, 60), kind: repo ? 'git' : 'folder', source: repo || own, ref, folder, revision: revision(folder), created_at: Date.now(), updated_at: Date.now() })
  emit('plugin.added', `${id} was added`, { plugin: id, source: repo || own }); return take(id)
}
/** Nothing changes by itself: a new version comes when the captain asks for it, and has to be trusted anew. */
export async function updatePlugin(id: string) {
  const p = row(id), before = p.revision
  if (p.kind === 'git') { await git([...HARDEN, 'fetch', '-q', '--depth', '1', 'origin', p.ref || 'HEAD'], p.folder, 5 * 60_000); await git([...HARDEN, 'reset', '-q', '--hard', 'FETCH_HEAD'], p.folder); await git([...HARDEN, 'clean', '-fdq'], p.folder) }
  const now = revision(p.folder), moved = now !== before
  return { ...take(id, { revision: now, ...(moved || p.kind === 'folder' ? { trusted: 0 } : {}) }), moved }
}
export function trustPlugin(id: string, on: boolean) {
  const p = row(id); if (on && !p.contents.manifest) throw new Problem('It has nothing beyond its skills.')
  update('plugins', 'id', id, { trusted: on }); changed('plugins'); return row(id)
}
export function dropPlugin(id: string) {
  const p = row(id)
  run('delete from grants where plugin=?', id); run('delete from plugins where id=?', id)
  if (p.kind === 'git' && p.folder === join(root(), id)) rmSync(p.folder, { recursive: true, force: true }) // only what was fetched; never a folder of the captain's
  offer(id); changed('plugins', 'workflows')
}
/** Who has a skill in this project: `''` is everybody, the captain's own sessions included. */
export function give(id: string, skill: string, to: string[], project: string) {
  if (!row(id).contents.skills.some((s: Skill) => s.key === skill)) throw new Problem('That skill does not exist.', 404)
  for (const a of to) if (a && agentById(a).project !== project) throw new Problem('That agent belongs to another project.')
  run('delete from grants where project=? and plugin=? and skill=?', project, id, skill)
  for (const a of to.includes('') ? [''] : new Set(to)) insert('grants', { project, plugin: id, skill, agent_id: a })
  changed('plugins')
}
export function skillText(id: string, key: string) {
  const p = row(id), s = p.contents.skills.find((s: Skill) => s.key === key); if (!s) throw new Problem('That skill does not exist.', 404)
  const text = small(join(p.folder, s.path, 'SKILL.md')), files: string[] = []; walk(join(p.folder, s.path), (f, d) => { if (!d) files.push(relative(join(p.folder, s.path), f)) }, 4)
  return { ...s, plugin: id, own: id === OURS, text, body: head(text).body.trim(), list: files.slice(0, 200) }
}
/** A skill written on the page. All of them are one plugin, a folder that can be put under git and shared. */
export function writeSkill(b: any) {
  const key = slug(b.key || b.name), about = String(b.about ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000), body = String(b.body ?? '').trim()
  if (!key) throw new Problem('Give the skill a name.')
  if (!about) throw new Problem('Say when it should be used. Claude chooses a skill by that alone.')
  if (!body || body.length > 200_000) throw new Problem('Write what the agent should do.')
  const folder = join(root(), OURS), dir = join(folder, 'skills', key)
  if (!b.key && existsSync(dir)) throw new Problem('There is already a skill of that name.')
  mkdirSync(dir, { recursive: true }); mkdirSync(join(folder, '.claude-plugin'), { recursive: true })
  writeFileSync(join(folder, '.claude-plugin/plugin.json'), JSON.stringify({ name: OURS, description: 'Skills written on this installation' }, null, 2))
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${key}\ndescription: ${JSON.stringify(about)}\n---\n\n${body}\n`)
  if (!one('select 1 from plugins where id=?', OURS)) insert('plugins', { id: OURS, name: 'Written here', kind: 'own', folder, created_at: Date.now(), updated_at: Date.now() })
  take(OURS); return { plugin: OURS, key }
}
export function dropSkill(key: string) { const s = skillText(OURS, key); rmSync(join(root(), OURS, s.path), { recursive: true, force: true }); run('delete from grants where plugin=? and skill=?', OURS, key); take(OURS) }

// ---------------------------------------------------------------- what a session gets
const PLAIN = ['license', 'version', 'argument-hint', 'disable-model-invocation', 'user-invocable']
/** A skill can grant itself tools and set hooks in its head. Without trust it may not, so the head is written anew with only what is known to be harmless. */
export function tame(key: string, text: string) {
  const { fields, body } = head(text), value = (v: string) => /^(true|false)$/.test(v) ? v : JSON.stringify(v)
  return `---\nname: ${key}\ndescription: ${JSON.stringify(fields.description ?? '')}\n${PLAIN.filter(k => fields[k]).map(k => `${k}: ${value(fields[k])}\n`).join('')}---\n${body}`
}
/** A copy with only the skills that were given, so that nothing else of the plugin loads, and an update never reaches a session under way. */
function bundle(p: any, skills: Skill[]) {
  const print = createHash('sha256').update(p.id)
  for (const s of skills) { print.update(`\0${s.key}`); walk(join(p.folder, s.path), (f, d) => { if (!d) { const x = lstatSync(f); print.update(`${f}:${x.size}:${x.mtimeMs}`) } }) }
  const dir = join(bundles(), `${p.id}-${print.digest('hex').slice(0, 12)}`)
  if (existsSync(dir)) return dir
  const fresh = `${dir}.${randomUUID().slice(0, 6)}`; mkdirSync(join(fresh, '.claude-plugin'), { recursive: true })
  writeFileSync(join(fresh, '.claude-plugin/plugin.json'), JSON.stringify({ name: p.id, description: `Skills from ${p.name}` }))
  for (const s of skills) cpSync(join(p.folder, s.path), join(fresh, 'skills', s.key), { recursive: true, filter: f => !lstatSync(f).isSymbolicLink() && !f.split(sep).includes('.git') })
  for (const s of skills) { const f = join(fresh, 'skills', s.key, 'SKILL.md'); writeFileSync(f, tame(s.key, readFileSync(f, 'utf8'))) }
  renameSync(fresh, dir); return dir
}
export function pathsFor(project: string, agent?: string) {
  const given = all('select distinct plugin, skill from grants where project=? and agent_id in (?, ?) order by plugin, skill', project, '', agent ?? ''), paths: { path: string; skills: string[] }[] = []
  for (const id of new Set(given.map(g => g.plugin as string))) try {
    const p = row(id), skills = p.contents.skills.filter((s: Skill) => given.some(g => g.plugin === id && g.skill === s.key))
    if (skills.length) paths.push({ path: p.trusted ? p.folder : bundle(p, skills), skills: skills.map((s: Skill) => `${id}:${s.key}`) })
  } catch (e) { console.error(`plugin ${id}:`, e) } // a broken plugin must not keep a session from starting
  return paths
}
export function startPlugins() {
  rmSync(bundles(), { recursive: true, force: true }) // copies made for sessions that ended with the last process
  for (const p of shelf()) if (existsSync(p.folder)) offer(p.id)
  extensions.plugins = t => pathsFor(t.project, t.agentId)
}
