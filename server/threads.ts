// The thread layer: one thread is one Claude Code session. A thread is either driven from here (a live SDK query),
// open in another program such as the desktop app (then it is followed read-only), or at rest on disk.
import { query, renameSession, type Options, type PermissionResult, type Query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync, watch, type FSWatcher } from 'node:fs'
import { cpus, freemem, totalmem } from 'node:os'
import { EventEmitter } from 'node:events'
import { join, sep } from 'node:path'
import { childEnv, config } from './config.ts'
import { all, insert, one, run, setSetting, setting, update } from './db.ts'
import { bus, changed, emit } from './bus.ts'
import { projectOf } from './projects.ts'
import { questionIn } from './question.ts'
import { endAll, hasJobs, launch, stillRunning } from './processes.ts'
import { externals, fileOf, Items, listFiles, parseLines, readBack, readFrom, toItems, type External, type Item } from './transcripts.ts'

export type Op = ['put', Item] | ['del', string] | ['delta', string, string, Item['kind']]
export type Ask = {
  id: string; kind: 'permission' | 'question' | 'plan' | 'help'; tool: string; input: any; title?: string; description?: string
  reason?: string; canAlways: boolean; at: number; thread: string; /** The terminal opened for it. */ term?: string
}
type PendingAsk = Ask & { suggestions?: any[]; resolve: (r: PermissionResult) => void }
export type Mode = 'default' | 'acceptEdits' | 'plan' | 'auto' | 'dontAsk'
export type TurnResult = {
  ok: boolean; text: string; error: string; cost: number; turns: number; tokensIn: number; tokensOut: number; background: number; interrupted: boolean
}
export class Problem extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status } }

/** Closed to Claude's file tools. This guards against mistakes: a session that may run commands is root and can go round it. */
const FORBIDDEN = ['Read(~/.claude/remote/**)', 'Edit(~/.claude/remote/**)', ...['//etc/figment*/**', '//etc/lonevoyager/**', '//var/lib/figment/**', '//var/lib/figment2/**', '//var/lib/lonevoyager/**'].flatMap(p => [`Read(${p})`, `Edit(${p})`]), ...['//opt/figment*/**', '//opt/lonevoyager/**'].map(p => `Edit(${p})`), 'Read(~/.claude/.credentials.json)', 'Edit(~/.claude/.credentials.json)', `Read(/${config.dataDir}/**)`, `Edit(/${config.dataDir}/**)`, `Edit(/${config.appDir}/**)`, `Edit(/${config.plugins}/**)`]
const HELP = 'ask_for_help'
export const MODES: Mode[] = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk']
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

class Inbox implements AsyncIterable<SDKUserMessage> {
  private waiting: SDKUserMessage[] = []
  private wake?: () => void
  private closed = false
  push(m: SDKUserMessage) { this.waiting.push(m); this.wake?.() }
  close() { this.closed = true; this.wake?.() }
  async *[Symbol.asyncIterator]() {
    for (;;) {
      while (this.waiting.length) yield this.waiting.shift()!
      if (this.closed) return
      await new Promise<void>(r => { this.wake = r })
    }
  }
}

export type StartOptions = {
  cwd: string; prompt: string; images?: string[]; title?: string; model?: string; effort?: string; mode?: Mode
  agentId?: string; taskId?: number; append?: string; budget?: number; allow?: string[]; id?: string; human?: boolean; project?: string
}
/** Who a message comes from. Only what the person typed is marked as theirs; `chain` counts the automatic steps that led here. */
export type From = { human?: boolean; chain?: number; lead?: string }
/** Set by the team layer: the tools every thread gets for working with tasks, agents and reports. */
export const extensions: { mcp?: (t: Thread) => Record<string, any>; spent?: (usd: number) => void; plugins?: (t: Thread) => { path: string; skills: string[] }[]; /** What a session is told about itself, when nobody said so at its start. */ append?: (t: Thread) => string | undefined; listening: (type: string) => boolean } = { listening: () => false }

// ---------------------------------------------------------------- trust
const under = (p: string, r: string) => p === r || p.startsWith(r + sep)
/** Does the folder bring settings that can run things, and has the person agreed to them? Work done there before with Claude Code counts. */
export function trustOf(cwd: string) {
  const brings = ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json'].filter(f => existsSync(join(cwd, f)))
  const mine = new Set(all('select id from threads where mine=1').map(r => r.id))
  const trusted = !brings.length || setting<string[]>('trusted', []).some(r => under(cwd, r)) || under(cwd, config.worktrees) || listFiles().some(f => f.cwd === cwd && !mine.has(f.id))
  return { trusted, brings }
}
export const trust = (cwd: string) => setSetting('trusted', [...new Set([...setting<string[]>('trusted', []), cwd])])

/** It was dealt with: answered, put away, or taken up in another program. */
export function needless(id: string) { if (Number(run(`update threads set needs='' where id=? and needs<>''`, id).changes)) changed('attention') }
let external = new Map<string, External>()
export const externalOf = (id: string) => external.get(id)
const threads = new Map<string, Thread>()
/** Background work that is a part of Claude itself and ends with it. The rest are programs of their own. */
const INSIDE = /agent|workflow|mcp|teammate/
let leaving = false
export const liveThreads = () => [...threads.values()].filter(t => t.q)
export const pendingAsks = (): Ask[] => [...threads.values()].flatMap(t => t.publicAsks())

