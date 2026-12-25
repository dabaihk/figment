// Claude Code keeps every session as a JSON-lines file. These can pass 100 MB, so nothing here reads one whole:
// the list reads the ends of each file, and a thread is read backwards in pieces.
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { config } from './config.ts'

export type Item = {
  id: string
  kind: 'user' | 'text' | 'thinking' | 'tool' | 'notice' | 'result'
  ts: number
  parent?: string
  text?: string
  images?: string[]
  live?: boolean
  tone?: 'info' | 'error' | 'agent' | 'back'
  tool?: { name: string; input: any; result?: string; images?: string[]; error?: boolean; done?: boolean; elapsed?: number; clipped?: boolean }
  meta?: Record<string, any>
}
const RESULT_CHARS = 24_000
const projects = () => join(config.claudeDir, 'projects')

// ---------------------------------------------------------------- list
export type SessionFile = { id: string; file: string; size: number; mtime: number; title: string; first: string; last: string; cwd: string; branch: string; model: string }
const seen = new Map<string, SessionFile>()
const SID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/

function slice(file: string, from: number, bytes: number) {
  const fd = openSync(file, 'r')
  try { const b = Buffer.allocUnsafe(bytes); return b.subarray(0, readSync(fd, b, 0, bytes, from)) } finally { closeSync(fd) }
}
const lastField = (text: string, key: string) => {
  const at = text.lastIndexOf(`"${key}":"`)
  if (at < 0) return ''
  const m = /^"(?:[^"\\]|\\.)*"/.exec(text.slice(at + key.length + 3, at + key.length + 1500))
  try { return m ? JSON.parse(m[0]) : '' } catch { return '' }
}
function describe(id: string, file: string, size: number, mtime: number): SessionFile {
  const head = slice(file, 0, Math.min(size, 96_000)).toString('utf8')
  const tail = size > 96_000 ? slice(file, size - 96_000, 96_000).toString('utf8') : head
  let first = '', cwd = ''
  for (const line of head.split('\n')) {
    if (!line.includes('"type":"user"')) continue
    try {
      const d = JSON.parse(line)
      cwd ||= d.cwd ?? ''
      if (d.isMeta) continue
      const t = visibleText(d.message?.content)
      if (t) { first = t.slice(0, 300); break }
    } catch { /* the last line of the slice is cut */ }
  }
  cwd ||= /"cwd":"((?:[^"\\]|\\.)*)"/.exec(head)?.[1] ?? /"cwd":"((?:[^"\\]|\\.)*)"/.exec(tail)?.[1] ?? ''
  const title = lastField(tail, 'customTitle') || lastField(tail, 'aiTitle') || lastField(tail, 'summary') || first.split('\n')[0]
  return { id, file, size, mtime, title: title.slice(0, 160), first, last: lastField(tail, 'lastPrompt').slice(0, 300), cwd, branch: lastField(tail, 'gitBranch'), model: lastField(tail, 'model') }
}
export function listFiles(): SessionFile[] {
  const out: SessionFile[] = []
  let dirs: string[] = []
  try { dirs = readdirSync(projects()) } catch { return out }
  for (const dir of dirs) {
    let names: string[] = []
    try { names = readdirSync(join(projects(), dir)) } catch { continue }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue
      const id = n.slice(0, -6)
      if (!SID.test(id)) continue
      const file = join(projects(), dir, n)
      try {
        const st = statSync(file)
        const old = seen.get(file)
        const s = old && old.size === st.size && old.mtime === st.mtimeMs ? old : describe(id, file, st.size, st.mtimeMs)
        seen.set(file, s)
        out.push(s)
      } catch { /* removed while listing */ }
    }
  }
  return out
}
export function fileOf(id: string): string | undefined {
  if (!SID.test(id)) return
  for (const s of seen.values()) if (s.id === id && existsSync(s.file)) return s.file
  return listFiles().find(s => s.id === id)?.file
}

// ---------------------------------------------------------------- sessions other programs have open
export type External = { pid: number; id: string; status: string; name: string; app: string; since: number }
/** Parent and start time of a process; undefined when it is gone. Linux reads them for free, elsewhere `ps` is asked once per process. */
const parents = new Map<number, number>()
export function processOf(pid: number): { parent: number; start?: string } | undefined {
  if (process.platform === 'linux') {
    try { const stat = readFileSync(`/proc/${pid}/stat`, 'utf8'), f = stat.slice(stat.lastIndexOf(')') + 2).split(' '); return { parent: Number(f[1]), start: f[19] } } catch { return }
  }
  try { process.kill(pid, 0) } catch { parents.delete(pid); return }
  if (!parents.has(pid)) { try { parents.set(pid, Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { timeout: 2000 }).toString().trim())) } catch { return } }
  return { parent: parents.get(pid)! }
}
export function externals(): Map<string, External> {
  const out = new Map<string, External>()
  const dir = join(config.claudeDir, 'sessions')
  let names: string[] = []
  try { names = readdirSync(dir) } catch { return out }
  for (const n of names) {
    if (!/^\d+\.json$/.test(n)) continue
    const pid = Number(n.slice(0, -5))
    const p = processOf(pid)
    if (!p || p.parent === process.pid) continue // gone, or started from here
    try {
      const d = JSON.parse(readFileSync(join(dir, n), 'utf8'))
      // A recycled pid is not the session: the start time must match too.
      if (d.procStart && p.start && String(d.procStart) !== p.start) continue
      out.set(d.sessionId, { pid, id: d.sessionId, status: d.status ?? 'idle', name: d.nameSource && !/^(user|title|custom)/.test(d.nameSource) ? '' : d.name ?? '', app: d.entrypoint ?? 'claude', since: d.statusUpdatedAt ?? d.updatedAt ?? 0 })
    } catch { /* being rewritten */ }
  }
  return out
}

