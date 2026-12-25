// The crew's faces. A person is a folder of pictures, one per mood. Those that come with the site are in dist/avatars;
// the captain's own are in config.avatars and win over them, picture by picture.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { config } from './config.ts'
import { all, one, run, setSetting, setting } from './db.ts'
import { changed } from './bus.ts'
import { carryName } from './team.ts'
import { liveThreads, pendingAsks, Problem, thread } from './threads.ts'

export const MOODS = ['calm', 'working', 'bored', 'confused', 'happy', 'worried', 'asleep'] as const
export type Mood = (typeof MOODS)[number]
const TYPES: Record<string, string> = { '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.avif': 'image/avif' }
const shipped = join(import.meta.dirname, '../dist/avatars'), own = config.avatars
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/
const MAX = 3_000_000
type Card = { id: string; name: string; trait: string }

const json = (file: string) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined } }
const crew = (): Card[] => json(join(shipped, 'faces.json')) ?? []
/** The picture files of a person in one place, by mood. Files may also be put there by hand. */
function pictures(dir: string) {
  const out: Partial<Record<Mood, { file: string; at: number }>> = {}
  if (!existsSync(dir)) return out
  for (const f of readdirSync(dir)) {
    const ext = extname(f).toLowerCase(), mood = f.slice(0, f.length - ext.length).toLowerCase() as Mood
    if (TYPES[ext] && MOODS.includes(mood)) { const s = statSync(join(dir, f), { throwIfNoEntry: false }); if (s?.isFile() && s.mtimeMs > (out[mood]?.at ?? 0)) out[mood] = { file: join(dir, f), at: s.mtimeMs } }
  }
  return out
}
export function faces() {
  const built = new Map(crew().map(c => [c.id, c])), mine = existsSync(own) ? readdirSync(own, { withFileTypes: true }).filter(e => e.isDirectory() && ID.test(e.name)).map(e => e.name) : []
  return [...built.keys(), ...mine.filter(id => !built.has(id)).sort()].map(id => {
    const card: Card = { id, name: id[0].toUpperCase() + id.slice(1), trait: '', ...built.get(id), ...json(join(own, id, 'person.json')) }
    const base = built.has(id) ? pictures(join(shipped, id)) : {}, changes = pictures(join(own, id)), both = { ...base, ...changes }
    return { id, name: String(card.name), trait: String(card.trait), shipped: built.has(id), moods: Object.fromEntries(Object.entries(both).map(([m, p]) => [m, `/avatars/${id}/${m}?v=${Math.round(p!.at)}`])), changed: Object.keys(changes), ...(built.has(id) && !changes.calm && existsSync(join(shipped, id, 'portrait.webp')) ? { portrait: `/avatars/${id}/portrait.webp` } : {}), ...(built.has(id) && existsSync(join(shipped, id, 'sheet.webp')) ? { sheet: `/avatars/${id}/sheet.webp` } : {}) }
  }).filter(f => f.moods.calm)
}
export function picture(id: string, mood: string) {
  if (!ID.test(id) || !MOODS.includes(mood as Mood)) return
  const p = pictures(join(own, id))[mood as Mood] ?? pictures(join(shipped, id))[mood as Mood]
  return p && { body: readFileSync(p.file), type: TYPES[extname(p.file).toLowerCase()] }
}