export class Thread extends EventEmitter {
  state: 'rest' | 'starting' | 'running' | 'waiting' | 'ready' = 'rest'
  items = new Items()
  q?: Query
  asks = new Map<string, PendingAsk>()
  background: { id: string; label: string; kind: string }[] = []
  model = ''; effort = ''; mode: Mode = 'default'; cwd = ''
  context = { used: 0, max: 0 }
  retry = ''
  viewers = 0
  /** What this turn said it needs from the person, and whether the person started it. */
  need = ''; human = false
  chain?: number; made = 0; sides = 0; private notes = 0
  /** Jobs from before a restart. Claude takes them for stopped. */
  private outlived: ReturnType<typeof stillRunning> = []
  /** Dollars this thread has cost since it was opened. */
  spent = 0
  start = 0 // where the earlier part of the transcript ends
  agentId?: string; taskId?: number; append?: string; budget?: number; allow: string[] = []
  /** The project it was started in. A session from elsewhere goes by its folder. */
  home = ''
  get project() { return this.home || projectOf(this.cwd) }
  private inbox?: Inbox
  private streaming: { message: string; ids: Map<number, string>; done: Set<string> } = { message: '', ids: new Map(), done: new Set() }
  private at = 0; private costSeen = 0; private touched = Date.now()
  private watcher?: FSWatcher; private poll?: NodeJS.Timeout
  private interrupted = false; private loaded = false; private stderr = ''
  private pumping?: Promise<void>; private closing?: Promise<void>
  id: string
  constructor(id: string) {
    super(); this.id = id
    const r = one('select * from threads where id=?', id)
    if (r) Object.assign(this, { cwd: r.cwd, model: r.model, effort: r.effort, mode: r.mode, agentId: r.agent_id ?? undefined, taskId: r.task_id ?? undefined, home: r.project })
  }

  // ---- reading
  load() {
    if (this.loaded) return
    this.loaded = true
    const file = fileOf(this.id)
    if (!file) return
    const r = readBack(file)
    for (const i of r.items) this.items.put(i)
    this.start = r.start; this.at = r.end
    this.cwd ||= listFiles().find(f => f.id === this.id)?.cwd ?? config.defaultCwd
    const last = [...this.items.list].reverse().find(i => i.meta?.context)
    if (last) this.context.used = last.meta!.context
  }
  /** While nothing here drives the thread, its file may still grow: another program has it open. */
  follow() {
    if (this.watcher || this.q) return
    const file = fileOf(this.id)
    if (!file) return
    const read = () => {
      if (this.q) return
      try {
        const r = readFrom(file, this.at)
        this.at = r.end
        if (r.text) this.ops(parseLines(r.text).map(i => ['put', i]))
      } catch { /* file moved */ }
    }
    try { this.watcher = watch(file, () => { this.poll ??= setTimeout(() => { this.poll = undefined; read() }, 150) }) } catch { /* no inotify watch left */ }
    read()
  }
  unfollow() { this.watcher?.close(); this.watcher = undefined }

  private ops(ops: Op[]) {
    const out: Op[] = []
    for (const o of ops) {
      if (o[0] === 'put') { if (o[1].tool && o[1].tool.input === undefined && !this.items.get(o[1].id)) continue; out.push(['put', this.items.put(o[1])]) }
      else if (o[0] === 'del') { this.items.remove(o[1]); out.push(o) }
      else {
        const old = this.items.get(o[1])
        if (old) old.text = (old.text ?? '') + o[2]
        out.push(o)
      }
    }
    if (out.length) this.emit('ops', out)
  }
  private set(state: Thread['state']) {
    if (this.state === state) return
    this.state = state
    this.touched = Date.now()
    const main = one('select parent_id from threads where id=?', this.id)?.parent_id
    if (main) threads.get(main)?.emit('state') // it shows its branches
    this.announce()
  }
  announce() { this.emit('state'); changed('threads') }
  publicAsks(): Ask[] { return [...this.asks.values()].map(({ resolve, suggestions, ...a }) => a) }
  view() {
    const ext = externalOf(this.id)
    return {
      id: this.id, state: this.state, model: this.model, effort: this.effort, mode: this.mode, cwd: this.cwd, asks: this.publicAsks(),
      branches: all('select id, title, branch, parent_at at, merged_at merged, archived, created_at from threads where parent_id=? order by created_at', this.id).map(b => ({ ...b, state: threads.get(b.id)?.q ? threads.get(b.id)!.state : 'rest' })),
      background: this.background, context: this.context, retry: this.retry, agentId: this.agentId, taskId: this.taskId, live: !!this.q,
      external: ext && !this.q ? ext : null, queue: all('select id, text, images from queue where thread_id=? order by position', this.id).map(r => ({ ...r, images: JSON.parse(r.images).length })),
    }
  }