// ---------------------------------------------------------------- one message, as the page shows it
const TAGS = /<(system-reminder|local-command-caveat|command-message|command-args|local-command-stdout|ide_opened_file|ide_selection)\b[^>]*>[\s\S]*?<\/\1>/g
function clean(text: string) {
  const cmd = /<command-name>([\s\S]*?)<\/command-name>/.exec(text)
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)
  let t = text.replace(TAGS, '').replace(/<command-name>[\s\S]*?<\/command-name>/g, '').trim()
  if (cmd) t = `${cmd[1].trim()} ${args?.[1]?.trim() ?? ''}`.trim() + (t ? `\n${t}` : '')
  return t
}
function visibleText(content: any): string {
  if (typeof content === 'string') return clean(content)
  if (!Array.isArray(content)) return ''
  return content.filter(b => b?.type === 'text').map(b => clean(b.text ?? '')).filter(Boolean).join('\n\n')
}
const imagesOf = (content: any): string[] => !Array.isArray(content) ? [] : content
  .filter(b => b?.type === 'image' && b.source?.type === 'base64' && b.source.data?.length < 3_000_000)
  .map(b => `data:${b.source.media_type};base64,${b.source.data}`)

function notice(text: string, id: string, ts: number): Item | undefined {
  const back = /^\s*<side-chat id="([\w-]+)" title="([^"]*)">\n([\s\S]*)\n<\/side-chat>/.exec(text)
  if (back) return { id, kind: 'notice', ts, tone: 'back', text: back[3], meta: { from: back[1], title: back[2] } }
  const tag = /^\s*<(task-notification|agent-message|teammate-message|cross-session-message)\b/.exec(text)
  if (!tag) return
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(text)?.[1]
  const body = summary ?? text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return { id, kind: 'notice', ts, tone: 'agent', text: body.slice(0, 1200) }
}