/** Checks a data URL by its content, not by what it says it is. */
function decode(data: string) {
  const m = /^data:[\w/+.-]+(?:;charset=[\w-]+)?;base64,([A-Za-z0-9+/=]+)$/.exec(data)
  if (!m) throw new Problem('That is not a picture.')
  const b = Buffer.from(m[1], 'base64'), head = b.subarray(0, 12).toString('latin1')
  if (b.length > MAX) throw new Problem('A picture may be up to 3 MB.', 413)
  const ext = head.startsWith('\x89PNG') ? '.png' : head.startsWith('\xff\xd8\xff') ? '.jpg' : head.startsWith('GIF8') ? '.gif' : head.startsWith('RIFF') && head.endsWith('WEBP') ? '.webp' : /ftypavi[fs]$/.test(head) ? '.avif' : /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/.test(b.toString('utf8')) ? '.svg' : ''
  if (!ext) throw new Problem('Use a PNG, JPEG, WebP, AVIF, GIF or SVG picture.')
  return { b, ext }
}
/** Makes the folder, and gives the two ways to change it. */
function folder(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return {
    clear: (m: string) => { for (const f of readdirSync(dir)) if (TYPES[extname(f).toLowerCase()] && f.slice(0, -extname(f).length).toLowerCase() === m) rmSync(join(dir, f)) },
    write: (file: string, b: Buffer | string) => { const tmp = join(dir, `.${randomUUID()}`); writeFileSync(tmp, b, { mode: 0o600 }); renameSync(tmp, join(dir, file)) },
  }
}
/** Saves a person. `pictures` maps a mood to a data URL, or to null for the picture it had before. */
export function saveFace(id: string | undefined, body: { name?: unknown; trait?: unknown; pictures?: Record<string, unknown> }) {
  const old = id ? faces().find(f => f.id === id) : undefined
  if (id && !old) throw new Problem('That person does not exist.', 404)
  const name = String(body.name ?? old?.name ?? '').trim().slice(0, 60), trait = String(body.trait ?? old?.trait ?? '').trim().slice(0, 200)
  if (!name) throw new Problem('Give the person a name.')
  const given = Object.entries(body.pictures ?? {}), put = given.filter(([, d]) => d !== null).map(([m, d]) => ({ m, ...decode(String(d)) }))
  if (given.some(([m]) => !MOODS.includes(m as Mood))) throw new Problem('Unknown mood.')
  if (!old && !put.some(p => p.m === 'calm')) throw new Problem('A person needs at least the calm picture.')
  if (old && !old.shipped && body.pictures?.calm === null) throw new Problem('The calm picture stands in for every missing one, so it has to stay.')
  if (!id) { const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'person', taken = new Set(faces().map(f => f.id)); id = base; for (let n = 2; taken.has(id) || existsSync(join(own, id)); n++) id = `${base}-${n}` }
  const { clear, write } = folder(join(own, id))
  for (const [m, d] of given) if (d === null) clear(m)
  for (const p of put) { clear(p.m); write(p.m + p.ext, p.b) }
  write('person.json', JSON.stringify({ name, trait }))
  changed('avatars'); return faces().find(f => f.id === id)
}
/** Removes the captain's own person, or puts one that came with the site back as it was. */
export function dropFace(id: string) {
  const f = faces().find(x => x.id === id); if (!f) throw new Problem('That person does not exist.', 404)
  rmSync(join(own, f.id), { recursive: true, force: true })
  if (!f.shipped) { run(`update agents set face='' where face=?`, f.id); changed('agents') }
  changed('avatars')
}
// The captain has one picture. Its folder starts with a dot, so it is never among the faces an agent can wear.
const bridge = join(own, '.captain')
/** `met` once the captain was asked for a name and a face, whatever they answered. */
export function captain() {
  const c = setting<{ name: string } | null>('captain', null), p = pictures(bridge).calm
  return { met: !!c, name: c?.name ?? '', picture: p ? `/avatars/you?v=${Math.round(p.at)}` : null }
}
export function captainPicture() { const p = pictures(bridge).calm; return p && { body: readFileSync(p.file), type: TYPES[extname(p.file).toLowerCase()] } }
/** What is left out stays as it was. `picture` is a data URL, or null for none. */
export function saveCaptain(body: { name?: unknown; picture?: unknown }) {
  const name = String(body.name ?? captain().name).replace(/\s+/g, ' ').trim().slice(0, 60), put = body.picture ? decode(String(body.picture)) : undefined
  if (put || body.picture === null) { const { clear, write } = folder(bridge); clear('calm'); if (put) write('calm' + put.ext, put.b) }
  setSetting('captain', { name }); changed('settings'); return captain()
}
/** A face nobody wears yet, if there is one. */
export const freeFace = () => { const worn = new Set(all('select face from agents where archived=0').map(a => a.face)); return faces().find(f => !worn.has(f.id))?.id ?? '' }
/** Names that earlier versions gave new agents, and who holds that post now. */
const BEFORE: Record<string, string> = { Ada: 'elena', Bram: 'yuna', June: 'yuna', Vera: 'vera', Otis: 'freya', Freya: 'freya', Remy: 'mei', Mei: 'mei', Nora: 'celia' }
const CAST = 2
/** Once per cast: every agent gets a face that exists. One whose name came with the site also gets the name that goes with the face; a name somebody chose stays. */
export function castCrew() {
  const had = setting<number | boolean>('faces_given', false); if (had === CAST || !crew().length) return
  const list = all(`select id, name, face, project from agents where archived=0 and (duty='' or face<>'') order by created_at`), byId = new Map(faces().map(f => [f.id, f])), taken = new Set<string>(), wear = (id: string, face: string) => run('update agents set face=? where id=?', face, id)
  const posted = list.filter(a => { const f = BEFORE[a.name]; if (!f || taken.has(f)) return false; taken.add(f); wear(a.id, f); return true })
  const rest = list.filter(a => !posted.includes(a) && (a.face ? !byId.has(a.face) || taken.has(a.face) : !had))
  for (const a of rest) wear(a.id, '')
  for (const a of rest) wear(a.id, freeFace())
  for (const a of list.filter(a => BEFORE[a.name])) {
    const name = byId.get(one('select face from agents where id=?', a.id)!.face)?.name
    if (!name || name === a.name || one('select 1 from agents where name=? and archived=0 and id<>?', name, a.id)) continue
    run('update agents set name=? where id=?', name, a.id); carryName(a.name, name, a.project); console.log(`${a.name} is now ${name}`)
  }
  setSetting('faces_given', CAST)
}

