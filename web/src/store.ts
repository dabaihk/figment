// Talks to the server: plain requests, plus one socket that says what changed and streams the open threads.
import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react'

/** WKWebView opens /#mobile?project=…&page=…&id=… . Resolve it before any project-scoped reads. */
function mobileLink() {
  const prefix = '#mobile?'
  if (!location.hash.startsWith(prefix)) return
  const q = new URLSearchParams(location.hash.slice(prefix.length)), project = q.get('project') ?? '', page = q.get('page') ?? '', id = q.get('id') ?? ''
  const key = /^[\w-]{1,64}$/
  if (!key.test(project)) return { to: '/projects' }
  let to = '/' // home, bridge or an unknown page
  if (page === 'task') to = /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) ? `/tasks/${id}` : '/board'
  else if (page === 'crew') to = '/team'
  else if (page === 'agent') to = key.test(id) && id !== 'new' && id !== 'faces' ? `/team/${id}` : '/team'
  else if (page === 'thread' || page === 'threads') to = page === 'thread' && key.test(id) ? `/threads/${id}` : '/threads?list'
  else if (['board', 'team', 'comms', 'workflows', 'triggers', 'skills', 'reports', 'performance', 'files', 'journal', 'setup', 'projects', 'settings'].includes(page)) to = `/${page}`
  return { project, to }
}
const initial = mobileLink()
if (initial) history.replaceState(null, '', initial.to)

/** The project this page is on. Each tab keeps its own; a new one opens on the last chosen. */
const kept = (s: () => Storage) => { try { return s().getItem('figment:project') } catch { return null } }
export const project = initial?.project || kept(() => sessionStorage) || kept(() => localStorage) || 'main'
export function openProject(id: string, to = '/') { try { sessionStorage.setItem('figment:project', id); localStorage.setItem('figment:project', id) } catch { /* full */ } location.href = to }
try { sessionStorage.setItem('figment:project', project) } catch { /* full */ }

// ---------------------------------------------------------------- for a bug report
export type Trouble = { at: number; text: string; method?: string; path?: string }
/** The last errors of this tab. They stay here unless the person reports a bug. */
export const troubles: Trouble[] = []
export function trouble(text: string, method?: string, path?: string) {
  const same = troubles.findIndex(t => t.text === text && t.method === method && t.path === path); if (same >= 0) troubles.splice(same, 1)
  troubles.push({ at: Date.now(), text: text.slice(0, 1000), method, path }); if (troubles.length > 10) troubles.shift()
}
/** The page the person was on before the one that reports bugs, without the names and numbers in its address. */
export const visited = { page: '' }
export const visit = (path: string) => { if (path !== '/bug') visited.page = '/' + path.split('/').filter(Boolean).map((p, i) => !i || ['new', 'edit', 'faces'].includes(p) ? p : ':id').join('/') }

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response
  try { r = await fetch(path, { method, headers: { 'x-figment': '1', 'x-figment-project': project, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }) }
  catch { trouble('The server cannot be reached.', method, path.split('?')[0]); throw new Error('The server cannot be reached. Check the connection and try again.') }
  const v = await r.json().catch(() => ({ error: `The server answered with ${r.status}.` }))
  if (!r.ok) { const e = v.error ?? `The server answered with ${r.status}.`; trouble(`${r.status} ${e}`, method, path.split('?')[0]); throw Object.assign(new Error(e), { status: r.status }) }
  return v
}

// ---------------------------------------------------------------- small stores
export function store<T>(initial: T) {
  let v = initial; const subs = new Set<() => void>()
  return { get: () => v, set: (n: T | ((o: T) => T)) => { v = typeof n === 'function' ? (n as any)(v) : n; subs.forEach(s => s()) }, sub: (s: () => void) => { subs.add(s); return () => { subs.delete(s) } } }
}
export const useStore = <T,>(s: { get: () => T; sub: (f: () => void) => () => void }) => useSyncExternalStore(s.sub, s.get)
export type Toast = { id: number; text: string; bad?: boolean }
export const toasts = store<Toast[]>([])
export function toast(text: string, bad = false) { const id = Date.now() + Math.random(); toasts.set(t => [...t.slice(-3), { id, text, bad }]); setTimeout(() => toasts.set(t => t.filter(x => x.id !== id)), bad ? 7000 : 3500) }
/** Runs an action and shows its error, if any. */
export const attempt = async <T,>(f: () => Promise<T>, done?: string): Promise<T | undefined> => { try { const v = await f(); if (done) toast(done); return v } catch (e: any) { toast(e.message, true) } }
export const online = store(false)

