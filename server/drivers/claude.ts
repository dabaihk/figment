// The driver for Claude Code, through the Claude Agent SDK. Nothing else in the server imports the SDK.
import { createSdkMcpServer, forkSession, query, renameSession, tool, type Options, type PermissionResult, type Query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { childEnv, config } from '../config.ts'
import { claudeKey } from '../login.ts'
import { launch } from '../processes.ts'
import { claudeRules } from '../private.ts'
import { externals, fileOf, listFiles, parseLines, readBack, readFrom, subagent, toItems } from '../transcripts.ts'
import type { Access, Answer, Driver, Event, Item, Message, Mode, Note, Op, Session, Setup } from './driver.ts'

/** Background work that is a part of Claude itself and ends with it. The rest are programs of their own. */
const INSIDE = /agent|workflow|mcp|teammate/
const HOOKS = ['PostToolUse', 'PostToolUseFailure', 'Stop', 'SubagentStop', 'SessionStart', 'SessionEnd', 'UserPromptSubmit', 'Notification', 'PreCompact']
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}/
const APP = { CLAUDE_AGENT_SDK_CLIENT_APP: 'figment/0.1' }

class Inbox implements AsyncIterable<SDKUserMessage> {
  private waiting: SDKUserMessage[] = []
  private wake?: () => void
  private closed = false
  push(m: SDKUserMessage) { this.waiting.push(m); this.wake?.() }
  close() { this.closed = true; this.wake?.() }
  /** Nothing goes out before this. */
  checked: Promise<unknown> = Promise.resolve()
  async *[Symbol.asyncIterator]() {
    await this.checked
    for (;;) {
      while (this.waiting.length) yield this.waiting.shift()!
      if (this.closed) return
      await new Promise<void>(r => { this.wake = r })
    }
  }
}