/** Turns a transcript line or a live SDK message into items. An item with a known id replaces the old one. */
export function toItems(d: any): Item[] {
  const ts = d.timestamp ? Date.parse(d.timestamp) : Date.now()
  const parent = d.parent_tool_use_id ?? undefined
  if (d.type === 'user') {
    const content = d.message?.content
    const out: Item[] = []
    if (Array.isArray(content)) {
      for (const b of content) {
        if (b?.type !== 'tool_result') continue
        const text = typeof b.content === 'string' ? b.content : (b.content ?? []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n')
        out.push({
          id: b.tool_use_id, kind: 'tool', ts, parent,
          tool: { name: '', input: undefined, done: true, error: !!b.is_error, result: text.slice(0, RESULT_CHARS), clipped: text.length > RESULT_CHARS, images: imagesOf(b.content) },
        })
      }
    }
    if (out.length || d.isMeta || d.isSynthetic || d.isCompactSummary) return out
    const raw = typeof content === 'string' ? content : (content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n')
    const n = notice(raw, d.uuid, ts)
    if (n) return [{ ...n, parent }]
    const text = visibleText(content), images = imagesOf(content)
    if (/^\[Request interrupted by user/.test(text)) return [{ id: d.uuid, kind: 'notice', ts, parent, text: 'Stopped' }]
    if (text || images.length) out.push({ id: d.uuid, kind: 'user', ts, parent, text, images })
    return out
  }
  if (d.type === 'assistant') {
    const usage = d.message?.usage
    return (d.message?.content ?? []).flatMap((b: any, i: number): Item[] => {
      const id = `${d.uuid}:${i}`
      const meta = usage && !parent ? { model: d.message.model, context: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) } : undefined
      if (b.type === 'text') return b.text?.trim() ? [{ id, kind: d.isApiErrorMessage || d.error ? 'notice' : 'text', tone: d.isApiErrorMessage || d.error ? 'error' : undefined, ts, parent, text: b.text, meta }] : []
      if (b.type === 'thinking') return b.thinking?.trim() ? [{ id, kind: 'thinking', ts, parent, text: b.thinking }] : []
      if (b.type === 'tool_use' || b.type === 'server_tool_use' || b.type === 'mcp_tool_use') return [{ id: b.id, kind: 'tool', ts, parent, tool: { name: b.name, input: b.input }, meta }]
      return []
    })
  }
  if (d.type === 'attachment' && d.attachment?.type === 'queued_command') {
    const p = d.attachment.prompt
    const raw = typeof p === 'string' ? p : (p ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n')
    const n = notice(raw, d.uuid, ts)
    if (n) return [n]
    const text = clean(raw)
    return text ? [{ id: d.attachment.source_uuid ?? d.uuid, kind: 'user', ts, text, images: imagesOf(p), meta: { steer: true } }] : []
  }
  if (d.type === 'system') {
    if (d.subtype === 'compact_boundary') return [{ id: d.uuid, kind: 'notice', ts, text: 'Earlier messages were summarised to free up context' }]
    if (d.subtype === 'api_error') return [{ id: d.uuid, kind: 'notice', ts, tone: 'error', text: `The API returned an error; retry ${d.retryAttempt} of ${d.maxRetries}` }]
    if (d.subtype === 'informational' && d.content && !d.isMeta) return [{ id: d.uuid, kind: 'notice', ts, text: String(d.content).slice(0, 800) }]
  }
  return []
}

/** Items in order, addressed by id. */
export class Items {
  list: Item[] = []
  private at = new Map<string, Item>()
  /** Applies an item and returns it as it now stands. */
  put(i: Item): Item {
    const old = this.at.get(i.id)
    if (!old) { this.at.set(i.id, i); this.list.push(i); return i }
    if (i.tool && old.tool) {
      old.tool = { ...old.tool, ...Object.fromEntries(Object.entries(i.tool).filter(([k, v]) => v !== undefined && !(k === 'name' && !v))) } as Item['tool']
      if (i.meta) old.meta = { ...old.meta, ...i.meta }
    } else Object.assign(old, i)
    return old
  }
  remove(id: string) { if (this.at.delete(id)) this.list = this.list.filter(i => i.id !== id) }
  get(id: string) { return this.at.get(id) }
}

const WANTED = /"type":"(user|assistant|system|attachment)"/
const SKIP = /^\{"type":"(?!user|assistant|system|attachment)/
export function parseLines(text: string): Item[] {
  const out: Item[] = []
  for (const line of text.split('\n')) {
    if (line.length < 20) continue
    const start = line.slice(0, 400)
    if (SKIP.test(start) || !WANTED.test(line)) continue
    try { const d = JSON.parse(line); if (!d.isSidechain) out.push(...toItems(d)) } catch { /* cut line */ }
  }
  return out
}
/** Reads back from `end` until there are enough items. `start` is where the next, earlier piece ends. */
export function readBack(file: string, end = Infinity, want = 80): { items: Item[]; start: number; end: number } {
  const size = statSync(file).size
  end = Math.min(end, size)
  let from = end, text = ''
  const step = 1_000_000
  for (;;) {
    from = Math.max(0, from - step)
    const b = slice(file, from, end - from)
    const cut = from === 0 ? 0 : b.indexOf(10) + 1
    text = b.subarray(cut).toString('utf8')
    const items = parseLines(text)
    if (items.length >= want || from === 0 || end - from > 16_000_000) return { items, start: from + cut, end }
  }
}
export function readFrom(file: string, from: number): { text: string; end: number } {
  const size = statSync(file).size
  if (size <= from) return { text: '', end: size < from ? size : from }
  let b = slice(file, from, Math.min(size - from, 8_000_000)), last = b.lastIndexOf(10)
  if (last < 0 && size - from > b.length) { b = slice(file, from, Math.min(size - from, 64_000_000)); last = b.lastIndexOf(10) }
  return last < 0 ? { text: '', end: from } : { text: b.subarray(0, last + 1).toString('utf8'), end: from + last + 1 }
}
/** What a subagent did, for the tool call that started it. */
export function subagent(id: string, toolUse: string): Item[] {
  const file = fileOf(id)
  if (!file) return []
  const dir = join(file.slice(0, -6), 'subagents')
  let names: string[] = []
  try { names = readdirSync(dir) } catch { return [] }
  for (const n of names) {
    if (!n.endsWith('.meta.json')) continue
    try {
      if (JSON.parse(readFileSync(join(dir, n), 'utf8')).toolUseId !== toolUse) continue
      const f = join(dir, n.replace('.meta.json', '.jsonl')), size = statSync(f).size
      const text = slice(f, Math.max(0, size - 3_000_000), Math.min(size, 3_000_000)).toString('utf8')
      const items = new Items()
      for (const line of text.split('\n')) { try { for (const i of toItems(JSON.parse(line))) items.put(i) } catch { /* cut line */ } }
      return items.list.slice(-120)
    } catch { /* next */ }
  }
  return []
}