// ---------------------------------------------------------------- socket
type Listener = (m: any) => void
const listeners = new Set<Listener>(), held = new Map<string, any>()
let ws: WebSocket | undefined, delay = 500
export function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
  ws.onopen = () => { delay = 500; online.set(true); for (const m of held.values()) ws!.send(JSON.stringify(m)); for (const e of entries.values()) void load(e) }
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.t === 'changed') for (const x of entries.values()) if (x.what.some(w => m.what.includes(w))) void load(x); listeners.forEach(l => l(m)) }
  ws.onclose = () => { online.set(false); setTimeout(connect, delay); delay = Math.min(delay * 1.7, 10_000) }
}
export const tell = (m: any) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)) }
/** A subscription that is made again after a reconnect. */
export function hold(key: string, on: any, off: any, l: Listener) { held.set(key, on); tell(on); listeners.add(l); return () => { held.delete(key); tell(off); listeners.delete(l) } }
export const listen = (l: Listener) => { listeners.add(l); return () => { listeners.delete(l) } }

// ---------------------------------------------------------------- cached reads
type Entry = { path: string; data?: any; error?: string; status?: number; subs: Set<() => void>; what: string[]; busy?: boolean; again?: boolean; text?: string }
const entries = new Map<string, Entry>()
async function load(e: Entry) {
  if (!e.subs.size) { entries.delete(e.path); return }
  if (e.busy) { e.again = true; return }
  e.busy = true
  try { const d = await api('GET', e.path), t = JSON.stringify(d); if (t !== e.text || e.error) { e.text = t; e.data = d; e.error = undefined; e.status = undefined; e.subs.forEach(s => s()) } } catch (x: any) { e.error = x.message; e.status = x.status; e.subs.forEach(s => s()) }
  e.busy = false
  if (e.again) { e.again = false; void load(e) }
}
export function useApi<T = any>(path: string | null, what: string[] = []) {
  const [, tick] = useReducer(n => n + 1, 0)
  const key = what.join()
  useEffect(() => {
    if (!path) return
    let e = entries.get(path)
    if (!e) entries.set(path, (e = { path, subs: new Set(), what }))
    e.subs.add(tick); void load(e)
    return () => { e!.subs.delete(tick) }
  }, [path, key])
  const e = path ? entries.get(path) : undefined
  return { data: e?.data as T | undefined, error: e?.error, errorStatus: e?.status, reload: useCallback(() => { const x = path && entries.get(path); if (x) void load(x) }, [path]) }
}

// ---------------------------------------------------------------- threads
export type Item = { id: string; kind: 'user' | 'text' | 'thinking' | 'tool' | 'notice' | 'result'; ts: number; parent?: string; text?: string; images?: string[]; live?: boolean; tone?: string; tool?: { name: string; input: any; result?: string; images?: string[]; error?: boolean; done?: boolean; elapsed?: number; clipped?: boolean }; meta?: any }
export type Ask = { id: string; kind: 'permission' | 'question' | 'plan' | 'help'; tool: string; input: any; title?: string; description?: string; reason?: string; canAlways: boolean; at: number; thread: string; term?: string; backend?: string }
export type View = { id: string; backend: string; /** What pays, as it was chosen and as it was the last time. */ pays: string; used: string; can: Record<string, boolean>; state: 'rest' | 'starting' | 'running' | 'waiting' | 'ready'; model: string; effort: string; mode: string; cwd: string; asks: Ask[]; background: { id: string; label: string; kind: string }[]; context: { used: number; max: number }; retry: string; branches: any[]; agentId?: string; taskId?: number; live: boolean; external: { status: string; app: string; pid: number } | null; queue: { id: number; text: string; images: number }[] }
export function useThread(id: string) {
  const [, tick] = useReducer(n => n + 1, 0)
  const s = useRef<{ items: Map<string, Item>; view?: View; start: number; error?: string }>({ items: new Map(), start: 0 })
  const [more, setMore] = useState(false)
  useEffect(() => {
    s.current = { items: new Map(), start: 0 }
    let frame = 0
    const draw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; tick() }) }
    const off = hold(`thread:${id}`, { t: 'watch', id }, { t: 'unwatch', id }, m => {
      if (m.id !== id) return
      const c = s.current
      if (m.t === 'snapshot') { c.items = new Map(m.items.map((i: Item) => [i.id, i])); c.view = m.view; c.start = m.start; c.error = undefined }
      else if (m.t === 'thread') c.view = m.view
      else if (m.t === 'problem') c.error = m.error
      else if (m.t === 'ops') for (const o of m.ops) {
        if (o[0] === 'put') c.items.set(o[1].id, o[1]); else if (o[0] === 'del') c.items.delete(o[1])
        else { const i = c.items.get(o[1]); if (i) c.items.set(o[1], { ...i, text: (i.text ?? '') + o[2] }) }
      } else return
      draw()
    })
    return () => { off(); cancelAnimationFrame(frame) }
  }, [id])
  const earlier = async () => {
    const c = s.current
    if (!c.start || more) return
    setMore(true)
    await attempt(async () => { const r = await api('GET', `/api/threads/${id}/earlier?before=${c.start}`); const m = new Map<string, Item>(r.items.map((i: Item) => [i.id, i])); for (const [k, v] of c.items) { const o = m.get(k); m.set(k, o?.tool && v.tool ? { ...o, tool: { ...o.tool, ...Object.fromEntries(Object.entries(v.tool).filter(([, x]) => x !== undefined && x !== '')) } as any } : v) } c.items = m; c.start = r.start })
    setMore(false)
  }
  return { items: [...s.current.items.values()], view: s.current.view, error: s.current.error, hasEarlier: s.current.start > 0, earlier, loadingEarlier: more }
}

