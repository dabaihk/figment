// The driver for Codex, through `codex app-server`: one process per session, one JSON object per line. What was measured
// about the protocol and the sandbox is in docs/codex.md. Every session runs under a permission profile made here, and one
// that Codex opened under anything else is ended at once.
import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { z } from 'zod'
import { childEnv, config } from '../config.ts'
import { setting } from '../db.ts'
import { launch } from '../processes.ts'
import { keyFor, scrub } from '../keys.ts'
import { dollars, isPriced } from '../prices.ts'
import { PRIVATE } from '../private.ts'
import { tool, type Tool } from '../tool.ts'
import { VERSION, type ApprovalPolicy, type FileUpdateChange, type Model, type Opened, type RateLimits, type ThreadItem, type ThreadSettings, type ThreadTokenUsage, type TokenUsage, type Turn, type TurnError, type UserQuestion } from './codex-types/index.ts'
import { Items, type Answer, type Driver, type Event, type Item, type Message, type Mode, type Note, type Question, type Reason, type Session, type SessionFile, type Setup } from './driver.ts'

const CLIP = 30_000, HOUR = 3_600_000
const clip = (t: string) => t.length > CLIP ? { result: t.slice(0, CLIP), clipped: true } : { result: t }

// ---------------------------------------------------------------- limits
/** `OPEN` has the network, and with it the local services of the server: Codex has one switch for both. An approved command keeps the
 *  network of its profile, so where every command is asked for it has to be open too, or a yes would be worth nothing. In acceptEdits
 *  commands run unasked: there it is closed, and Codex asks to open it for one command. */