// ---------------------------------------------------------------- how they feel
const MIN = 60_000, HOUR = 60 * MIN
const long = (ms: number) => ms < 48 * HOUR ? `${Math.round(ms / HOUR)} hours` : `${Math.round(ms / 24 / HOUR)} days`
/** One mood per agent with its reason, read from the work alone. The first that applies wins. */
export function moods(now = Date.now()) {
  const asks = new Set(pendingAsks().map(a => thread(a.thread).agentId).filter(Boolean)), busy = new Set(liveThreads().filter(t => t.agentId && ['running', 'starting'].includes(t.state)).map(t => t.agentId))
  const feel = (a: any): [Mood, string] => {
    if (!a.enabled) return ['asleep', 'Off duty']
    if (asks.has(a.id)) return ['confused', 'Asked you something and waits for the answer']
    const at = all(`select title from tasks where agent_id=? and status='running' order by updated_at desc`, a.id), work = at[0]
    if (work || busy.has(a.id)) return ['working', work ? `Working on “${work.title}”${at.length > 1 ? ` and ${at.length - 1} more` : ''}` : 'Working']
    const stuck = one(`select t.title, r.outcome from tasks t left join runs r on r.id=(select max(id) from runs where task_id=t.id) where t.agent_id=? and t.status='blocked' order by t.priority, t.updated_at desc`, a.id)
    if (stuck) return stuck.outcome === 'blocked' ? ['confused', `Cannot go on with “${stuck.title}” until you answer`] : ['worried', `“${stuck.title}” went wrong`]
    const last = one(`select r.ended_at, r.status, r.verdict, t.title from runs r join tasks t on t.id=r.task_id where r.agent_id=? and r.ended_at is not null order by r.ended_at desc`, a.id)
    if (last?.status === 'succeeded' && last.verdict !== 'rejected' && now - last.ended_at < 15 * MIN) return ['happy', `Just finished “${last.title}”`]
    const next = one<{ n: number }>(`select count(*) n from tasks where agent_id=? and status='ready'`, a.id)!.n
    if (next) return ['calm', `${next} up next`]
    const free = now - Math.max(last?.ended_at ?? 0, a.updated_at)
    return free > 2 * HOUR ? ['bored', `Nothing to do for ${long(free)}`] : ['calm', 'Standing by']
  }
  return Object.fromEntries(all('select id, enabled, updated_at from agents where archived=0').map(a => { const [mood, why] = feel(a); return [a.id, { mood, why }] }))
}