// ---------------------------------------------------------------- addresses
const here = store(location.pathname + location.search)
addEventListener('popstate', () => here.set(location.pathname + location.search))
addEventListener('hashchange', () => {
  const link = mobileLink()
  if (!link) return
  if (link.project && link.project !== project) return location.reload() // start with fresh project data
  history.replaceState(null, '', link.to)
  here.set(link.to)
  document.querySelector('main')?.scrollTo(0, 0)
})
export function go(to: string, replace = false) { if (to === here.get()) return; history[replace ? 'replaceState' : 'pushState'](null, '', to); here.set(to); if (!replace) document.querySelector('main')?.scrollTo(0, 0) }
export function useRoute() { const u = new URL(useStore(here), location.origin); return { path: u.pathname, parts: u.pathname.split('/').filter(Boolean), q: u.searchParams } }

// ---------------------------------------------------------------- preferences kept in this browser
const PER_PROJECT = ['cwd', 'files-root', 'board-agent']
export function useLocal<T>(key: string, initial: T): [T, (v: T) => void] {
  if (project !== 'main' && PER_PROJECT.includes(key)) key = `${key}@${project}`
  const [v, set] = useState<T>(() => { try { const r = localStorage.getItem(`figment:${key}`); return r === null ? initial : JSON.parse(r) } catch { return initial } })
  return [v, useCallback((n: T) => { set(n); try { localStorage.setItem(`figment:${key}`, JSON.stringify(n)) } catch { /* full */ } }, [key])]
}
// ---------------------------------------------------------------- words
export const ago = (ms: number) => { const s = (Date.now() - ms) / 1000; return s < 45 ? 'now' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 86400 ? `${Math.round(s / 3600)} h` : s < 86400 * 14 ? `${Math.round(s / 86400)} d` : new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }
export const until = (ms: number) => { const s = (ms - Date.now()) / 1000; return s < 60 ? 'in under a minute' : s < 3600 ? `in ${Math.round(s / 60)} min` : s < 86400 ? `in ${Math.round(s / 3600)} h` : `in ${Math.round(s / 86400)} d` }
export const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
export const when = (ms: number) => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
export const span = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min${s % 60 && s < 600 ? ` ${s % 60} s` : ''}` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` }
export const usd = (v: number) => v === 0 ? '$0' : v < 0.01 ? '<$0.01' : `$${v.toFixed(v < 100 ? 2 : 0)}`
export const short = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)
export const folder = (p: string) => p.split('/').filter(Boolean).pop() ?? '/'
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const NAMES: [RegExp, string][] = [[/fable/, 'Fable'], [/opus/, 'Opus'], [/sonnet/, 'Sonnet'], [/haiku/, 'Haiku']]
export const modelName = (id: string) => { const n = NAMES.find(([r]) => r.test(id)); const v = /-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id); return n ? `${n[1]}${v ? ` ${v[1]}${v[2] ? `.${v[2]}` : ''}` : ''}` : id || 'Default model' }