  // ---- driving
  private async open(resume: boolean) {
    if (this.q) return
    if (leaving) throw new Problem('Figment is restarting. Try again in a moment.', 503)
    await this.closing
    await makeRoom()
    const ext = externalOf(this.id)
    if (resume && ext) throw new Problem(`This session is open in ${appName(ext.app)}. Close it there, or fork it to continue here.`, 409)
    this.load(); this.unfollow()
    if (!existsSync(this.cwd)) throw new Problem(`The folder ${this.cwd} no longer exists.`)
    this.set('starting')
    this.stderr = ''; this.costSeen = 0; this.notes = 0; this.outlived = resume ? stillRunning(this.id) : []
    const inbox = (this.inbox = new Inbox())
    const hook = (name: string) => [{ hooks: [async (input: any) => { this.hook(name, input); return {} }] }]
    const plugins = extensions.plugins?.(this) ?? []
    const options: Options = {
      cwd: this.cwd, ...(resume ? { resume: this.id } : { sessionId: this.id }),
      pathToClaudeCodeExecutable: config.claudePath || undefined,
      env: childEnv({ CLAUDE_AGENT_SDK_CLIENT_APP: 'figment/0.1', CLAUDE_CODE_ENABLE_TODO_TOOLS: '1', /* the captain may take hours to help */ CLAUDE_CODE_SDK_MCP_TOOL_IDLE_TIMEOUT: '100000000' }),
      model: this.model || undefined, effort: (this.effort || undefined) as any, permissionMode: this.mode as any,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: this.append ?? extensions.append?.(this) } as any,
      // A repository can bring hooks and tools of its own, which run without asking. They load only where that was agreed to.
      settingSources: trustOf(this.cwd).trusted ? ['user', 'project', 'local'] : ['user'], includePartialMessages: true, enableFileCheckpointing: true, agentProgressSummaries: true,
      thinking: { type: 'adaptive', display: 'summarized' }, maxBudgetUsd: this.budget || undefined,
      plugins: plugins.map(p => ({ type: 'local' as const, path: p.path })),
      allowedTools: ['mcp__crew', ...plugins.flatMap(p => [`Read(/${p.path}/**)`, ...p.skills.map(s => `Skill(${s})`)]), ...this.allow], disallowedTools: FORBIDDEN,
      mcpServers: extensions.mcp?.(this),
      canUseTool: (tool, input, o) => this.ask(tool, input, o),
      hooks: Object.fromEntries(['PostToolUse', 'PostToolUseFailure', 'Stop', 'SubagentStop', 'SessionStart', 'SessionEnd', 'UserPromptSubmit', 'Notification', 'PreCompact'].map(n => [n, hook(n)])),
      spawnClaudeCodeProcess: o => launch(this.id, o, d => { this.stderr = (this.stderr + d).slice(-4000) }),
    }
    const q = (this.q = query({ prompt: inbox, options }))
    this.pumping = this.pump(q)
    void this.introduce(q)
  }
  private async introduce(q: Query) {
    try {
      const init = await q.initializationResult()
      if (init.models?.length) setSetting('models', init.models)
      if (init.commands?.length) { setSetting(`commands:${this.cwd}`, init.commands); this.emit('state') }
    } catch { /* the pump reports a failed start */ }
  }
  private hook(name: string, input: any) {
    const type = `hook.${name}`
    if (!extensions.listening(type)) return
    emit(type, `${name}${input.tool_name ? ` · ${input.tool_name}` : ''}`, { tool: input.tool_name, input: JSON.stringify(input.tool_input ?? '').slice(0, 2000), agent: this.agentId, thread: this.id, cwd: this.cwd, project: this.project }, this.id)
  }
  private async pump(q: Query) {
    let failure = ''
    try { for await (const m of q) { if (this.q !== q) break; this.take(m as any) } } catch (e: any) {
      await new Promise(r => setTimeout(r, 100)); const why = this.stderr.trim().split('\n').slice(-3).join('\n') // its last words may arrive after it
      failure = String(e?.message ?? e) + (why ? `\n${why}` : '')
    }
    if (this.q !== q || leaving) return // closed on purpose
    this.release(failure)
  }
  /** The process is gone or on its way out: settle whatever still waits for it. */
  private release(failure: string) {
    this.q = undefined; this.inbox = undefined
    for (const a of this.asks.values()) a.resolve({ behavior: 'deny', message: 'The session ended.' })
    this.asks.clear(); this.background = []
    const busy = this.state === 'running' || this.state === 'waiting' || this.state === 'starting', interrupted = this.interrupted
    this.interrupted = false; this.retry = ''
    if (failure || busy) {
      const text = failure || this.stderr.trim().split('\n').pop() || 'The session ended before the turn finished.'
      if (!interrupted) this.ops([['put', { id: randomUUID(), kind: 'notice', tone: 'error', ts: Date.now(), text }]])
      if (busy) this.emit('turn', { ok: false, text: '', error: text, cost: 0, turns: 0, tokensIn: 0, tokensOut: 0, background: 0, interrupted } satisfies TurnResult)
    }
    this.set('rest')
    if (!this.closing) this.settle()
  }
  private settle() {
    if (this.q) return
    try { const f = fileOf(this.id); if (f) this.at = statSync(f).size } catch { /* never written */ }
    if (this.viewers) this.follow()
  }

  private take(m: any) {
    this.touched = Date.now()
    if (m.type === 'stream_event') { if (!m.parent_tool_use_id) this.stream(m.event); return }
    if (m.type === 'assistant') {
      if (!m.parent_tool_use_id && this.state !== 'waiting') this.set('running')
      const ops: Op[] = []
      if (!m.parent_tool_use_id && m.message.id === this.streaming.message) {
        for (const b of m.message.content) {
          const kind = b.type === 'tool_use' ? 'tool' : b.type
          const hit = [...this.streaming.ids.values()].find(id => !this.streaming.done.has(id) && this.items.get(id)?.kind === kind)
          if (hit) { this.streaming.done.add(hit); ops.push(['del', hit]) }
        }
      }
      for (const i of toItems(m)) { ops.push(['put', i]); if (i.meta?.context) this.context.used = i.meta.context }
      this.ops(ops)
      return
    }
    if (m.type === 'user') { if (!m.isReplay) this.ops(toItems(m).map(i => ['put', i])); return }
    if (m.type === 'tool_progress') { const i = this.items.get(m.tool_use_id); if (i?.tool) this.ops([['put', { ...i, tool: { ...i.tool, elapsed: m.elapsed_time_seconds } }]]); return }
    if (m.type === 'rate_limit_event') { const l = setting<any>('limits', {}); l[m.rate_limit_info.rateLimitType ?? 'other'] = { ...m.rate_limit_info, at: Date.now() }; setSetting('limits', l); changed('account'); return }
    // A note is answered with an empty result of its own, and so is word of a job from before a restart. Neither is a turn.
    if (m.type === 'result' && !m.num_turns && !m.is_error) { if (m.origin?.kind === 'task-notification') return; if (this.notes) { this.notes--; return } }
    if (m.type === 'result') return this.finish(m)
    if (m.type !== 'system') return
    if (m.subtype === 'init') { this.model ||= ''; this.context.max = /haiku-4/.test(m.model) ? 200_000 : 1_000_000; this.save({}); if (this.state === 'starting') this.set('ready') }
    else if (m.subtype === 'status') { if (m.permissionMode && m.permissionMode !== this.mode) { this.mode = m.permissionMode; this.save({ mode: this.mode }); this.emit('state') } this.retry = m.status === 'compacting' ? 'Summarising earlier messages' : ''; this.emit('state') }
    else if (m.subtype === 'background_tasks_changed') { this.background = m.tasks.filter((t: any) => !t.ambient).map((t: any) => ({ id: t.task_id, label: t.description, kind: t.task_type })); hasJobs(this.id, this.jobs()); this.emit('state') }
    else if (m.subtype === 'api_retry') { this.retry = `Waiting to retry (${m.attempt} of ${m.max_retries})`; this.emit('state') }
    else if (m.subtype === 'task_progress' && m.tool_use_id) { const i = this.items.get(m.tool_use_id); if (i) this.ops([['put', { ...i, meta: { ...i.meta, progress: m.summary ?? m.description, tools: m.usage?.tool_uses, tokens: m.usage?.total_tokens } }]]) }
    else this.ops(toItems(m).map(i => ['put', i]))
  }
  private stream(e: any) {
    const s = this.streaming
    if (e.type === 'message_start') { if (this.state !== 'waiting') this.set('running'); if (this.retry) { this.retry = ''; this.emit('state') } this.streaming = { message: e.message.id, ids: new Map(), done: new Set() } }
    else if (e.type === 'content_block_start') {
      const b = e.content_block, kind = b.type === 'text' ? 'text' : b.type === 'thinking' ? 'thinking' : b.type === 'tool_use' ? 'tool' : ''
      if (!kind) return
      const id = `live:${s.message}:${e.index}`
      s.ids.set(e.index, id)
      this.ops([['put', { id, kind: kind as Item['kind'], ts: Date.now(), live: true, text: '', ...(kind === 'tool' ? { tool: { name: b.name, input: {} } } : {}) }]])
    } else if (e.type === 'content_block_delta') {
      const id = s.ids.get(e.index), t = e.delta.text ?? e.delta.thinking
      if (id && t) this.ops([['delta', id, t, e.delta.text ? 'text' : 'thinking']])
    }
  }
  private finish(m: any) {
    const cost = Math.max(0, (m.total_cost_usd ?? 0) - this.costSeen)
    this.costSeen = m.total_cost_usd ?? this.costSeen; this.spent += cost
    // Anything still streaming was cut off.
    this.ops([...this.streaming.ids.values()].filter(id => this.items.get(id)?.live).map(id => ['del', id]))
    const u = m.usage ?? {}
    const failed = m.is_error || m.subtype !== 'success'
    const text = m.subtype === 'success' ? m.result ?? '' : ''
    const error = failed ? (m.errors?.join('\n') || m.result || m.subtype.replaceAll('_', ' ')) : ''
    const seen = this.items.list.slice(-3).some(i => i.text && error && i.text.includes(error.slice(0, 80)))
    if (failed && error && !this.interrupted && !seen) this.ops([['put', { id: m.uuid, kind: 'notice', tone: 'error', ts: Date.now(), text: error }]])
    this.ops([['put', { id: `${m.uuid}:r`, kind: 'result', ts: Date.now(), meta: { cost, ms: m.duration_ms, turns: m.num_turns } }]])
    run('update threads set cost=cost+?, active_at=?, unread=? where id=?', cost, Date.now(), this.viewers ? 0 : 1, this.id)
    if (leaving) return // cut off by the restart: the next start takes it up again
    const result: TurnResult = { ok: !failed, text, error, cost, turns: m.num_turns ?? 0, tokensIn: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), tokensOut: u.output_tokens ?? 0, background: this.background.length, interrupted: this.interrupted }
    // It stands still until the person answers, also when nothing but its last words say so.
    const need = failed ? '' : this.need || (this.human ? questionIn(text) : '')
    this.need = ''
    if (need) { run('update threads set needs=?, needs_at=? where id=?', need, Date.now(), this.id); changed('attention') }
    // Nobody waits for help any more once the turn is over.
    for (const a of [...this.asks.values()]) if (a.kind === 'help') a.resolve({ behavior: 'deny', message: 'The turn ended.' })
    this.interrupted = false; this.retry = ''
    this.set('ready')
    if (!this.agentId && this.chain !== undefined) extensions.spent?.(cost)
    if (!this.agentId) emit('thread.finished', `${this.title()} finished a turn`, { thread: this.id, project: this.project, ok: result.ok, text: text.slice(0, 1500), ...(this.chain !== undefined ? { depth: this.chain } : {}) }, this.id)
    this.emit('turn', result)
    void this.q?.getContextUsage().then(c => { this.context = { used: c.totalTokens, max: c.rawMaxTokens || c.maxTokens }; this.emit('state') }).catch(() => {})
    this.next()
  }

  private ask(tool: string, input: any, o: any): Promise<PermissionResult> {
    return new Promise(resolve => {
      const kind = tool === 'AskUserQuestion' ? 'question' : tool === 'ExitPlanMode' ? 'plan' : tool === HELP ? 'help' : 'permission'
      const id = o.requestId ?? randomUUID()
      const done = (r: PermissionResult) => {
        if (!this.asks.delete(id)) return
        resolve(r)
        this.set(this.asks.size ? 'waiting' : 'running'); this.announce(); changed('asks')
      }
      this.asks.set(id, { id, kind, tool, input, title: o.title, description: o.description, reason: o.decisionReason, canAlways: !!o.suggestions?.length && !o.suppressAlwaysAllowRule, suggestions: o.suggestions, at: Date.now(), thread: this.id, resolve: done })
      o.signal?.addEventListener('abort', () => done({ behavior: 'deny', message: 'Stopped.' }))
      this.set('waiting'); this.announce(); changed('asks')
      emit('thread.needs_you', kind === 'question' ? `${this.title()} has a question` : kind === 'plan' ? `${this.title()} has a plan to approve` : kind === 'help' ? `${this.title()} needs a hand` : `${this.title()} asks to use ${tool}`, { thread: this.id, project: this.project, ask: id, kind, tool, agent: this.agentId }, this.id)
    })
  }
  /** Something only the person can do. It stands still until they did it, or said that they will not. */
  async help(input: { need: string; why: string; command?: string }, signal?: AbortSignal) { const r = await this.ask(HELP, input, { signal }); return r.behavior === 'allow' ? { done: true, words: String(r.updatedInput?.said ?? '') } : { done: false, words: r.message } }
  /** Asks the person for a yes to something Figment itself will carry out. */
  async consent(tool: string, input: any, title: string, description: string, signal?: AbortSignal) { const r = await this.ask(tool, input, { title, description, signal }); return r.behavior === 'allow' ? { yes: true, words: '' } : { yes: false, words: r.message } }
  answer(askId: string, a: { decision: 'allow' | 'always' | 'deny'; message?: string; answers?: Record<string, string>; mode?: Mode }) {
    const ask = this.asks.get(askId)
    if (!ask) throw new Problem('That request was already answered.', 409)
    if (a.decision === 'deny') return ask.resolve({ behavior: 'deny', message: a.message?.trim() || (ask.kind === 'plan' ? 'The user wants the plan changed. Ask what to change.' : ask.kind === 'help' ? 'They gave no reason.' : 'The user declined this. Do not retry it as it is.') })
    if (ask.kind === 'question') return ask.resolve({ behavior: 'allow', updatedInput: { ...ask.input, answers: a.answers ?? {} } })
    if (ask.kind === 'help') return ask.resolve({ behavior: 'allow', updatedInput: { said: a.message?.trim() ?? '' } })
    const mode = a.mode && MODES.includes(a.mode) ? a.mode : ask.kind === 'plan' ? 'acceptEdits' : undefined
    if (mode) { this.mode = mode; this.save({ mode }) }
    ask.resolve({ behavior: 'allow', updatedInput: ask.input, updatedPermissions: [...(a.decision === 'always' ? (ask.suggestions ?? []).map(s => ({ ...s, destination: 'session' })) : []), ...(mode ? [{ type: 'setMode', mode, destination: 'session' } as any] : [])] })
  }

  title() { return one('select title from threads where id=?', this.id)?.title || listFiles().find(f => f.id === this.id)?.title || 'A session' }
  private save(patch: Record<string, any>) {
    const now = Date.now()
    if (!one('select id from threads where id=?', this.id)) insert('threads', { id: this.id, cwd: this.cwd, model: this.model, effort: this.effort, mode: this.mode, agent_id: this.agentId, task_id: this.taskId, project: this.home, mine: 1, created_at: now, active_at: now, ...patch })
    else update('threads', 'id', this.id, { mine: 1, active_at: now, ...patch })
    changed('threads')
  }

  /** `how`: queue waits for the turn to end; steer reaches Claude between two steps of the running turn; stop interrupts first. */
  async send(text: string, images: string[] = [], how: 'queue' | 'steer' | 'stop' = 'queue', from: From = {}) {
    text = text.trim()
    if (!text && !images.length) throw new Problem('Write a message first.')
    const busy = this.state === 'running' || this.state === 'waiting' || this.state === 'starting'
    if (busy && how === 'queue') {
      insert('queue', { thread_id: this.id, text, images, human: from.human ? 1 : 0, chain: from.chain ?? -1, position: Date.now(), created_at: Date.now() })
      this.emit('state'); return
    }
    if (busy && how === 'stop') await this.stop()
    if (!this.q) await this.open(!!fileOf(this.id))
    this.push(text, images, busy && how === 'steer', from)
  }
  private push(text: string, images: string[], steer: boolean, from: From) {
    if (from.human) { this.chain = undefined; this.made = this.sides = 0 } else if (from.chain !== undefined) this.chain = from.chain
    if (!steer) { this.human = !!from.human; this.need = '' }
    needless(this.id)
    const uuid = randomUUID()
    const content: any[] = images.map(d => { const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/s.exec(d); if (!m) throw new Problem('Only PNG, JPEG, GIF and WebP images can be attached.'); return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } } })
    if (this.outlived.length) content.push({ type: 'text', text: `<system-reminder>The program around this session was restarted. Background commands of yours outlived it and are still running, whatever a notification says about them: ${this.outlived.map(o => `${o.jobs.map(j => `"${j}"`).join(', ')} (process ${o.pids.join(', ')})`).join('; ')}. You will not be told when they end; look at their output file or process. Do not start them a second time.</system-reminder>` })
    this.outlived = []
    if (from.lead) content.push({ type: 'text', text: from.lead })
    if (text) content.push({ type: 'text', text })
    this.inbox!.push({ type: 'user', uuid, parent_tool_use_id: null, message: { role: 'user', content }, priority: steer ? 'next' : undefined, ...(from.human ? { origin: { kind: 'human' } } : {}) } as any)
    this.ops([['put', { id: uuid, kind: 'user', ts: Date.now(), text, images, meta: steer ? { steer: true } : undefined }]])
    this.save({}); this.set('running')
  }
  /** Adds what came of a branch, without starting a turn. */
  async note(from: string, title: string, text: string) {
    if (!this.q) await this.open(!!fileOf(this.id))
    const uuid = randomUUID(), message = { role: 'user', content: [{ type: 'text', text: `<side-chat id="${from}" title="${title.replace(/["<>\n]/g, ' ')}">\n${text.trim().replaceAll('</side-chat', '< /side-chat')}\n</side-chat>` }] }
    this.notes++
    this.inbox!.push({ type: 'user', uuid, parent_tool_use_id: null, message, shouldQuery: false } as any)
    this.ops(toItems({ type: 'user', uuid, message }).map(i => ['put', i]))
    this.save({}); if (this.state === 'starting') this.set('ready')
  }
  private next() {
    const r = one('select * from queue where thread_id=? order by position limit 1', this.id)
    if (!r || !this.q || this.state !== 'ready') return
    run('delete from queue where id=?', r.id)
    this.push(r.text, JSON.parse(r.images), false, { human: !!r.human, chain: r.chain >= 0 ? r.chain : undefined }); this.emit('state')
  }
  async stop() {
    if (!this.q) return
    this.interrupted = true
    const q = this.q
    const settled = new Promise<void>(r => { if (this.state === 'ready') r(); else { this.once('turn', () => r()); setTimeout(r, 8000) } })
    for (const a of [...this.asks.values()]) a.resolve({ behavior: 'deny', message: 'Stopped by the user.', interrupt: true })
    await q.interrupt().catch(() => {})
    await settled
  }
  /** Ends the Claude process. The transcript stays, so the thread can be continued later. */
  close(): Promise<void> {
    const q = this.q
    if (!q) return this.closing ?? Promise.resolve()
    // Ending the input lets Claude write out its transcript and leave by itself; the kill is for when it does not.
    const inbox = this.inbox, busy = this.state !== 'ready', timer = setTimeout(() => q.close(), busy ? 0 : 4000)
    const closing = (this.closing = (this.pumping ?? Promise.resolve()).then(() => { clearTimeout(timer); if (this.closing === closing) this.closing = undefined; this.settle() }))
    this.interrupted = true
    this.release('')
    inbox?.close()
    return closing
  }
  async configure(p: { model?: string; effort?: string; mode?: Mode }) {
    if (p.mode && !MODES.includes(p.mode)) throw new Problem('Unknown permission mode.')
    if (p.effort && !EFFORTS.includes(p.effort)) throw new Problem('Unknown effort level.')
    if (p.model !== undefined && p.model !== this.model) { await this.q?.setModel(p.model || undefined); this.model = p.model }
    if (p.mode && p.mode !== this.mode) { await this.q?.setPermissionMode(p.mode as any); this.mode = p.mode }
    if (p.effort !== undefined && p.effort !== this.effort) { await this.q?.applyFlagSettings({ effortLevel: p.effort || undefined } as any); this.effort = p.effort }
    this.save({ model: this.model, effort: this.effort, mode: this.mode }); this.emit('state')
  }
  /** What it runs in the background as a program of its own, not as a part of Claude. */
  jobs() { return this.background.filter(b => !INSIDE.test(b.kind)).map(b => b.label) }
  idle(ms: number) { return this.q && this.state === 'ready' && !this.background.length && Date.now() - this.touched > ms }
  lastTouched() { return this.touched }
}
/** On the way out: ends every session, and leaves the jobs they run in the background alone. */
export async function leave() {
  leaving = true
  // An interrupt ends the command a session waits for, which would otherwise go on with nobody waiting.
  const busy = liveThreads().filter(t => t.jobs().length && t.state !== 'ready').map(t => t.q!.interrupt().catch(() => {}))
  await Promise.race([Promise.all(busy), new Promise(r => setTimeout(r, 1500))])
  await endAll()
}
const appName = (a: string) => a.includes('desktop') ? 'the Claude desktop app' : a.includes('vscode') ? 'VS Code' : 'another Claude Code window'