class ClaudeSession implements Session {
  ended: Promise<void>
  private q: Query
  private inbox = new Inbox()
  private closed = false; private stderr = ''; private costSeen = 0
  /** The login pays for it, and not a key. */
  private login: boolean; private access: Access; private refused = ''; private model = ''; private spentPlan = false
  /** Notes that were added and not yet answered. */
  private notes = 0
  /** The parts of the message that is being written, by their place in it, and those that have come whole or were cut off. */
  private streaming: { message: string; parts: Map<number, { id: string; kind: Item['kind'] }>; done: Set<string> } = { message: '', parts: new Map(), done: new Set() }
  private on: (e: Event) => void
  constructor(s: Setup, on: (e: Event) => void) {
    this.on = on; this.access = s.access; this.login = !s.access.billed
    const hook = (name: string) => [{ hooks: [async (input: any) => { on({ type: 'hook', name, input }); return {} }] }]
    const options: Options = {
      cwd: s.cwd, ...(s.resume ? { resume: s.id } : { sessionId: s.id }),
      pathToClaudeCodeExecutable: config.claudePath || undefined,
      env: childEnv({ ...s.access.env, ...APP, CLAUDE_CODE_ENABLE_TODO_TOOLS: '1', /* the captain may take hours to help */ CLAUDE_CODE_SDK_MCP_TOOL_IDLE_TIMEOUT: '100000000' }),
      model: s.model || undefined, effort: (s.effort || undefined) as any, permissionMode: s.mode as any,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: s.append } as any,
      // A repository can bring hooks and tools of its own, which run without asking. They load only where that was agreed to.
      settingSources: s.trusted ? ['user', 'project', 'local'] : ['user'], includePartialMessages: true, enableFileCheckpointing: true, agentProgressSummaries: true,
      thinking: { type: 'adaptive', display: 'summarized' }, maxBudgetUsd: s.budget || undefined,
      plugins: s.plugins.map(p => ({ type: 'local' as const, path: p.path })),
      allowedTools: ['mcp__crew', ...s.plugins.flatMap(p => [`Read(/${p.path}/**)`, ...p.skills.map(s => `Skill(${s})`)]), ...s.allow], disallowedTools: claudeRules(),
      mcpServers: { crew: createSdkMcpServer({ name: 'crew', version: '1.0.0', tools: s.tools.map(t => tool(t.name, t.description, t.shape, t.handler)), alwaysLoad: true } as any) },
      canUseTool: (tool, input, o) => this.ask(tool, input, o),
      hooks: Object.fromEntries(HOOKS.map(n => [n, hook(n)])),
      spawnClaudeCodeProcess: o => launch(s.id, o, d => { this.stderr = (this.stderr + d).slice(-4000) }),
    }
    let checked = () => {}; this.inbox.checked = new Promise<void>(done => { checked = done })
    this.q = query({ prompt: this.inbox, options })
    this.ended = this.pump()
    void this.introduce().finally(checked); void this.ended.then(checked)
  }
  private items(ops: Op[]) { if (ops.length) this.on({ type: 'items', ops }) }

  // ---- what is said to it
  send(m: Message) {
    const content: any[] = [...m.images.map(i => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })), ...m.texts.map(text => ({ type: 'text', text }))]
    this.inbox.push({ type: 'user', uuid: m.id, parent_tool_use_id: null, message: { role: 'user', content }, priority: m.steer ? 'next' : undefined, ...(m.human ? { origin: { kind: 'human' } } : {}) } as any)
  }
  note(n: Note) {
    const message = { role: 'user', content: [{ type: 'text', text: `<side-chat id="${n.from}" title="${n.title.replace(/["<>\n]/g, ' ')}">\n${n.text.trim().replaceAll('</side-chat', '< /side-chat')}\n</side-chat>` }] }
    this.notes++
    this.inbox.push({ type: 'user', uuid: n.id, parent_tool_use_id: null, message, shouldQuery: false } as any)
    return toItems({ type: 'user', uuid: n.id, message })
  }
  /** Not before what was said to it went out, or it would stop nothing and the message would come after it. */
  async interrupt() { await this.inbox.checked; await new Promise(r => setImmediate(r)); return this.q.interrupt() }
  async configure(p: { model?: string; effort?: string; mode?: Mode }) {
    if (p.model !== undefined) await this.q.setModel(p.model || undefined)
    if (p.mode) await this.q.setPermissionMode(p.mode as any)
    if (p.effort !== undefined) await this.q.applyFlagSettings({ effortLevel: p.effort || undefined } as any)
  }
  async usage() { const c = await this.q.getContextUsage(); return { used: c.totalTokens, max: c.rawMaxTokens || c.maxTokens } }
  rewind(message: string, dry: boolean) { return this.q.rewindFiles(message, { dryRun: dry }) }
  stopJob(id: string) { return this.q.stopTask(id) }
  close(grace: number) {
    this.closed = true
    // Ending the input lets Claude write out its transcript and leave by itself; the kill is for when it does not.
    const timer = setTimeout(() => this.q.close(), grace)
    void this.ended.then(() => clearTimeout(timer))
    this.inbox.close()
  }
  lastWords() { return this.stderr }

  // ---- what comes back
  private async introduce() {
    try {
      const init = await this.q.initializationResult()
      if (this.wrongPay(init.account && (init.account.apiKeySource ?? 'none'))) return
      if (init.models?.length) this.on({ type: 'models', models: init.models })
      if (init.commands?.length) this.on({ type: 'commands', commands: init.commands })
    } catch { /* the pump reports a failed start */ }
  }
  private async pump() {
    let failure = ''
    try { for await (const m of this.q) { if (this.closed) break; this.take(m as any) } } catch (e: any) {
      await new Promise(r => setTimeout(r, 100)); const why = this.stderr.trim().split('\n').slice(-3).join('\n') // its last words may arrive after it
      failure = String(e?.message ?? e) + (why ? `\n${why}` : '')
    }
    if (!this.closed) this.on({ type: 'end', failure: this.refused || failure })
  }
  private take(m: any) {
    if (this.refused) return
    if (m.type === 'system' && m.subtype === 'init' && this.wrongPay(m.apiKeySource ?? 'none')) return
    this.on({ type: 'alive' })
    if (m.type === 'stream_event') { if (!m.parent_tool_use_id) this.stream(m.event); return }
    if (m.type === 'assistant') {
      if (m.error && this.access.paid) this.trouble = m.error === 'authentication_failed' ? 'signin' : m.error === 'billing_error' ? 'limit' : undefined
      if (!m.parent_tool_use_id) this.on({ type: 'working', fresh: false })
      const ops: Op[] = [], s = this.streaming
      if (!m.parent_tool_use_id && m.message.id === s.message) {
        for (const b of m.message.content) {
          const kind = b.type === 'tool_use' ? 'tool' : b.type
          const hit = [...s.parts.values()].find(p => !s.done.has(p.id) && p.kind === kind)
          if (hit) { s.done.add(hit.id); ops.push(['del', hit.id]) }
        }
      }
      this.items([...ops, ...toItems(m).map((i): Op => ['put', i])])
      return
    }
    if (m.type === 'user') { if (!m.isReplay) this.items(toItems(m).map(i => ['put', i])); return }
    if (m.type === 'tool_progress') return this.on({ type: 'progress', id: m.tool_use_id, elapsed: m.elapsed_time_seconds })
    if (m.type === 'rate_limit_event') {
      // A key has limits of its own, which are not those of a plan.
      this.spentPlan = this.login && m.rate_limit_info.status === 'rejected'
      return this.on({ type: 'limit', name: m.rate_limit_info.rateLimitType ?? 'other', info: { ...m.rate_limit_info, key: !this.login } })
    }
    if (m.type === 'system' && m.subtype === 'init') this.model = m.model ?? ''
    // A note is answered with an empty result of its own, and so is word of a job from before a restart. Neither is a turn.
    if (m.type === 'result' && !m.num_turns && !m.is_error) { if (m.origin?.kind === 'task-notification') return; if (this.notes) { this.notes--; return } }
    if (m.type === 'result') return this.finish(m)
    if (m.type !== 'system') return
    if (m.subtype === 'init') this.on({ type: 'ready', max: /haiku-4/.test(m.model) ? 200_000 : 1_000_000 })
    else if (m.subtype === 'status') this.on({ type: 'status', mode: m.permissionMode || undefined, compacting: m.status === 'compacting' })
    else if (m.subtype === 'background_tasks_changed') this.on({ type: 'jobs', jobs: m.tasks.filter((t: any) => !t.ambient).map((t: any) => ({ id: t.task_id, label: t.description, kind: t.task_type, own: !INSIDE.test(t.task_type) })) })
    // It would try a refused key ten times over some minutes.
    else if (m.subtype === 'api_retry' && this.access.paid && (m.error_status === 401 || m.error === 'authentication_failed')) { if (!this.trouble) { this.trouble = 'signin'; void this.q.interrupt().catch(() => {}) } }
    else if (m.subtype === 'api_retry') this.on({ type: 'retry', attempt: m.attempt, of: m.max_retries })
    else if (m.subtype === 'task_progress' && m.tool_use_id) this.on({ type: 'progress', id: m.tool_use_id, meta: { progress: m.summary ?? m.description, tools: m.usage?.tool_uses, tokens: m.usage?.total_tokens } })
    else this.items(toItems(m).map(i => ['put', i]))
  }
  /** Claude says what it signs in with before the first message, and again as the turn begins. Settings of Claude Code or of
   *  the folder can bring a key of their own, which wins over the login. */
  private wrongPay(source: string | undefined) {
    if (this.refused || source === undefined) return !!this.refused
    const byKey = source === 'ANTHROPIC_API_KEY'
    if (this.login && byKey) this.refused = 'Stopped: this session would have used an API key, billed per token, although Claude is signed in here. Look for ANTHROPIC_API_KEY in the settings of Claude Code and of this folder.'
    else if (this.access.paid && this.access.env.ANTHROPIC_API_KEY && !byKey) this.refused = `Stopped: this session was to use the Anthropic key, but Claude signed in another way (${source}).`
    if (this.refused) { this.inbox.close(); this.q.close() }
    return !!this.refused
  }
  /** What the API said no with, on a key. */
  private trouble?: 'limit' | 'signin'
  private stream(e: any) {
    const s = this.streaming
    if (e.type === 'message_start') { this.on({ type: 'working', fresh: true }); this.streaming = { message: e.message.id, parts: new Map(), done: new Set() } }
    else if (e.type === 'content_block_start') {
      const b = e.content_block, kind = b.type === 'text' ? 'text' : b.type === 'thinking' ? 'thinking' : b.type === 'tool_use' ? 'tool' : ''
      if (!kind) return
      const id = `live:${s.message}:${e.index}`
      s.parts.set(e.index, { id, kind })
      this.items([['put', { id, kind, ts: Date.now(), live: true, text: '', ...(kind === 'tool' ? { tool: { name: b.name, input: {} } } : {}) }]])
    } else if (e.type === 'content_block_delta') {
      const id = s.parts.get(e.index)?.id, t = e.delta.text ?? e.delta.thinking
      if (id && t) this.items([['delta', id, t, e.delta.text ? 'text' : 'thinking']])
    }
  }
  private finish(m: any) {
    const cost = Math.max(0, (m.total_cost_usd ?? 0) - this.costSeen), s = this.streaming, u = m.usage ?? {}
    this.costSeen = m.total_cost_usd ?? this.costSeen
    // Anything still streaming was cut off.
    const cut = [...s.parts.values()].map(p => p.id).filter(id => !s.done.has(id))
    for (const id of cut) s.done.add(id)
    this.items(cut.map(id => ['del', id]))
    const failed = m.is_error || m.subtype !== 'success'
    this.on({
      type: 'result', id: m.uuid, ok: !failed, text: m.subtype === 'success' ? m.result ?? '' : '',
      error: failed ? (m.errors?.join('\n') || m.result || m.subtype.replaceAll('_', ' ')) : '', cost, ms: m.duration_ms, turns: m.num_turns ?? 0,
      tokensIn: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), cached: u.cache_read_input_tokens ?? 0, tokensOut: u.output_tokens ?? 0,
      billed: !this.login, model: this.model, reason: failed && this.spentPlan ? 'limit' : failed ? this.trouble : undefined,
    }); this.trouble = undefined
  }
  private ask(tool: string, input: any, o: any): Promise<PermissionResult> {
    const kind = tool === 'AskUserQuestion' ? 'question' : tool === 'ExitPlanMode' ? 'plan' : 'permission'
    const result = (a: Answer): PermissionResult => {
      if (!a.yes) return { behavior: 'deny', message: a.why, ...(a.interrupt ? { interrupt: true } : {}) }
      if (kind === 'question') return { behavior: 'allow', updatedInput: a.input }
      return { behavior: 'allow', updatedInput: a.input, updatedPermissions: [...(a.always ? (o.suggestions ?? []).map((s: any) => ({ ...s, destination: 'session' })) : []), ...(a.mode ? [{ type: 'setMode', mode: a.mode, destination: 'session' } as any] : [])] }
    }
    const question = { id: o.requestId, kind, tool, input, title: o.title, description: o.description, reason: o.decisionReason, canAlways: !!o.suggestions?.length && !o.suppressAlwaysAllowRule, signal: o.signal } as const
    return new Promise(done => this.on({ type: 'ask', question, answer: a => done(result(a)) }))
  }
}