const OPEN = 'figment-open', WORK = 'figment', LOOK = 'figment-look', /** Codex's own profile without a sandbox. */ ALL = ':danger-full-access'
type Limits = { approvalPolicy: ApprovalPolicy; approvalsReviewer: 'user' | 'auto_review'; permissions: typeof OPEN | typeof WORK | typeof LOOK | typeof ALL }
const LIMITS: Record<Mode, Limits> = {
  default: { approvalPolicy: 'untrusted', approvalsReviewer: 'user', permissions: OPEN }, acceptEdits: { approvalPolicy: 'on-request', approvalsReviewer: 'user', permissions: WORK },
  plan: { approvalPolicy: 'never', approvalsReviewer: 'user', permissions: LOOK }, auto: { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', permissions: OPEN }, dontAsk: { approvalPolicy: 'never', approvalsReviewer: 'user', permissions: OPEN },
}
const FULL: Limits = { approvalPolicy: 'never', approvalsReviewer: 'user', permissions: ALL }
/** The captain switched the sandbox and the questions of Codex off for this server. */
export const fullAccess = () => setting('codex_full_access', false)
/** Full access holds in every mode but plan: whoever chooses that wants nothing changed. */
const limitsFor = (mode: Mode) => mode !== 'plan' && fullAccess() ? FULL : LIMITS[mode]
/** For a thread that is open. Choosing the profile without a sandbox keeps what was closed before, and with it the sandbox. The policy drops both. */
const change = ({ permissions, ...rest }: Limits) => ({ ...rest, ...(permissions === ALL ? { sandboxPolicy: { type: 'dangerFullAccess' } } : { permissions }) })
/** What is different from what was asked for. Empty when Codex does as it was told. */
export function differs(want: Limits, got: Omit<ThreadSettings, 'model' | 'effort'>) {
  const type = want.permissions === LOOK ? 'readOnly' : want.permissions === ALL ? 'dangerFullAccess' : 'workspaceWrite'
  return [
    got.approvalPolicy !== want.approvalPolicy && `approval policy ${JSON.stringify(got.approvalPolicy)} instead of ${want.approvalPolicy}`,
    got.approvalsReviewer !== want.approvalsReviewer && `approvals go to ${got.approvalsReviewer} instead of ${want.approvalsReviewer}`,
    // Without a sandbox there may be no profile at all, see `change`.
    got.activePermissionProfile?.id !== want.permissions && !(want.permissions === ALL && !got.activePermissionProfile) && `permission profile ${got.activePermissionProfile?.id ?? 'none'} instead of ${want.permissions}`,
    got.sandboxPolicy?.type !== type && `sandbox ${got.sandboxPolicy?.type ?? 'none'} instead of ${type}`,
    want.permissions !== ALL && !!got.sandboxPolicy?.networkAccess !== (want.permissions === OPEN) && `the network is ${got.sandboxPolicy?.networkAccess ? 'open' : 'closed'}`,
  ].filter(Boolean).join(', ')
}
const pattern = (path: string) => new RegExp(`^${path.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}(/|$)`)
const real = (p: string) => { try { return realpathSync(p) } catch { return resolve(p) } }
/** A name with `*` closes the folders it finds only by themselves and not what is in them. So each one that is there is named.
 *  One that is not there may not be named: Codex would put an empty file in its place, on the disk itself where it can. For
 *  those a pattern stands in, which finds them once they appear. `?` is the smallest thing that makes a name a pattern. */
function rules() {
  const out: Record<string, 'deny' | 'read' | 'write'> = {}
  for (const { path, folder, closed } of PRIVATE) {
    const access = closed ? 'deny' : 'read'
    if (path.includes('*')) {
      if (closed) out[path] = access // for files that appear later
      const name = pattern(basename(path)); let there: string[] = []
      try { there = readdirSync(dirname(path)) } catch { /* no such folder */ }
      for (const n of there) if (name.test(n)) out[join(dirname(path), n)] = access
    } else if (existsSync(path)) out[path] = access
    else if (closed) { const later = path.slice(0, -1) + '?'; for (const p of folder ? [`${later}/*`, `${later}/*/**`] : [later]) out[p] = access }
  }
  return out
}
const git = (cwd: string, what: string) => { try { return real(resolve(cwd, execFileSync('git', ['rev-parse', what], { cwd, env: childEnv(), timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim())) } catch { return '' } }
/** Lets a commit through and nothing that would make git run a program later, outside of the sandbox. Only what is there may
 *  be named below a folder that can be written: for the rest Codex puts up a stand-in, and two sessions in one repository
 *  then trip over each other's. */
export function gitRules(cwd: string): Record<string, 'read' | 'write'> {
  const common = git(cwd, '--git-common-dir'), own = git(cwd, '--absolute-git-dir')
  if (!common || !own) return {}
  const fixed = (dir: string, names: string[]) => Object.fromEntries(names.map(n => join(dir, n)).filter(p => existsSync(p)).map(p => [p, 'read' as const]))
  // Git reads this file only where it was told to. Where it was and there is none yet, a session could bring its own.
  let perTree = ''
  try { perTree = execFileSync('git', ['config', '--type=bool', 'extensions.worktreeConfig'], { cwd, env: childEnv(), timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { /* not set */ }
  if (perTree === 'true' && !existsSync(join(own, 'config.worktree'))) return {}
  if (own === common) {
    for (const n of ['hooks', 'worktrees']) mkdirSync(join(common, n), { recursive: true })
    return { [common]: 'write', ...fixed(common, ['hooks', 'config', 'config.worktree', 'worktrees', 'modules', 'info']) }
  }
  if (dirname(own) !== join(common, 'worktrees')) return {}
  mkdirSync(join(common, 'logs'), { recursive: true })
  return { ...Object.fromEntries(['objects', 'refs', 'logs'].map(n => [join(common, n), 'write' as const])), [own]: 'write', ...fixed(own, ['commondir', 'gitdir', 'config.worktree']) }
}
/** The settings of one thread. They are given anew each time it is opened: Codex does not keep the profiles. */
function overrides(cwd: string, trusted: boolean, profile: Limits['permissions'], paid = false) {
  const closed = rules(), work = { extends: ':workspace', filesystem: { glob_scan_max_depth: 6, ...gitRules(cwd), ...closed } }, level = trusted ? 'trusted' : 'untrusted', tops = [resolve(cwd), real(cwd), git(cwd, '--show-toplevel'), dirname(git(cwd, '--git-common-dir') || join(cwd, 'x'))]
  return {
    // Also named here: with a ChatGPT login Codex reads these settings anew before a request, without what else the thread was opened with,
    // and refuses profiles of which none is chosen (openai/codex issue 70892). What a turn may do still comes from the thread.
    default_permissions: profile,
    permissions: { [OPEN]: { ...work, network: { enabled: true } }, [WORK]: work, [LOOK]: { extends: ':read-only', filesystem: { glob_scan_max_depth: 6, ...closed } } },
    // Without a word on it Codex runs what a repository brings, and writes down that it is trusted.
    projects: Object.fromEntries(tops.filter(Boolean).map(p => [p, { trust_level: level }])),
    ...(config.codexTestApi ? { model_providers: { fake: { name: 'fake', base_url: config.codexTestApi, wire_api: 'responses', request_max_retries: 0, stream_max_retries: 0, supports_websockets: false, ...(paid ? { requires_openai_auth: true } : {}) } } } : {}),
  }
}
const terms = (o: { cwd: string; trusted: boolean; model?: string; access?: Setup['access'] }, limits: Limits) => ({
  cwd: o.cwd, ...limits, config: overrides(o.cwd, o.trusted, limits.permissions, o.access?.billed), ...(o.model ? { model: o.model } : {}), ...(config.codexTestApi ? { modelProvider: 'fake' } : {}),
})
const privateAt = (at: string) => PRIVATE.find(p => pattern(p.path).test(at) || pattern(real(p.path)).test(at))
/** Where a file would really be written, also one that is not there yet, behind any links on the way. */
function lands(path: string, hops = 0): string {
  if (hops > 40 || dirname(path) === path) return path
  const at = join(lands(dirname(path), hops + 1), basename(path))
  try { return lstatSync(at).isSymbolicLink() ? lands(resolve(dirname(at), readlinkSync(at)), hops + 1) : at } catch { return at }
}
/** Codex writes a patch that was allowed without its sandbox, so not even `deny` holds it back. The first file in it that is private. */
export const hits = (cwd: string, paths: string[]) => paths.map(p => resolve(cwd, p)).find(p => privateAt(p) || privateAt(lands(p)))
/** The private folder in a folder that would be opened as a whole. */
export const holds = (root: string) => { const top = lands(resolve(root)); return PRIVATE.find(p => under(p.path, top) || under(real(p.path), top))?.path }
const under = (path: string, top: string) => path === top || path.startsWith(top.replace(/\/$/, '') + '/')
function mayOpen(cwd: string) {
  const at = real(cwd), hit = PRIVATE.find(p => p.closed && (pattern(p.path).test(at) || pattern(real(p.path)).test(at)))
  if (hit) throw new Error(`Codex may not work in ${cwd}: ${hit.path} is private to this server.`)
}

// ---------------------------------------------------------------- the process
/** What Codex would add by itself: plugins, which it also fetches from the internet at every start, and the apps connected to the
 *  ChatGPT account. Both would act outside of the sandbox. */
const OFF = ['plugins', 'remote_plugin', 'apps']
/** Lets the model ask for the network for one command. Not in the settings of a thread: `features` there replaces the whole table and brings back what is off. */
const ON = ['exec_permission_approvals']
type Asked = { id: number | string; method: string; params: any }
class Refused extends Error {}
export class Server {
  private n = 0; private rest = ''; private waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
  private p: ReturnType<typeof launch>
  said = ''; gone = false; ended: Promise<void>
  constructor(thread: string, cwd: string, heard: { note: (method: string, params: any) => void; asked: (a: Asked) => void }, /** A key is held in memory by this process alone. Otherwise Codex would write it over the ChatGPT login in its home. */ keyed = false) {
    this.p = launch(thread, { command: config.codexPath, args: [...(keyed ? ['-c', 'cli_auth_credentials_store="ephemeral"'] : []), ...OFF.flatMap(f => ['--disable', f]), ...ON.flatMap(f => ['--enable', f]), 'app-server'], cwd, env: childEnv({ CODEX_HOME: config.codexHome, /* Its private socket does not answer from inside a sandbox, the bus does. */ SYSTEMCTL_FORCE_BUS: '1' }) }, d => this.log(d))
    this.p.stdin.on('error', () => {})
    this.p.stdout.setEncoding('utf8').on('data', (d: string) => {
      const lines = (this.rest + d).split('\n'); this.rest = lines.pop()!
      for (const l of lines) {
        let m: any
        try { m = JSON.parse(l) } catch { continue }
        if (m.method && m.id !== undefined) heard.asked(m)
        else if (m.method) heard.note(m.method, m.params ?? {})
        else { const w = this.waiting.get(m.id); this.waiting.delete(m.id); if (m.error) w?.no(new Refused(scrub(m.error.message))); else w?.ok(m.result) }
      }
    })
    this.ended = new Promise(done => {
      const end = () => { if (this.gone) return; this.gone = true; for (const w of this.waiting.values()) w.no(new Error('Codex ended.')); this.waiting.clear(); done() }
      this.p.once('close', end); this.p.once('error', e => { this.log(e.message); end() })
    })
  }
  log(text: string) { this.said = scrub(this.said + text).slice(-4000) }
  private write(m: any) { if (!this.gone) this.p.stdin.write(JSON.stringify(m) + '\n') }
  ask<T = any>(method: string, params: any): Promise<T> {
    if (this.gone) return Promise.reject(new Error('Codex ended.'))
    const id = ++this.n
    return new Promise((ok, no) => { this.waiting.set(id, { ok, no }); this.write({ id, method, params }) })
  }
  answer(id: Asked['id'], result: any) { this.write({ id, result }) }
  refuse(id: Asked['id'], message: string) { this.write({ id, error: { code: -32601, message } }) }
  async greet() {
    await this.ask('initialize', { clientInfo: { name: 'figment', title: 'Figment', version: '0.1.0' }, capabilities: { experimentalApi: true, requestAttestation: false } })
    this.write({ method: 'initialized' })
  }
  /** Without input Codex leaves by itself. */
  leave(grace: number) {
    this.p.stdin.end()
    const soft = setTimeout(() => this.p.kill('SIGTERM'), grace), hard = setTimeout(() => this.p.kill('SIGKILL'), grace + 3000)
    void this.ended.then(() => { clearTimeout(soft); clearTimeout(hard) })
  }
}
/** Opens a thread and makes sure that it runs under the limits that were asked for. */
async function opened(server: Server, method: string, params: any, want: Limits): Promise<Opened> {
  const o = await server.ask<Opened>(method, params), wrong = differs(want, { ...o, sandboxPolicy: o.sandbox })
  if (wrong) { server.leave(0); throw new Error(`Stopped: Codex did not take over the limits of this session (${wrong}).`) }
  return o
}

// ---------------------------------------------------------------- the record
// Codex knows its threads only while it runs. So that a session can be read at any time, the driver writes down what it
// shows: a line with the folder, then a line per item with the turn it belongs to.
type Line = { turn: string; item: Item }
const records = join(config.dataDir, 'codex'), recordOf = (id: string) => join(records, `${id}.jsonl`)
const linesOf = (text: string) => text.split('\n').flatMap((l): Line[] => { try { const v = JSON.parse(l); return v.item ? [v] : [] } catch { return [] } })
function begin(id: string, cwd: string, model: string, tools: string[], lines: Line[] = []) {
  mkdirSync(records, { recursive: true, mode: 0o700 })
  writeFileSync(recordOf(id), [{ cwd, model, tools }, ...lines].map(l => JSON.stringify(l) + '\n').join(''), { mode: 0o600 })
}
const toolsOf = (id: string): string[] => { try { const t = readFileSync(recordOf(id), 'utf8'); return JSON.parse(t.slice(0, t.indexOf('\n'))).tools ?? [] } catch { return [] } }
const listed = new Map<string, SessionFile>()
function sessions(): SessionFile[] {
  let names: string[] = []
  try { names = readdirSync(records).filter(n => n.endsWith('.jsonl')) } catch { return [] }
  return names.flatMap(n => {
    const id = n.slice(0, -6), file = recordOf(id)
    try {
      const { size, mtimeMs: mtime } = statSync(file), old = listed.get(id)
      if (old?.size === size && old.mtime === mtime) return [old]
      const text = readFileSync(file, 'utf8'), head = JSON.parse(text.slice(0, text.indexOf('\n'))), said = linesOf(text).map(l => l.item).filter(i => i.kind === 'user' || i.kind === 'text')
      const first = said.find(i => i.kind === 'user')?.text ?? '', f = { id, file, size, mtime, title: first.split('\n')[0].slice(0, 90), first: first.slice(0, 300), last: (said.at(-1)?.text ?? '').slice(0, 300), cwd: head.cwd, branch: '', model: head.model }
      listed.set(id, f); return [f]
    } catch { return [] }
  })
}
const piece = (file: string, from: number, end?: number) => { const b = readFileSync(file).subarray(from, end); return b.subarray(0, b.lastIndexOf(10) + 1) }

// ---------------------------------------------------------------- what it shows
/** Codex wraps a command in a shell. Taken off only where nothing in it was quoted, so that a card never shows another command. */
const plain = (c: string) => /^\/\S*sh -lc '([^']*)'$/.exec(c)?.[1] ?? c
/** The changes as one diff, with a line that names the file before each. A new or removed file comes as its bare text. */
const patch = (c: FileUpdateChange[]) => ({ files: c.map(f => f.path), diff: c.map(f => {
  const sign = f.kind.type === 'add' ? '+' : f.kind.type === 'delete' ? '-' : '', bare = sign && !/^@@ -/.test(f.diff)
  return `@@ -1 +1 @@ ${f.kind.type} ${f.path}${f.kind.type === 'update' && f.kind.move_path ? ` -> ${f.kind.move_path}` : ''}\n${bare ? f.diff.replace(/\n$/, '').split('\n').map(l => sign + l).join('\n') : f.diff.replace(/\n$/, '')}`
}).join('\n') })
const contentText = (c: { text?: string }[] | null | undefined) => (c ?? []).map(i => i.text ?? '').filter(Boolean).join('\n')
function show(i: ThreadItem, turn: string, done: boolean): Item | undefined {
  const base = { id: `${turn}:${i.id}`, ts: Date.now(), live: done ? undefined : true }
  const used = (name: string, input: any, result = '', error = false): Item => ({ ...base, live: undefined, kind: 'tool', tool: { name, input, ...(done ? { ...clip(result), error, done: true } : {}) } })
  switch (i.type) {
    case 'userMessage': return
    case 'agentMessage': case 'plan': return { ...base, kind: 'text', text: i.text }
    case 'reasoning': { const text = [...i.summary, ...i.content].join('\n\n'); return done && !text ? undefined : { ...base, kind: 'thinking', text } }
    case 'commandExecution': return used('Bash', { command: plain(i.command) }, i.aggregatedOutput || (i.status === 'declined' ? 'Not allowed.' : i.exitCode ? `Exit code ${i.exitCode}` : ''), i.status !== 'completed')
    case 'fileChange': return used('Patch', patch(i.changes), i.status === 'completed' ? 'Done.' : i.status === 'declined' ? 'Not allowed.' : 'It could not be applied.', i.status !== 'completed')
    case 'dynamicToolCall': return used(i.namespace ? `mcp__${i.namespace}__${i.tool}` : i.tool, i.arguments, contentText(i.contentItems), i.success === false)
    case 'mcpToolCall': return used(`mcp__${i.server}__${i.tool}`, i.arguments, i.error?.message ?? contentText(i.result?.content), i.status === 'failed')
    case 'webSearch': return used('WebSearch', { query: i.query ?? '' })
    case 'contextCompaction': return done ? { ...base, kind: 'notice', tone: 'info', text: 'Earlier messages were summarised.' } : undefined
    default: return done ? { ...base, kind: 'notice', tone: 'info', text: `Codex: ${String((i as any).type).replace(/[A-Z]/g, c => ` ${c.toLowerCase()}`)}` } : undefined
  }
}
const REASONS: Record<string, Reason> = { usageLimitExceeded: 'limit', apiKeySpendLimitExceeded: 'limit', projectSpendLimitExceeded: 'limit', organizationSpendLimitExceeded: 'limit', unauthorized: 'signin', contextWindowExceeded: 'context', serverOverloaded: 'overloaded', rateLimitExceeded: 'overloaded', sandboxError: 'sandbox' }
/** A refused key comes as a plain 401 from the API, without a name of its own. */
const reasonOf = (e: TurnError | null | undefined) => { const k = e?.codexErrorInfo; if (/unexpected status 401\b/.test(e?.message ?? '') || (k && typeof k === 'object' && Object.values(k).some((v: any) => v?.httpStatusCode === 401))) return 'signin'; return k ? REASONS[typeof k === 'string' ? k : Object.keys(k)[0]] : undefined }
type Rights = { network?: { enabled?: boolean | null } | null; fileSystem?: { entries?: { path: any; access: string }[] | null } | null }
const rights = (r: Rights) => [r.network?.enabled && 'the network', ...(r.fileSystem?.entries ?? []).map(e => `${e.access} ${e.path.path ?? e.path.pattern ?? JSON.stringify(e.path)}`)].filter(Boolean).join(', ')
/** Codex describes `require_escalated` as leaving the sandbox, but with closed folders the network stays as it is. */
const NETWORK = 'If a command fails because the network, a local port or systemd is closed to it, run it again with sandbox_permissions "with_additional_permissions" and additional_permissions {"network":{"enabled":true}}. "require_escalated" lets it write elsewhere but does not open the network. If that is refused as well, do not try again: say what you could not do.'
const FREE = 'You have full access to this server: there is no sandbox, and nobody is asked. The person chose this.'
const WRITES = 'it can write anywhere on this server except in the private folders, also where this session otherwise may only read.'
const REACHES = 'It has the network, local ports and the services of this server, such as systemd. Through those a command can do anything here, also read the private folders.'
const SHUT = 'The network, local ports and systemd stay closed to it, also after a yes.'

/** The windows of a plan, by their length: there is no fixed set of them. */
export const limitsOf = (r: RateLimits) => [r.primary, r.secondary].flatMap(w => w ? [{ name: `${w.windowDurationMins ?? 0}m`, info: { usedPercent: w.usedPercent, minutes: w.windowDurationMins, resetsAt: w.resetsAt, plan: r.planType, credits: r.credits, reached: r.rateLimitReachedType, spendControl: r.spendControlReached } }] : [])
export const modelsOf = (list: Model[]) => list.filter(m => !m.hidden).map(m => ({ value: m.model, displayName: m.displayName, description: m.description, isDefault: m.isDefault, supportedEffortLevels: m.supportedReasoningEfforts.map(e => e.reasoningEffort) }))
const when = (seconds: number) => new Date(seconds * 1000).toLocaleString('en-GB', { timeZone: config.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// ---------------------------------------------------------------- a session
class CodexSession implements Session {
  ended: Promise<void>
  private server: Server; private s: Setup; private on: (e: Event) => void; private want: Limits; /** What the turn under way began with: it keeps that when the mode changes. */ private under: Limits
  private thread = ''; private failure = ''; private closed = false
  private tools: Tool[]
  private ready: Promise<void>; private last: Promise<unknown>
  /** The running turn, and those who wait for it to begin. */
  private turn = ''; private begun: (() => void)[] = []; private answer = ''; private steps = 0
  private unwritten: Message[] = []; private items = new Map<string, ThreadItem>()
  private total?: TokenUsage; private base?: TokenUsage; private context = { used: 0, max: 0 }
  private asks = new Map<string, AbortController>(); private calls = new Set<AbortController>()
  /** Dollars of this turn, and of the turns before it since the program started. */
  private cost = 0; private spent = 0; private over = false; private model = ''; private guessed = false
  private standard = { model: '', effort: '' }; private models: Model[] = []
  private full?: number; private bought = false; private retries = 0; private changing = 0; private settings?: ThreadSettings

  constructor(s: Setup, on: (e: Event) => void) {
    this.s = s; this.on = on; this.want = this.under = limitsFor(s.mode)
    this.tools = [...s.tools, this.asking()]
    this.server = new Server(s.id, s.cwd, { note: (m, p) => this.hear(m, p), asked: a => this.asked(a) }, s.access.billed)
    this.ended = this.server.ended.then(() => {
      for (const a of [...this.asks.values(), ...this.calls]) a.abort()
      const said = this.server.said.trim().split('\n').slice(-3).join('\n')
      if (!this.closed) this.on({ type: 'end', failure: this.failure || `Codex ended unexpectedly.${said ? `\n${said}` : ''}` })
    })
    this.last = this.ready = this.start().catch(e => { this.fail(e.message); throw e })
    this.last.catch(() => {})
  }
  private fail(why: string) {
 this.failure ||= why; this.server.leave(0) }
  private async start() {
    const { s } = this
    await this.server.greet()
    const paid = s.access.billed
    // Through its input only: from the environment Codex writes a key into a file, and the command line is open to everybody.
    if (paid) await this.server.ask('account/login/start', { type: 'apiKey', apiKey: s.access.key })
    let unread = ''
    const { account } = await this.server.ask<{ account: { type: string } | null }>('account/read', { refreshToken: false }).catch(e => { unread = e.message; return { account: null } })
    if (paid && account?.type !== 'apiKey') throw new Error(`Stopped: this session was to use the OpenAI key, but Codex signed in another way (${account?.type ?? 'none'}).`)
    if (!paid && account && account.type !== 'chatgpt') throw new Error('Stopped: Codex would use an API key here, billed per token, although this session is for the ChatGPT login. Sign in with ChatGPT under Settings.')
    if (!paid && unread && !config.codexTestApi) throw new Error(`Codex could not check its ChatGPT login: ${unread}`)
    if (!paid && !account && !config.codexTestApi) throw new Error('Codex is not signed in. Sign in with ChatGPT under Settings.')
    const common = { ...terms(s, this.want), developerInstructions: [s.append, this.want === FULL ? FREE : NETWORK].filter(Boolean).join('\n\n') }, resume = s.resume && !!s.native
    const o = resume
      ? await opened(this.server, 'thread/resume', { threadId: s.native, excludeTurns: true, ...common }, this.want)
      : await opened(this.server, 'thread/start', { ...common, dynamicTools: [{ type: 'namespace', name: 'crew', description: 'Tools of Figment, the system you work in.', tools: this.tools.map(t => ({ type: 'function', name: t.name, description: t.description.replaceAll('AskUserQuestion', 'ask_question'), inputSchema: schema(t) })) }] }, this.want)
    this.thread = o.thread.id
    if (!resume) this.base = { inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: 0 }
    this.model = s.model || o.model
    if (paid) this.priced(this.model)
    this.standard = { model: s.model ? '' : o.model, effort: s.effort ? '' : o.reasoningEffort ?? '' }
    if (!existsSync(recordOf(s.id))) begin(s.id, s.cwd, o.model, this.tools.map(t => t.name))
    if (s.effort) await this.server.ask('thread/settings/update', { threadId: this.thread, effort: s.effort })
    if (this.closed) return
    this.on({ type: 'native', id: this.thread }); this.on({ type: 'ready', max: this.context.max })
    void this.server.ask<{ data: Model[] }>('model/list', {}).then(r => {
      this.models = r.data
      this.on({ type: 'models', models: modelsOf(r.data) })
    }).catch(() => {})
    if (!paid) void this.server.ask<{ rateLimits: RateLimits }>('account/rateLimits/read', {}).then(r => this.limits(r.rateLimits)).catch(() => {})
  }

  /** Without a price nobody could tell what is billed. */
  private priced(model: string) { if (!isPriced(model)) throw new Error(`There is no price for ${model}, so it cannot be used with a key that is billed by token. Choose another model.`) }

  // ---- what is said to it
  send(m: Message) { this.last = this.last.then(() => this.say(m)).catch(e => { if (!this.closed && !this.failure && !this.server.gone) this.finish({ id: randomUUID(), status: 'failed', error: { message: e.message, codexErrorInfo: null, additionalDetails: null }, durationMs: 0 }) }) }
  private async say(m: Message) {
    const input = [...m.texts.map(text => ({ type: 'text', text, text_elements: [] })), ...m.images.map(i => ({ type: 'image', url: `data:${i.type};base64,${i.data}` }))]
    this.unwritten.push(m)
    if (m.steer) {
      await this.running()
      // The turn may end in the same moment. Then it begins one of its own.
      if (this.turn) { try { await this.server.ask('turn/steer', { threadId: this.thread, expectedTurnId: this.turn, clientUserMessageId: m.id, input }); return } catch (e) { if (!(e instanceof Refused)) throw e } }
    }
    const begun = new Promise<void>(done => this.begun.push(done))
    try { await this.server.ask('turn/start', { threadId: this.thread, clientUserMessageId: m.id, input }) } catch (e) { this.unwritten = this.unwritten.filter(u => u !== m); throw e }
    await Promise.race([begun, this.server.ended])
  }
  /** Waits for a turn that is about to begin. */
  private async running() { if (!this.turn && this.begun.length) await Promise.race([new Promise<void>(done => this.begun.push(done)), new Promise(done => setTimeout(done, 5000))]) }
  note(n: Note) {
    const text = `<side-chat id="${n.from}" title="${n.title.replace(/["<>\n]/g, ' ')}">\n${n.text.trim().replaceAll('</side-chat', '< /side-chat')}\n</side-chat>`
    const item: Item = { id: n.id, kind: 'notice', ts: Date.now(), tone: 'back', text: n.text.trim(), meta: { from: n.from, title: n.title } }
    this.last = this.last.then(async () => { await this.server.ask('thread/inject_items', { threadId: this.thread, items: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }] }); this.write(item) })
      .catch(e => { if (!this.closed) this.on({ type: 'items', ops: [['put', { id: randomUUID(), kind: 'notice', tone: 'error', ts: Date.now(), text: `The note did not reach Codex: ${e.message}` }]] }) })
    return [item]
  }
  async interrupt() { await this.last; await this.running(); if (this.turn) await this.server.ask('turn/interrupt', { threadId: this.thread, turnId: this.turn }) }
  async configure(p: { model?: string; effort?: string; mode?: Mode }) {
    await this.ready
    const usual = this.models.find(m => m.isDefault), patch: Record<string, unknown> = {}
    if (p.model !== undefined) patch.model = p.model || this.standard.model || usual?.model
    if (p.effort !== undefined) patch.effort = p.effort || this.standard.effort || usual?.defaultReasoningEffort
    if (p.mode) { this.want = limitsFor(p.mode); Object.assign(patch, change(this.want)) }
    if (patch.model && this.s.access.billed) this.priced(String(patch.model))
    this.changing++
    try { await this.server.ask('thread/settings/update', { threadId: this.thread, ...patch }); if (patch.model) this.model = String(patch.model) }
    // Whatever holds now, it is not known to be what was asked for.
    catch (e: any) { if (p.mode) this.fail(`Stopped: Codex did not change the mode (${e.message}).`); throw e } finally { this.changing-- }
    this.compare()
  }
  /** Codex says what applies whenever its settings change. */
  private compare() {
    if (this.changing || !this.settings) return
    const wrong = differs(this.want, this.settings); this.settings = undefined
    if (wrong) this.fail(`Stopped: Codex did not take over the limits of this session (${wrong}).`)
  }
  async usage() { return { ...this.context } }
  async rewind() { throw new Error('Codex cannot put files back.') }
  async stopJob() { throw new Error('Codex does not name its background work.') }
  close(grace: number) { this.closed = true; this.server.leave(grace) }
  lastWords() { return this.server.said }

  // ---- what comes back
  private write(item: Item, turn = this.turn) { appendFileSync(recordOf(this.s.id), JSON.stringify({ turn, item } satisfies Line) + '\n') }
  private tell(text: string, tone: Item['tone'] = 'error') { const item: Item = { id: randomUUID(), kind: 'notice', tone, ts: Date.now(), text }; this.put(item); this.write(item) }
  private put(item: Item) { this.on({ type: 'items', ops: [['put', item]] }) }
  private hear(method: string, p: any) {
    if (this.closed) return
    this.on({ type: 'alive' })
    // Agents that Codex starts by itself are threads of their own.
    if (p.threadId && this.thread && p.threadId !== this.thread) return
    switch (method) {
      case 'turn/started': this.turn = p.turn.id; this.under = this.want; this.answer = ''; this.steps = 0; this.begun.splice(0).forEach(f => f()); return this.on({ type: 'working', fresh: true })
      case 'item/started': case 'item/completed': return this.item(p.item, p.turnId, method === 'item/completed')
      case 'item/agentMessage/delta': return this.on({ type: 'items', ops: [['delta', `${p.turnId}:${p.itemId}`, p.delta, 'text']] })
      case 'item/reasoning/summaryTextDelta': case 'item/reasoning/textDelta': return this.on({ type: 'items', ops: [['delta', `${p.turnId}:${p.itemId}`, p.delta, 'thinking']] })
      case 'thread/tokenUsage/updated': return this.count(p.tokenUsage, p.turnId)
      case 'account/rateLimits/updated': return this.limits(p.rateLimits)
      case 'thread/settings/updated': this.settings = p.threadSettings; return this.compare()
      case 'item/autoApprovalReview/completed': if (p.review.status !== 'approved' && p.review.status !== 'aborted') this.tell(`Refused by the automatic review of Codex: ${p.review.rationale || p.review.status}`, 'info'); return
      case 'serverRequest/resolved': return this.asks.get(String(p.requestId))?.abort()
      case 'turn/completed': return this.finish(p.turn)
      case 'error':
        if (p.willRetry) { this.retries++; const m = /(\d+)\/(\d+)/.exec(p.error.message); return this.on({ type: 'retry', attempt: m ? Number(m[1]) : this.retries, of: m ? Number(m[2]) : this.retries }) }
        return // the end of the turn says it again
      case 'warning': case 'configWarning': return this.server.log(`${p.message ?? p.summary}\n`)
    }
  }
  private item(i: ThreadItem, turn: string, done: boolean) {
    this.items.set(i.id, i)
    if (i.type === 'userMessage') {
      if (!done) return
      const at = Math.max(0, this.unwritten.findIndex(m => m.id === i.clientId)), [m] = this.unwritten.splice(at, 1)
      if (m) this.write({ id: m.id, kind: 'user', ts: Date.now(), text: m.texts.filter(t => !t.startsWith('<system-reminder>')).join('\n\n'), images: m.images.map(p => `data:${p.type};base64,${p.data}`), ...(m.steer ? { meta: { steer: true } } : {}) }, turn)
      return
    }
    if (i.type === 'contextCompaction') this.on({ type: 'status', compacting: !done })
    if (this.retries) { this.retries = 0; this.on({ type: 'working', fresh: true }) }
    if (done && i.type === 'agentMessage') this.answer = i.text
    const item = show(i, turn, done)
    if (done && item?.tool) this.on({ type: 'hook', name: item.tool.error ? 'PostToolUseFailure' : 'PostToolUse', input: { tool_name: item.tool.name, tool_input: item.tool.input } })
    if (item) { this.put(item); if (done) this.write(item, turn) } else if (done) this.on({ type: 'items', ops: [['del', `${turn}:${i.id}`]] })
  }
  /** The totals run over the whole thread. The first one after a resume may already hold the first step of this turn. */
  private count(u: ThreadTokenUsage, turn: string) {
    if (!this.base) { this.base = { ...u.total }; if (turn === this.turn) for (const k of Object.keys(u.last) as (keyof TokenUsage)[]) this.base[k] -= u.last[k] }
    if (turn === this.turn) this.steps++
    const before = this.total ?? this.base, step = Object.fromEntries((Object.keys(u.total) as (keyof TokenUsage)[]).map(k => [k, Math.max(0, u.total[k] - before[k])])) as TokenUsage
    if (step.totalTokens) { this.cost += dollars(this.model, step); this.guessed ||= !isPriced(this.model) }
    if (step.totalTokens) this.on({ type: 'cost', cost: this.cost })
    // Codex knows no limit in dollars, so it is stopped at it from here.
    if (this.s.budget && this.turn && !this.over && this.spent + this.cost >= this.s.budget) { this.over = true; void this.server.ask('turn/interrupt', { threadId: this.thread, turnId: this.turn }).catch(() => {}) }
    this.total = u.total; this.context = { used: u.last.totalTokens, max: u.modelContextWindow ?? this.context.max }
  }
  private limits(r: RateLimits) {
    if (this.s.access.billed) return // they are those of a plan
    // A refusal can come with a message that names no window at all: what was known still holds.
    const all = limitsOf(r); if (!all.length) return
    for (const l of all) this.on({ type: 'limit', ...l })
    this.full = all.filter(l => l.info.usedPercent >= 100 && l.info.resetsAt).map(l => l.info.resetsAt!).sort((a, b) => b - a)[0]
    if (this.full && (r.credits?.hasCredits || r.credits?.unlimited) && !this.bought) { this.bought = true; this.tell(`The ChatGPT plan is used up until ${when(this.full)}. Codex goes on with the credits bought for this account.`, 'info') }
  }
  private finish(t: Turn) {
    for (const a of [...this.asks.values(), ...this.calls]) a.abort()
    const now = this.total, base = this.base, used = (k: keyof TokenUsage) => now && base ? Math.max(0, now[k] - base[k]) : 0
    const tokensIn = used('inputTokens'), cached = used('cachedInputTokens'), tokensOut = used('outputTokens'), ok = t.status === 'completed', reason = reasonOf(t.error), until = reason === 'limit' && this.full ? ` The plan is used up until ${when(this.full)}.` : '', cost = this.cost, guessed = this.guessed, error = scrub(ok ? '' : this.over && t.status === 'interrupted' ? `Reached maximum budget ($${this.s.budget})` : (t.error?.message ?? (t.status === 'interrupted' ? 'Interrupted.' : 'The turn failed.')) + until)
    if (now) this.base = now
    this.spent += cost; this.cost = 0; this.over = this.guessed = false
    const id = `${t.id}:end`, ms = t.durationMs ?? 0
    if (t.status === 'failed') this.write({ id, kind: 'notice', tone: 'error', ts: Date.now(), text: error }, t.id)
    this.write({ id: `${id}:r`, kind: 'result', ts: Date.now(), meta: { cost, billed: this.s.access.billed, tokens: { in: tokensIn, out: tokensOut }, ms, turns: this.steps, context: this.context.used } }, t.id)
    this.turn = ''; this.items.clear()
    this.on({ type: 'result', id, ok, text: ok ? this.answer : '', error, cost, ms, turns: this.steps, tokensIn, cached, tokensOut, billed: this.s.access.billed, guessed, model: this.model, reason })
    this.on({ type: 'hook', name: 'Stop', input: {} })
  }

  // ---- what it asks
  private card(id: Asked['id'], q: Omit<Question, 'signal'>) {
    const stop = new AbortController(); this.asks.set(String(id), stop)
    return new Promise<Answer>(done => this.on({ type: 'ask', question: { ...q, signal: stop.signal }, answer: a => { this.asks.delete(String(id)); done(a) } }))
  }
  /** The turn under way may still ask although the mode has changed since. In a mode that never asks this is a no. */
  private never() {
    if (this.want.approvalPolicy !== 'never') return false
    this.tell('Refused without asking: this mode does not ask.', 'info'); return true
  }
  private asked({ id, method, params: p }: Asked) {
    // With full access a turn from before the switch may still ask. That is a yes, as for every turn after it.
    const { server } = this, free = this.want === FULL, late = this.closed || (p.threadId && this.thread && p.threadId !== this.thread)
    const decide = (a: Answer) => server.answer(id, { decision: a.yes ? a.always ? 'acceptForSession' : 'accept' : a.interrupt ? 'cancel' : 'decline' })
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        if (late) return server.answer(id, { decision: 'decline' })
        if (free) return server.answer(id, { decision: 'accept' })
        if (this.never()) return server.answer(id, { decision: 'decline' })
        // Where every command is asked for, only a reason tells the ones that want out, and the model may leave it away.
        const more = p.additionalPermissions, leaves = !more && (this.under.approvalPolicy !== 'untrusted' || !!p.reason), open = this.under.permissions === OPEN || !!more?.network?.enabled
        const what = more ? `It asks for more than this session has: ${rights(more)}.` : leaves ? `It asks to leave the sandbox. If you allow it, ${WRITES}` : `Codex does not say whether this one stays in the sandbox. If it does not, ${WRITES}`
        return void this.card(id, { kind: 'permission', tool: 'Bash', input: { command: plain(p.command ?? ''), cwd: p.cwd }, title: more ? more.network?.enabled && !more.fileSystem ? 'Open the network for this command?' : 'Give this command more rights?' : leaves ? 'Run outside the sandbox?' : undefined, description: `${what} ${open ? REACHES : SHUT}`, reason: p.reason ?? undefined, canAlways: true }).then(decide)
      }
      case 'item/fileChange/requestApproval': {
        if (late) return server.answer(id, { decision: 'decline' })
        if (free) return server.answer(id, { decision: 'accept' })
        if (this.never()) return server.answer(id, { decision: 'decline' })
        const i = this.items.get(p.itemId), changes = i?.type === 'fileChange' ? i.changes : [], input = patch(changes)
        const hit = hits(this.s.cwd, [...changes.flatMap(c => c.kind.type === 'update' && c.kind.move_path ? [c.path, c.kind.move_path] : [c.path]), ...(p.grantRoot ? [p.grantRoot] : [])]) ?? (p.grantRoot && holds(p.grantRoot))
        // Without the change itself nobody could tell what they allow.
        if (hit || !changes.length) { this.tell(hit ? `Refused without asking: ${hit} is private to this server.` : 'Refused: Codex did not say what it wanted to change.'); return server.answer(id, { decision: 'decline' }) }
        return void this.card(id, { kind: 'permission', tool: 'Patch', input, title: input.files.length === 1 ? 'Change this file?' : `Change these ${input.files.length} files?`, description: p.grantRoot ? `It asks to write anywhere in ${p.grantRoot} for the rest of the session.` : undefined, reason: p.reason ?? undefined, canAlways: true }).then(decide)
      }
      case 'item/permissions/requestApproval': {
        if (free && !late) return server.answer(id, { permissions: Object.fromEntries(Object.entries(p.permissions).filter(([, v]) => v)), scope: 'turn' })
        if (late || this.never()) return server.answer(id, { permissions: {}, scope: 'turn' })
        return void this.card(id, { kind: 'permission', tool: 'Permissions', input: p.permissions, title: 'Give this session more rights?', description: `It asks for: ${rights(p.permissions)}.${p.permissions.network?.enabled ? ` ${REACHES}` : ''}`, reason: p.reason ?? undefined, canAlways: true })
          .then(a => server.answer(id, { permissions: a.yes ? Object.fromEntries(Object.entries(p.permissions).filter(([, v]) => v)) : {}, scope: a.yes && a.always ? 'session' : 'turn' }))
      }
      case 'mcpServer/elicitation/request': return server.answer(id, { action: 'decline', content: null, _meta: null })
      case 'item/tool/requestUserInput': {
        if (late) return server.answer(id, { answers: {} })
        const questions = p.questions as UserQuestion[]
        return void this.card(id, { kind: 'question', tool: 'AskUserQuestion', input: { questions: questions.map(q => ({ question: q.question, header: q.header, options: q.options ?? [], multiSelect: false })) }, canAlways: false })
          .then(a => server.answer(id, { answers: a.yes ? Object.fromEntries(questions.map(q => [q.id, { answers: [String(a.input.answers?.[q.question] ?? '')] }])) : {} }))
      }
      case 'item/tool/call': return void this.call(p, !!late).then(r => server.answer(id, { contentItems: [{ type: 'inputText', text: r.text }], success: r.ok }))
      default: return server.refuse(id, `Figment does not answer ${method}.`)
    }
  }
  private async call(p: any, late: boolean): Promise<{ ok: boolean; text: string }> {
    const t = p.namespace === 'crew' ? this.tools.find(t => t.name === p.tool) : undefined
    if (late || !t) return { ok: false, text: late ? 'The session ended.' : `The tool ${p.tool} is not there any more. Go on without it.` }
    const args = z.object(t.shape).safeParse(p.arguments ?? {})
    if (!args.success) return { ok: false, text: `These arguments do not fit: ${z.prettifyError(args.error)}` }
    const stop = new AbortController(); this.calls.add(stop)
    try { const r = await t.handler(args.data, { signal: stop.signal }); return { ok: !r.isError, text: contentText(r.content) } }
    catch (e: any) { return { ok: false, text: e.message } } finally { this.calls.delete(stop) }
  }
  /** Codex has no tool of its own for this outside of its plan mode. */
  private asking() {
    return tool('ask_question', 'Asks the person a question and waits for the answer. Use it only when you cannot go on without a decision that is theirs to make.', {
      question: z.string(), header: z.string().max(30).optional().describe('One or two words on what it is about'),
      options: z.array(z.object({ label: z.string(), description: z.string().default('') })).min(2).max(4).describe('The answers to choose from. They can also write one of their own'), several: z.boolean().optional().describe('More than one may be chosen'),
    }, async (q, { signal }) => {
      const id = randomUUID(), asked = this.card(id, { kind: 'question', tool: 'AskUserQuestion', input: { questions: [{ question: q.question, header: q.header ?? '', options: q.options, multiSelect: !!q.several }] }, canAlways: false })
      signal.addEventListener('abort', () => this.asks.get(id)?.abort())
      const a = await asked
      return { content: [{ type: 'text', text: a.yes ? `They answered: ${a.input.answers?.[q.question] ?? ''}` : `They did not answer: ${a.why}` }] }
    })
  }
}
const schema = (t: Tool) => { const { $schema, ...s } = z.toJSONSchema(z.object(t.shape), { io: 'input', unrepresentable: 'any' }) as any; return s }

// ---------------------------------------------------------------- the driver
let looked: { at: number; version: string } | undefined
const version = () => new Promise<string>((ok, no) => execFile(config.codexPath, ['--version'], { env: childEnv({ CODEX_HOME: config.codexHome }), timeout: 20_000 }, (e, out) => e ? no(new Error('Codex is not installed on this server, or it does not start.')) : ok(/\d+\.\d+\.\d+\S*/.exec(out)?.[0] ?? 'unknown')))
/** Known once Codex was used. */
export const codexVersion = () => looked?.version
let there: { at: number; value: Promise<boolean> } | undefined
/** Asked by every page, so the answer may be some minutes old. */
export const isInstalled = () => { if (!there || Date.now() - there.at > HOUR / 6) there = { at: Date.now(), value: version().then(() => true, () => false) }; return there.value }
export const codex: Driver = {
  name: 'codex',
  can: { allow: false, steer: true, note: true, fork: true, rewind: false, stopJob: false, usage: true, plugins: false, hooks: true, commands: false, external: false, cost: false },
  brings: ['.codex/config.toml', '.codex/hooks.json', '.codex/hooks', '.codex/rules'], climbs: true,
  async prepare(paid) {
    mkdirSync(config.codexHome, { recursive: true, mode: 0o700 }); chmodSync(config.codexHome, 0o700)
    const key = paid ? keyFor('openai-api') : undefined, access = { env: {}, key, billed: paid, paid }
    if (paid && !key) throw new Error('There is no OpenAI key. Enter one under Settings.')
    if (looked && Date.now() - looked.at < HOUR) return access
    looked = { at: Date.now(), version: await version() }
    if (looked.version !== VERSION) console.warn(`codex: version ${looked.version} is installed, the driver was made for ${VERSION}`)
    return access
  },
  open(s, on) {
    if (s.allow.length) throw new Error(`Codex cannot keep to rules for what may go without asking (${s.allow.join(', ')}). Take them out, or use Claude.`)
    mayOpen(s.cwd)
    return new CodexSession(s, on)
  },
  async fork(id, o) {
    mayOpen(o.cwd); await codex.prepare(false)
    const file = recordOf(id), text = existsSync(file) ? readFileSync(file, 'utf8') : '', all = linesOf(text), cut = o.upTo ? all.findIndex(l => l.item.id === o.upTo) : -1
    if (!o.native || (o.upTo && cut < 0)) throw new Error('There is nothing to copy there yet.')
    const turn = o.upTo ? all[cut].turn : '', kept = turn ? all.slice(0, all.findLastIndex(l => l.turn === turn) + 1) : all
    const child = randomUUID(), limits = limitsFor(o.mode), server = new Server(child, o.cwd, { note: () => {}, asked: a => server.refuse(a.id, 'Nothing runs here.') })
    try {
      await server.greet()
      const r = await opened(server, 'thread/fork', { threadId: o.native, excludeTurns: true, ...(turn ? { lastTurnId: turn } : {}), ...terms(o, limits) }, limits)
      await server.ask('thread/name/set', { threadId: r.thread.id, name: o.title }).catch(() => {})
      begin(child, o.cwd, r.model, toolsOf(id), kept)
      return { id: child, native: r.thread.id }
    } finally { server.leave(2000); await server.ended }
  },
  toolsOf,
  messageOf: item => item.replace(/:end:r$/, ':end'),
  async rename() { /* The name is kept by Figment. */ },
  async once() { throw new Error('Codex has no small model for that.') },
  sessions, fileOf: id => existsSync(recordOf(id)) ? recordOf(id) : undefined,
  back(file, end, want = 200) {
    const upto = Number.isFinite(end) ? end! : undefined, b = piece(file, 0, upto), stop = b.length, items = new Items()
    // From the end, line by line, until there are enough.
    let at = stop, n = 0
    while (at > 0 && n < want) { at = b.lastIndexOf(10, at - 2) + 1; n++ }
    linesOf(b.subarray(at).toString()).forEach(l => items.put(l.item))
    return { items: items.list, start: at, end: stop }
  },
  forward(file, from) { const b = piece(file, from); return { items: linesOf(b.toString()).map(l => l.item), end: from + b.length } },
  subagent: () => [], externals: () => new Map(), appName: () => 'another Codex window',
}