// ---------------------------------------------------------------- how much runs side by side
export const freeMemory = () => { try { return Number(/MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'))![1]) * 1024 } catch { return freemem() } }
/** Every session is a Claude process of its own. Their number follows the machine unless the captain fixed one, and some places are kept for the captain. */
export function capacity() {
  const auto = Math.max(6, cpus().length * 4), max = setting('max_live', 0) || config.maxLive || auto
  return { max, crew: Math.min(max, setting('max_crew', 0) || config.maxTeamRuns || Math.max(1, max - 2)), auto }
}
export const lowMemory = () => freeMemory() < (config.keepFree || Math.max(900e6, totalmem() / 10))
const idleOnes = () => liveThreads().filter(t => t.idle(0)).sort((a, b) => a.lastTouched() - b.lastTouched())
/** Whether one more may start now, counting the idle ones as free: they close for it, and open again when needed. */
export const hasRoom = () => { if (leaving) return false; const idle = idleOnes().length; return liveThreads().length - idle < capacity().max && (!lowMemory() || idle > 0) }
async function makeRoom() {
  const { max } = capacity(), full = liveThreads().length >= max
  if (!full && !lowMemory()) return
  const idle = idleOnes()[0]
  if (!idle) throw new Problem(full ? `All ${max} sessions are busy. Stop one, or allow more under Settings.` : 'This server is short of memory, so nothing new starts. Stop a session, or wait for one to finish.', 429)
  void idle.close()
}
export function thread(id: string): Thread {
  let t = threads.get(id)
  if (!t) {
    if (!fileOf(id) && !one('select id from threads where id=?', id)) throw new Problem('That session does not exist.', 404)
    threads.set(id, (t = new Thread(id)))
  }
  return t
}
export async function startThread(o: StartOptions): Promise<Thread> {
  const t = new Thread(o.id ?? randomUUID())
  Object.assign(t, { cwd: o.cwd, model: o.model ?? '', effort: o.effort ?? '', mode: o.mode ?? 'default', agentId: o.agentId, taskId: o.taskId, append: o.append, budget: o.budget, allow: o.allow ?? [], home: o.project ?? '' })
  threads.set(t.id, t)
  insert('threads', { id: t.id, title: o.title || o.prompt.trim().split('\n')[0].slice(0, 90), cwd: o.cwd, model: t.model, effort: t.effort, mode: t.mode, agent_id: o.agentId, task_id: o.taskId, project: t.home, mine: 1, created_at: Date.now(), active_at: Date.now() })
  try { await t.send(o.prompt, o.images, 'queue', { human: o.human }) } catch (e) { threads.delete(t.id); run('delete from threads where id=?', t.id); throw e }
  return t
}
/** Moves an idle session from the program that has it open to here: that program's process ends, the session stays. */
export async function takeOver(id: string) {
  const e = externals().get(id) // read again: the list may be seconds old
  if (!e) { external.delete(id); threads.get(id)?.emit('state'); return }
  if (e.status !== 'idle') throw new Problem(`It is working in ${appName(e.app)} right now. Wait until that turn ends, or fork it.`, 409)
  process.kill(e.pid, 'SIGTERM')
  for (let n = 0; externals().has(id); n++) { if (n > 60) throw new Problem(`${appName(e.app)} did not let go of the session. Close it there, or fork it.`, 409); await new Promise(r => setTimeout(r, 100)) }
  external.delete(id); threads.get(id)?.emit('state'); changed('threads')
  emit('thread.moved', `${thread(id).title()} was moved here from ${appName(e.app)}`, { thread: id, project: thread(id).project }, id)
}
export async function rename(id: string, title: string) {
  title = title.trim().slice(0, 160)
  if (!title) throw new Problem('Give the session a name.')
  const t = thread(id); t.load(); row(t)
  update('threads', 'id', id, { title })
  // A session another program holds is renamed here only: its file is that program's to write.
  if (!externalOf(id) && fileOf(id)) await renameSession(id, title, { dir: t.cwd }).catch(() => {})
  changed('threads')
}
function row(t: Thread) {
  if (!one('select id from threads where id=?', t.id)) insert('threads', { id: t.id, cwd: t.cwd || config.defaultCwd, mode: 'default', created_at: Date.now(), active_at: Date.now() })
}
export function mark(id: string, p: { pinned?: boolean; archived?: boolean; unread?: boolean }) {
  const t = thread(id); if (!t.cwd) t.load(); row(t); update('threads', 'id', id, p); if (p.archived) needless(id); changed('threads')
}
/** For a session that may never have been opened here. */
export const projectOfThread = (id: string, cwd?: string) => one('select project from threads where id=?', id)?.project || projectOf(cwd ?? listFiles().find(f => f.id === id)?.cwd ?? '')
export function listThreads(project?: string) {
  const rows = new Map(all('select * from threads').map(r => [r.id, r]))
  const mineOnly = (cwd: string) => !config.onlyRoots || [...config.roots, config.worktrees, config.projects].some(r => under(cwd, r))
  const out = listFiles().filter(f => rows.has(f.id) || mineOnly(f.cwd ?? '')).map(f => {
    const r = rows.get(f.id); rows.delete(f.id)
    const t = threads.get(f.id), ext = externalOf(f.id)
    return {
      id: f.id, project: r?.project || projectOf(f.cwd || r?.cwd || ''), title: r?.title || ext?.name || f.title || 'Untitled session', cwd: f.cwd || r?.cwd || '', branch: f.branch, model: t?.model || r?.model || f.model, size: f.size, last: f.last,
      active: Math.max(f.mtime, r?.active_at && r?.mine ? r.active_at : 0), pinned: !!r?.pinned, archived: !!r?.archived, unread: !!r?.unread, mine: !!r?.mine, agentId: r?.agent_id ?? null, taskId: r?.task_id ?? null, parentId: r?.parent_id ?? null, split: r?.branch ?? '', born: r?.created_at ?? 0, merged: !!r?.merged_at, cost: r?.cost ?? 0,
      state: t?.q ? t.state : 'rest', asks: t?.asks.size ?? 0, external: ext && !t?.q ? { status: ext.status, app: appName(ext.app) } : null,
    }
  })
  for (const r of rows.values()) {
    const t = threads.get(r.id)
    if (t?.q) out.push({ id: r.id, project: r.project || projectOf(r.cwd), title: r.title, cwd: r.cwd, branch: '', model: r.model, size: 0, last: '', active: r.active_at, pinned: !!r.pinned, archived: !!r.archived, unread: false, mine: true, agentId: r.agent_id, taskId: r.task_id, parentId: r.parent_id, split: r.branch, born: r.created_at, merged: !!r.merged_at, cost: r.cost, state: t.state, asks: t.asks.size, external: null })
  }
  return out.filter(t => !project || t.project === project).sort((a, b) => b.active - a.active)
}
export const models = () => setting<any[]>('models', [])
export const commands = (cwd: string) => setting<any[]>(`commands:${cwd}`, [])

export function watchSessions() {
  const look = () => {
    const now = externals()
    for (const t of liveThreads()) now.delete(t.id) // our own processes
    for (const [id, e] of now) {
      const before = external.get(id)
      if (before?.status !== e.status) {
        if (e.status === 'busy') needless(id)
        threads.get(id)?.emit('state'); changed('threads')
        if (before?.status === 'busy' && e.status === 'idle') emit('session.idle', `${e.name || 'A session'} finished in ${appName(e.app)}`, { thread: id, project: projectOfThread(id), name: e.name, app: e.app }, id)
      }
    }
    for (const id of external.keys()) if (!now.has(id)) { threads.get(id)?.emit('state'); changed('threads') }
    external = now
  }
  look()
  setInterval(look, 2500).unref()
  setInterval(() => {
    for (const t of liveThreads()) if (t.idle(config.idleMinutes * 60_000)) void t.close()
    for (const [id, t] of threads) if (!t.q && !t.viewers && Date.now() - t.lastTouched() > 600_000) { t.unfollow(); threads.delete(id) }
  }, 30_000).unref()
}
bus.setMaxListeners(200)