export const claude: Driver = {
  name: 'claude',
  can: { allow: true, steer: true, note: true, fork: true, rewind: true, stopJob: true, usage: true, plugins: true, hooks: true, commands: true, external: true, cost: true },
  brings: ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json'], climbs: false,
  prepare: paid => claudeKey(paid),
  open: (s, on) => new ClaudeSession(s, on),
  /** Claude Code writes the conversation down a moment after it is said. In the first moment of a session there is nothing to copy yet, so wait for it. */
  async fork(id, o) {
    for (const end = Date.now() + 5000; ; await new Promise(r => setTimeout(r, 100))) {
      try { return { id: (await forkSession(id, { dir: o.cwd, upToMessageId: o.upTo, title: o.title })).sessionId, native: '' } }
      catch (e: any) { if (!o.busy() || Date.now() > end || !/no messages to fork|not found/.test(e.message)) throw e }
    }
  },
  messageOf: item => UUID.exec(item)?.[0],
  rename: (id, title, cwd) => renameSession(id, title, { dir: cwd }),
  async once(o) {
    const q = query({ prompt: o.prompt, options: {
      cwd: config.dataDir, pathToClaudeCodeExecutable: config.claudePath || undefined, env: childEnv({ ...o.access.env, ...APP }), abortController: o.stop, maxBudgetUsd: o.budget,
      model: 'haiku', effort: 'low', title: o.title, systemPrompt: o.system, tools: [], settingSources: [], strictMcpConfig: true, persistSession: false, maxTurns: 1, thinking: { type: 'disabled' },
    } })
    let text: string | undefined, cost = 0
    for await (const m of q) if (m.type === 'result') { cost = m.total_cost_usd ?? 0; if (m.subtype === 'success' && !m.is_error) text = m.result.trim() }
    return { text, cost, model: 'haiku' }
  },
  sessions: listFiles, fileOf, back: readBack, subagent, externals,
  forward(file, from) { const r = readFrom(file, from); return { items: r.text ? parseLines(r.text) : [], end: r.end } },
  appName: a => a.includes('desktop') ? 'the Claude desktop app' : a.includes('vscode') ? 'VS Code' : 'another Claude Code window',
}
