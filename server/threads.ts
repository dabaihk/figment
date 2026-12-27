// The thread layer: one thread is one session of the program behind a driver. A thread is either driven from here,
// open in another program such as the desktop app (then it is followed read-only), or at rest on disk.
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync, watch, type FSWatcher } from 'node:fs'
import { cpus, freemem, totalmem } from 'node:os'
import { EventEmitter } from 'node:events'
import { dirname, join, sep } from 'node:path'
import { config } from './config.ts'
import { all, insert, one, run, setSetting, setting, update } from './db.ts'
import { bus, changed, emit } from './bus.ts'
import { keyOf } from './plans.ts'
import { projectOf } from './projects.ts'
import { questionIn } from './question.ts'
import { endAll, hasJobs, stillRunning } from './processes.ts'
import { billsTo, chosen, capOf, capText, atCap, isPaid, left, NAME, refusedBy, route, running, stopped } from './backends.ts'
import { driverOf, drivers, programOf, type Backend, type Program } from './drivers/index.ts'
import { scrub } from './keys.ts'
import { Items, type Answer, type Event, type External, type Job, type Mode, type Op, type Question, type Reason, type Session, type SessionFile, type Setup } from './drivers/driver.ts'
import type { Tool } from './tool.ts'

export type Ask = {
  id: string; kind: 'permission' | 'question' | 'plan' | 'help'; tool: string; input: any; title?: string; description?: string
  reason?: string; canAlways: boolean; at: number; thread: string; /** The program that asks. */ backend: Program; /** The terminal opened for it. */ term?: string
}
type PendingAsk = Ask & { resolve: (a: Answer) => void }
export type TurnResult = {
  ok: boolean; text: string; error: string; cost: number; turns: number; tokensIn: number; tokensOut: number; background: number; interrupted: boolean; reason?: Reason
}
export class Problem extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status } }

const HELP = 'ask_for_help'
export const MODES: Mode[] = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk']
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** The efforts a model knows. Those of Claude are fixed; other programs say it with their models, and nothing is known before the first list. */
export function checkChoice(backend: Program, model: string, effort: string) {
  if (backend === 'claude') { if (effort && !EFFORTS.includes(effort)) throw new Problem('Unknown effort level.'); return }
  const list = models(backend); if (!list.length) return
  const m = list.find(m => model ? m.value === model : m.isDefault)
  if (model && !m) throw new Problem(`${backend === 'codex' ? 'Codex' : backend} does not offer the model ${model}.`)
  if (effort && m && !m.supportedEffortLevels.includes(effort)) throw new Problem(`${m.displayName} does not know the effort "${effort}". It takes ${m.supportedEffortLevels.join(', ')}.`)
}
export const knows = (backend: Program, model: string, effort: string) => { try { checkChoice(backend, model, effort); return true } catch { return false } }

export type StartOptions = {
  cwd: string; prompt: string; images?: string[]; title?: string; model?: string; effort?: string; mode?: Mode
  /** What pays for it. The program that belongs to it stays for its whole life. */
  backend?: Backend
  agentId?: string; taskId?: number; append?: string; budget?: number; allow?: string[]; id?: string; human?: boolean; project?: string
}
/** Who a message comes from. Only what the person typed is marked as theirs; `chain` counts the automatic steps that led here. */
export type From = { human?: boolean; chain?: number; lead?: string }
/** Set by the team layer: the tools every thread gets for working with tasks, agents and reports. */
export const extensions: { prepareReply?: (t: Thread) => void; replied?: (t: Thread) => void; tools?: (t: Thread) => Tool[]; spent?: (usd: number) => void; plugins?: (t: Thread) => { path: string; skills: string[] }[]; /** What a session is told about itself, when nobody said so at its start. */ append?: (t: Thread) => string | undefined; listening: (type: string) => boolean } = { listening: () => false }

// ---------------------------------------------------------------- trust
const under = (p: string, r: string) => p === r || p.startsWith(r + sep)
/** Does the folder bring settings that can run things, and has the person agreed to them? Work done there before with Claude Code counts. */
export function trustOf(cwd: string, backend: Program = 'claude') {
  const driver = drivers[backend], from = [cwd]
  if (driver.climbs) for (let d = cwd; !existsSync(join(d, '.git')) && dirname(d) !== d;) from.push(d = dirname(d))
  const brings = from.flatMap(d => driver.brings.map(f => join(d, f)).filter(f => existsSync(f)).map(f => d === cwd ? f.slice(cwd.length + 1) : f))
  const mine = new Set(all('select id from threads where mine=1').map(r => r.id))
  const trusted = !brings.length || setting<string[]>('trusted', []).some(r => under(cwd, r)) || (backend === 'claude' && (under(cwd, config.worktrees) || driver.sessions().some(f => f.cwd === cwd && !mine.has(f.id))))
  return { trusted, brings }
}
export const trust = (cwd: string) => setSetting('trusted', [...new Set([...setting<string[]>('trusted', []), cwd])])

/** The program behind a session. One that was never opened here belongs to Claude Code. */
export const driverFor = (id: string) => driverOf(one('select backend from threads where id=?', id)?.backend)
export const sessions = (): SessionFile[] => Object.values(drivers).flatMap(d => d.sessions())
const externals = () => new Map(Object.values(drivers).flatMap(d => [...d.externals()]))
/** Only programs outside of Figment that Claude Code knows of can have a session open. */
const appName = (app: string) => drivers.claude.appName(app)

/** It was dealt with: answered, put away, or taken up in another program. */
export function needless(id: string) { if (Number(run(`update threads set needs='' where id=? and needs<>''`, id).changes)) changed('attention') }
let external = new Map<string, External>()
export const externalOf = (id: string) => external.get(id)
const threads = new Map<string, Thread>()
let leaving = false
export const liveThreads = () => [...threads.values()].filter(t => t.session)
/** The captain changed what the modes of a program mean, so its open sessions are told theirs again. */
export const refit = (p: Program) => Promise.all(liveThreads().filter(t => t.backend === p).map(t => t.session!.configure({ mode: t.mode }).catch(() => { /* the session ends and says why */ })))
export const pendingAsks = (): Ask[] => [...threads.values()].flatMap(t => t.publicAsks())

/** What a driver says no to is meant for the person. */
const refused = (e: Error): never => { throw e instanceof Problem ? e : new Problem(scrub(e.message), 409) }
export class Thread extends EventEmitter {
  state: 'rest' | 'starting' | 'running' | 'waiting' | 'ready' = 'rest'
  items = new Items()
  /** The running program, while there is one. */
  session?: Session
  asks = new Map<string, PendingAsk>()
  background: Job[] = []
  model = ''; effort = ''; mode: Mode = 'default'; cwd = ''
  context = { used: 0, max: 0 }
  retry = ''
  viewers = 0
  /** What this turn said it needs from the person, and whether the person started it. */
  need = ''; human = false
  chain?: number; made = 0; sides = 0
  /** Jobs from before a restart. Claude takes them for stopped. */
  private outlived: ReturnType<typeof stillRunning> = []
  /** Dollars this thread has cost since it was opened. */
  spent = 0
  start = 0 // where the earlier part of the transcript ends
  agentId?: string; taskId?: number; append?: string; budget?: number; allow: string[] = []
  /** The project it was started in. A session from elsewhere goes by its folder. */
  home = ''
  backend: Program = 'claude'; /** What was chosen to pay for it. */ pays: Backend = 'claude'; /** What pays for the last turn: the same, or what took over. */ used: Backend = 'claude'; /** The program's own id for it, where that is another one. */ native = ''
  get driver() { return drivers[this.backend] }
  get project() { return this.home || projectOf(this.cwd) }
  /** What the running turn is billed to, if it is, and what it has cost so far. */
  bills?: Backend; live = 0
  /** Dollars when the program started, and what was left of the month cap then: it is told both only once. */
  private began = 0; private share = Infinity; /** Stopped because the month cap was reached. */ private capped = false
  private at = 0; private touched = Date.now()
  private watcher?: FSWatcher; private poll?: NodeJS.Timeout
  private interrupted = false; private loaded = false
  private closing?: Promise<void>
  id: string
  constructor(id: string) {
    super(); this.id = id
    const r = one('select * from threads where id=?', id)
    if (r) Object.assign(this, { cwd: r.cwd, model: r.model, effort: r.effort, mode: r.mode, agentId: r.agent_id ?? undefined, taskId: r.task_id ?? undefined, home: r.project, backend: programOf(r.backend), pays: r.pays || r.backend, used: one('select backend from usage where thread_id=? order by id desc limit 1', id)?.backend ?? (r.pays || r.backend), native: r.native_id })
  }

  // ---- reading
  load() {
    if (this.loaded) return
    this.loaded = true
    const file = this.driver.fileOf(this.id)
    if (!file) return
    const r = this.driver.back(file)
    for (const i of r.items) this.items.put(i)
    this.start = r.start; this.at = r.end
    this.cwd ||= this.driver.sessions().find(f => f.id === this.id)?.cwd ?? config.defaultCwd
    const last = [...this.items.list].reverse().find(i => i.meta?.context)
    if (last) this.context.used = last.meta!.context
  }
  /** While nothing here drives the thread, its file may still grow: another program has it open. */
  follow() {
    if (this.watcher || this.session) return
    const file = this.driver.fileOf(this.id)
    if (!file) return
    const read = () => {
      if (this.session) return
      try {
        const r = this.driver.forward(file, this.at)
        this.at = r.end
        this.ops(r.items.map(i => ['put', i]))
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
  publicAsks(): Ask[] { return [...this.asks.values()].map(({ resolve, ...a }) => a) }
  view() {
    const ext = externalOf(this.id)
    return {
      id: this.id, backend: this.backend, pays: this.pays, used: this.used, can: this.driver.can, state: this.state, model: this.model, effort: this.effort, mode: this.mode, cwd: this.cwd, asks: this.publicAsks(),
      branches: all('select id, title, branch, parent_at at, merged_at merged, archived, created_at from threads where parent_id=? order by created_at', this.id).map(b => ({ ...b, state: threads.get(b.id)?.session ? threads.get(b.id)!.state : 'rest' })),
      background: this.background.map(({ own, ...b }) => b), context: this.context, retry: this.retry, agentId: this.agentId, taskId: this.taskId, live: !!this.session,
      external: ext && !this.session ? ext : null, queue: all('select id, text, images from queue where thread_id=? order by position', this.id).map(r => ({ ...r, images: JSON.parse(r.images).length })),
    }
  }

  // ---- what pays
  /** What the next turn is paid with, and whether the running program has to make way for another one. */
  private plan() {
    const { use, stop } = route(this.pays, !!this.agentId, this.id)
    // Its jobs in the background would end with the program, so it stays as long as it may. Not on a key that only stood in.
    const stay = !!this.session && this.background.length > 0 && (!isPaid(this.used) || this.used === this.pays) && !stopped(this.used, this.id)
    if (stay) return { use: this.used, change: false }
    return { use, stop, change: !!this.session && !!use && (use !== this.used || this.stale()) }
  }
  /** The program heard at its start how much is left of the month. Others may have spent of it since, or the cap was changed. */
  private stale() {
    if (!this.bills) return false
    const spent = this.spent - this.began, own = this.budget ? this.budget - spent : Infinity, knows = Math.min(own, this.share - spent), now = Math.min(own, left(this.bills, this.id))
    return knows !== now && (now < knows * 0.9 || knows < now * 0.5)
  }
  private async settlePay() {
    const p = this.plan(); if (!p.use) throw new Problem(p.stop!.why, 409)
    if (p.change) await this.close()
    if (p.use !== this.used || (p.stop && !this.session)) {
      if (p.use !== this.pays && p.stop) this.ops([['put', { id: randomUUID(), kind: 'notice', tone: 'info', ts: Date.now(), text: `${p.stop.why} This goes on with the ${NAME[p.use]}${isPaid(p.use) ? `, billed by token, up to $${capOf(p.use)} a month` : ''}.` }]])
      this.used = p.use; this.emit('state')
    }
  }
  /** What this turn may still cost. */
  held() { return Math.max(this.live, this.budget ? this.budget - (this.spent - this.began) : 0) }
  /** The month is used up: whatever is billed to the same key stops. */
  capStop() { if (this.capped) return; this.capped = true; void this.stop() }

  // ---- driving
  private opening?: Promise<void>
  /** Only one start at a time: whoever comes meanwhile waits for the same one. */
  private open(resume: boolean) { return this.session ? Promise.resolve() : this.opening ??= this.begin(resume).finally(() => { this.opening = undefined }) }
  private async begin(resume: boolean) {
    if (leaving) throw new Problem('Figment is restarting. Try again in a moment.', 503)
    await this.closing
    const access = await this.driver.prepare(isPaid(this.used)).catch(refused)
    if (leaving) throw new Problem('Figment is restarting. Try again in a moment.', 503)
    await makeRoom()
    const ext = externalOf(this.id)
    if (resume && ext) throw new Problem(`This session is open in ${appName(ext.app)}. Close it there, or fork it to continue here.`, 409)
    this.load(); this.unfollow()
    if (!existsSync(this.cwd)) throw new Problem(`The folder ${this.cwd} no longer exists.`)
    const bills = access.billed ? billsTo(this.used, true) : undefined, rest = bills ? left(bills, this.id) : Infinity
    if (bills && rest <= 0) throw new Problem(atCap(bills) ? capText(bills) : stopped(this.used, this.id)?.why ?? capText(bills), 409)
    Object.assign(this, { bills, share: rest, began: this.spent, live: 0, capped: false })
    this.set('starting')
    this.outlived = resume ? stillRunning(this.id) : []
    const session: Session = (this.session = this.launch({
      access, id: this.id, native: this.native, resume, cwd: this.cwd, trusted: trustOf(this.cwd, this.backend).trusted, model: this.model, effort: this.effort, mode: this.mode, budget: Math.min(this.budget || Infinity, rest) === Infinity ? undefined : Math.min(this.budget || Infinity, rest),
      append: this.append ?? extensions.append?.(this), tools: extensions.tools?.(this) ?? [], plugins: this.driver.can.plugins ? extensions.plugins?.(this) ?? [] : [], allow: this.allow,
    }, e => this.hear(e, session)))
  }
  private launch(s: Setup, on: (e: Event) => void) { try { return this.driver.open(s, on) } catch (e: any) { this.set('rest'); return refused(e) } }
  private hook(name: string, input: any) {
    const type = `hook.${name}`
    if (!extensions.listening(type)) return
    emit(type, `${name}${input.tool_name ? ` · ${input.tool_name}` : ''}`, { tool: input.tool_name, input: JSON.stringify(input.tool_input ?? '').slice(0, 2000), agent: this.agentId, thread: this.id, cwd: this.cwd, project: this.project }, this.id)
  }
  /** The process is gone or on its way out: settle whatever still waits for it. */
  private release(failure: string) {
    failure = scrub(failure)
    // What a turn cost before it was cut off is billed all the same, though the program cannot say it any more.
    const cut = this.bills ? this.live : 0; this.live = 0
    if (cut) { this.spent += cut; this.record({ cost: cut, billed: true }); run('update threads set cost=cost+? where id=?', cut, this.id) }
    const said = this.session?.lastWords() ?? ''
    this.session = undefined
    for (const a of this.asks.values()) a.resolve({ yes: false, why: 'The session ended.' })
    this.asks.clear(); this.background = []
    const busy = this.state === 'running' || this.state === 'waiting' || this.state === 'starting', interrupted = this.interrupted
    this.interrupted = false; this.retry = ''
    if (failure || busy) {
      const text = failure || scrub(said).trim().split('\n').pop() || 'The session ended before the turn finished.'
      if (!interrupted) this.ops([['put', { id: randomUUID(), kind: 'notice', tone: 'error', ts: Date.now(), text }]])
      if (busy) this.emit('turn', { ok: false, text: '', error: text, cost: cut, reason: this.capped ? 'limit' : undefined, turns: 0, tokensIn: 0, tokensOut: 0, background: 0, interrupted } satisfies TurnResult)
    }
    this.set('rest')
    if (!this.closing) this.settle()
  }
  private settle() {
    if (this.session) return
    try { const f = this.driver.fileOf(this.id); if (f) this.at = statSync(f).size } catch { /* never written */ }
    if (this.viewers) this.follow()
  }

  private hear(e: Event, from: Session) {
    // These count whenever they come, also on its way out.
    if (e.type === 'hook') return this.hook(e.name, e.input)
    if (e.type === 'ask') return this.ask(e.question, e.answer)
    if (e.type === 'models') return setSetting(keyOf('models', this.backend), e.models)
    if (e.type === 'native') { this.native = e.id; return this.save({ native_id: e.id }) }
    if (e.type === 'commands') { setSetting(`commands:${this.cwd}`, e.commands); this.emit('state'); return }
    if (this.session !== from) return // closed on purpose
    switch (e.type) {
      case 'alive': this.touched = Date.now(); return
      case 'ready': this.context.max = e.max; this.save({}); if (this.state === 'starting') this.set('ready'); return
      case 'working': if (this.state !== 'waiting') this.set('running'); if (e.fresh && this.retry) { this.retry = ''; this.emit('state') } return
      case 'cost': this.live = e.cost; if (this.bills && !this.capped && capOf(this.bills) > 0 && liveCost(this.bills) >= capOf(this.bills)) for (const t of liveThreads()) if (t.bills === this.bills && t.busy()) t.capStop(); return
      case 'items': for (const o of e.ops) if (o[0] === 'put' && o[1].meta?.context) this.context.used = o[1].meta.context; this.ops(e.ops); return
      case 'progress': {
        const i = this.items.get(e.id)
        if (i && e.meta) this.ops([['put', { ...i, meta: { ...i.meta, ...e.meta } }]])
        else if (i?.tool) this.ops([['put', { ...i, tool: { ...i.tool, elapsed: e.elapsed } }]])
        return
      }
      case 'result': return this.finish(e)
      case 'status': if (e.mode && e.mode !== this.mode) { this.mode = e.mode; this.save({ mode: this.mode }); this.emit('state') } this.retry = e.compacting ? 'Summarising earlier messages' : ''; this.emit('state'); return
      case 'retry': this.retry = `Waiting to retry (${e.attempt} of ${e.of})`; this.emit('state'); return
      case 'jobs': this.background = e.jobs; hasJobs(this.id, this.jobs()); this.emit('state'); return
      case 'limit': { const key = keyOf('limits', this.backend), l = setting<any>(key, {}); l[e.name] = { ...e.info, at: Date.now() }; setSetting(key, l); changed('account'); return }
      case 'end': if (!leaving) this.release(e.failure)
    }
  }
  busy() { return this.state === 'running' || this.state === 'waiting' || this.state === 'starting' }
  private record(e: { cost: number; billed: boolean; model?: string; tokensIn?: number; cached?: number; tokensOut?: number; guessed?: boolean }) {
    insert('usage', { at: Date.now(), thread_id: this.id, run_id: one(`select id from runs where thread_id in (?, (select parent_id from threads where id=? and branch='side')) and status='running' order by id desc limit 1`, this.id, this.id)?.id, agent_id: this.agentId, backend: this.used, model: e.model || this.model, tokens_in: e.tokensIn ?? 0, cached: e.cached ?? 0, tokens_out: e.tokensOut ?? 0, cost: e.cost, kind: e.billed ? 'billed' : 'estimate', guessed: e.guessed ?? false })
    if (e.billed) changed('account')
  }
  private finish(e: Extract<Event, { type: 'result' }>) {
    const { text, cost, turns, tokensIn, tokensOut } = e, failed = !e.ok, bills = this.bills
    this.spent += cost; this.live = 0
    this.record(e)
    let error = scrub(e.error), reason = e.reason
    if (bills && atCap(bills)) {
      if (failed) { error = capText(bills); reason = 'limit' }
      for (const t of liveThreads()) if (t !== this && t.bills === bills && t.busy()) t.capStop()
    } else if (failed && isPaid(this.used) && (reason === 'limit' || reason === 'signin')) { refusedBy(this.used, reason); reason = 'limit' }
    const capped = this.capped; this.capped = false
    if (failed && capped) { reason = 'limit'; error = capText(bills!) ; this.ops([['put', { id: `${e.id}:cap`, kind: 'notice', tone: 'error', ts: Date.now(), text: error }]]) }
    const seen = this.items.list.slice(-3).some(i => i.text && error && i.text.includes(error.slice(0, 80)))
    if (failed && error && !this.interrupted && !seen) this.ops([['put', { id: e.id, kind: 'notice', tone: 'error', ts: Date.now(), text: error }]])
    this.ops([['put', { id: `${e.id}:r`, kind: 'result', ts: Date.now(), meta: { cost, billed: e.billed, used: billsTo(this.used, e.billed), ms: e.ms, turns, ...(this.driver.can.cost ? {} : { tokens: { in: tokensIn, out: tokensOut } }) } }]])
    run('update threads set cost=cost+?, active_at=?, unread=? where id=?', cost, Date.now(), this.viewers ? 0 : 1, this.id)
    if (leaving) return // cut off by the restart: the next start takes it up again
    const result: TurnResult = { ok: e.ok, text, error, cost, turns, tokensIn, tokensOut, background: this.background.length, interrupted: this.interrupted, reason }
    // It stands still until the person answers, also when nothing but its last words say so.
    const need = failed ? '' : this.need || (this.human ? questionIn(text) : '')
    this.need = ''
    if (need) { run('update threads set needs=?, needs_at=? where id=?', need, Date.now(), this.id); changed('attention') }
    // Nobody waits for help any more once the turn is over.
    for (const a of [...this.asks.values()]) if (a.kind === 'help') a.resolve({ yes: false, why: 'The turn ended.' })
    this.interrupted = false; this.retry = ''
    this.set('ready')
    if (!this.agentId && this.chain !== undefined) extensions.spent?.(cost)
    if (!this.agentId) emit('thread.finished', `${this.title()} finished a turn`, { thread: this.id, project: this.project, ok: result.ok, text: text.slice(0, 1500), ...(this.chain !== undefined ? { depth: this.chain } : {}) }, this.id)
    this.emit('turn', result)
    void this.session?.usage().then(c => { this.context = c; this.emit('state') }).catch(() => {})
    this.next()
  }

  private ask(q: Question, answer: (a: Answer) => void) {
    const { signal, ...rest } = q, { kind, tool } = q, id = q.id ?? randomUUID()
    const done = (a: Answer) => {
      if (!this.asks.delete(id)) return
      answer(a)
      this.set(this.asks.size ? 'waiting' : 'running'); this.announce(); changed('asks')
    }
    this.asks.set(id, { ...rest, id, at: Date.now(), thread: this.id, backend: this.backend, resolve: done })
    signal?.addEventListener('abort', () => done({ yes: false, why: 'Stopped.' }))
    this.set('waiting'); this.announce(); changed('asks')
    emit('thread.needs_you', kind === 'question' ? `${this.title()} has a question` : kind === 'plan' ? `${this.title()} has a plan to approve` : kind === 'help' ? `${this.title()} needs a hand` : `${this.title()} asks to use ${tool}`, { thread: this.id, project: this.project, ask: id, kind, tool, agent: this.agentId }, this.id)
  }
  /** Asks for Figment itself, not for the program. */
  private asking(q: Question) { return new Promise<Answer>(done => this.ask(q, done)) }
  /** Something only the person can do. It stands still until they did it, or said that they will not. */
  async help(input: { need: string; why: string; command?: string }, signal?: AbortSignal) { const a = await this.asking({ kind: 'help', tool: HELP, input, canAlways: false, signal }); return a.yes ? { done: true, words: String(a.input?.said ?? '') } : { done: false, words: a.why } }
  /** Asks the person for a yes to something Figment itself will carry out. */
  async consent(tool: string, input: any, title: string, description: string, signal?: AbortSignal) { const a = await this.asking({ kind: 'permission', tool, input, title, description, canAlways: false, signal }); return { yes: a.yes, words: a.yes ? '' : a.why } }
  answer(askId: string, a: { decision: 'allow' | 'always' | 'deny'; message?: string; answers?: Record<string, string>; mode?: Mode }) {
    const ask = this.asks.get(askId)
    if (!ask) throw new Problem('That request was already answered.', 409)
    if (a.decision === 'deny') return ask.resolve({ yes: false, why: a.message?.trim() || (ask.kind === 'plan' ? 'The user wants the plan changed. Ask what to change.' : ask.kind === 'help' ? 'They gave no reason.' : 'The user declined this. Do not retry it as it is.') })
    if (ask.kind === 'question') return ask.resolve({ yes: true, input: { ...ask.input, answers: a.answers ?? {} } })
    if (ask.kind === 'help') return ask.resolve({ yes: true, input: { said: a.message?.trim() ?? '' } })
    const mode = a.mode && MODES.includes(a.mode) ? a.mode : ask.kind === 'plan' ? 'acceptEdits' : undefined
    if (mode) { this.mode = mode; this.save({ mode }) }
    ask.resolve({ yes: true, input: ask.input, always: a.decision === 'always', mode })
  }

  title() { return one('select title from threads where id=?', this.id)?.title || this.driver.sessions().find(f => f.id === this.id)?.title || 'A session' }
  private save(patch: Record<string, any>) {
    const now = Date.now()
    if (!one('select id from threads where id=?', this.id)) insert('threads', { id: this.id, cwd: this.cwd, model: this.model, effort: this.effort, mode: this.mode, agent_id: this.agentId, task_id: this.taskId, project: this.home, backend: this.backend, pays: this.pays, native_id: this.native, mine: 1, created_at: now, active_at: now, ...patch })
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
    if (!busy || how === 'stop') await this.settlePay()
    if (!this.session && from.human) extensions.prepareReply?.(this)
    if (!this.session) await this.open(!!this.driver.fileOf(this.id))
    this.push(text, images, busy && how === 'steer', from)
  }
  private push(text: string, images: string[], steer: boolean, from: From) {
    if (from.human) { this.chain = undefined; this.made = this.sides = 0 } else if (from.chain !== undefined) this.chain = from.chain
    if (!steer) { this.human = !!from.human; this.need = '' }
    const uuid = randomUUID()
    const texts: string[] = [], pictures = images.map(d => { const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/s.exec(d); if (!m) throw new Problem('Only PNG, JPEG, GIF and WebP images can be attached.'); return { type: m[1], data: m[2] } })
    if (this.outlived.length) texts.push(`<system-reminder>The program around this session was restarted. Background commands of yours outlived it and are still running, whatever a notification says about them: ${this.outlived.map(o => `${o.jobs.map(j => `"${j}"`).join(', ')} (process ${o.pids.join(', ')})`).join('; ')}. You will not be told when they end; look at their output file or process. Do not start them a second time.</system-reminder>`)
    this.outlived = []
    if (from.lead) texts.push(from.lead)
    if (text) texts.push(text)
    this.session!.send({ id: uuid, texts, images: pictures, steer, human: !!from.human })
    if (from.human && !steer) extensions.replied?.(this)
    needless(this.id)
    this.ops([['put', { id: uuid, kind: 'user', ts: Date.now(), text, images, meta: steer ? { steer: true } : undefined }]])
    this.save({}); this.set('running')
  }
  /** Adds what came of a branch, without starting a turn. */
  async note(from: string, title: string, text: string) {
    if (!this.session) await this.settlePay()
    if (!this.session) await this.open(!!this.driver.fileOf(this.id))
    this.ops(this.session!.note({ id: randomUUID(), from, title, text }).map(i => ['put', i]))
    this.save({}); if (this.state === 'starting') this.set('ready')
  }
  private next() {
    const r = one('select * from queue where thread_id=? order by position limit 1', this.id)
    if (!r || !this.session || this.state !== 'ready') return
    const p = this.plan(); if (p.change || !p.use) return void this.nextElsewhere()
    run('delete from queue where id=?', r.id)
    this.push(r.text, JSON.parse(r.images), false, { human: !!r.human, chain: r.chain >= 0 ? r.chain : undefined }); this.emit('state')
  }
  /** The next message in the queue is paid in another way than the last one, or cannot go out: then it stays where it is. */
  private async nextElsewhere() {
    try { await this.settlePay(); await this.open(!!this.driver.fileOf(this.id)); if (this.state === 'starting') this.set('ready'); this.next() }
    catch (e: any) { this.ops([['put', { id: randomUUID(), kind: 'notice', tone: 'error', ts: Date.now(), text: e.message }]]) }
  }
  async stop() {
    if (!this.session) return
    this.interrupted = true
    const session = this.session
    const settled = new Promise<void>(r => { if (this.state === 'ready') r(); else { this.once('turn', () => r()); setTimeout(r, 8000) } })
    for (const a of [...this.asks.values()]) a.resolve({ yes: false, why: 'Stopped by the user.', interrupt: true })
    await session.interrupt().catch(() => {})
    await settled
  }
  /** Ends the program. Its record stays, so the thread can be continued later. */
  close(): Promise<void> {
    const session = this.session
    if (!session) return this.closing ?? Promise.resolve()
    const grace = this.state === 'ready' ? 4000 : 0
    const closing = (this.closing = session.ended.then(() => { if (this.closing === closing) this.closing = undefined; this.settle() }))
    this.interrupted = true
    this.release('')
    session.close(grace)
    return closing
  }
  async configure(p: { model?: string; effort?: string; mode?: Mode }) {
    if (p.mode && !MODES.includes(p.mode)) throw new Problem('Unknown permission mode.')
    const model = p.model ?? this.model
    checkChoice(this.backend, model, p.effort ?? '')
    // The other model may not know the effort that was chosen for the first.
    if (p.model !== undefined && p.effort === undefined && this.effort && !knows(this.backend, model, this.effort)) p = { ...p, effort: '' }
    if (p.model !== undefined && p.model !== this.model) { await this.session?.configure({ model: p.model }); this.model = p.model }
    if (p.mode && p.mode !== this.mode) { await this.session?.configure({ mode: p.mode }); this.mode = p.mode }
    if (p.effort !== undefined && p.effort !== this.effort) { await this.session?.configure({ effort: p.effort }); this.effort = p.effort }
    this.save({ model: this.model, effort: this.effort, mode: this.mode }); this.emit('state')
  }
  /** What it runs in the background as a program of its own, not as a part of the session. */
  jobs() { return this.background.filter(b => b.own).map(b => b.label) }
  idle(ms: number) { return this.session && this.state === 'ready' && !this.background.length && Date.now() - this.touched > ms }
  lastTouched() { return this.touched }
}
/** On the way out: ends every session, and leaves the jobs they run in the background alone. */
export async function leave() {
  leaving = true
  // An interrupt ends the command a session waits for, which would otherwise go on with nobody waiting.
  const busy = liveThreads().filter(t => t.jobs().length && t.state !== 'ready').map(t => t.session!.interrupt().catch(() => {}))
  await Promise.race([Promise.all(busy), new Promise(r => setTimeout(r, 1500))])
  await endAll()
}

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
/** What is really spent this month, with the turns that run, and not what budgets hold. */
const liveCost = (b: Backend) => capOf(b) - left(b, '*') + liveThreads().filter(t => t.bills === b && t.busy()).reduce((n, t) => n + t.live, 0)
running.held = (b, except) => except === '*' ? 0 : liveThreads().filter(t => t.bills === b && t.id !== except && t.busy()).reduce((n, t) => n + t.held(), 0)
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
    if (!driverFor(id).fileOf(id) && !one('select id from threads where id=?', id)) throw new Problem('That session does not exist.', 404)
    threads.set(id, (t = new Thread(id)))
  }
  return t
}
export async function startThread(o: StartOptions): Promise<Thread> {
  const pays = chosen(o.backend), backend = programOf(pays)
  if (backend !== 'claude') checkChoice(backend, o.model ?? '', o.effort ?? '')
  const t = new Thread(o.id ?? randomUUID())
  Object.assign(t, { cwd: o.cwd, model: o.model ?? '', effort: o.effort ?? '', mode: o.mode ?? 'default', agentId: o.agentId, taskId: o.taskId, append: o.append, budget: o.budget, allow: o.allow ?? [], home: o.project ?? '', backend, pays, used: pays })
  threads.set(t.id, t)
  insert('threads', { id: t.id, title: o.title || o.prompt.trim().split('\n')[0].slice(0, 90), cwd: o.cwd, model: t.model, effort: t.effort, mode: t.mode, agent_id: o.agentId, task_id: o.taskId, project: t.home, backend, pays, mine: 1, created_at: Date.now(), active_at: Date.now() })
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
  if (!externalOf(id) && driverFor(id).fileOf(id)) await t.driver.rename(id, title, t.cwd).catch(() => {})
  changed('threads')
}
function row(t: Thread) {
  if (!one('select id from threads where id=?', t.id)) insert('threads', { id: t.id, cwd: t.cwd || config.defaultCwd, mode: 'default', created_at: Date.now(), active_at: Date.now() })
}
export function mark(id: string, p: { pinned?: boolean; archived?: boolean; unread?: boolean }) {
  const t = thread(id); if (!t.cwd) t.load(); row(t); update('threads', 'id', id, p); if (p.archived) needless(id); changed('threads')
}
/** For a session that may never have been opened here. */
export const projectOfThread = (id: string, cwd?: string) => one('select project from threads where id=?', id)?.project || projectOf(cwd ?? sessions().find(f => f.id === id)?.cwd ?? '')
export function listThreads(project?: string) {
  const rows = new Map(all('select * from threads').map(r => [r.id, r]))
  const mineOnly = (cwd: string) => !config.onlyRoots || [...config.roots, config.worktrees, config.projects].some(r => under(cwd, r))
  const out = sessions().filter(f => rows.has(f.id) || mineOnly(f.cwd ?? '')).map(f => {
    const r = rows.get(f.id); rows.delete(f.id)
    const t = threads.get(f.id), ext = externalOf(f.id)
    return {
      id: f.id, project: r?.project || projectOf(f.cwd || r?.cwd || ''), title: r?.title || ext?.name || f.title || 'Untitled session', cwd: f.cwd || r?.cwd || '', branch: f.branch, model: t?.model || r?.model || f.model, size: f.size, last: f.last,
      active: Math.max(f.mtime, r?.active_at && r?.mine ? r.active_at : 0), pinned: !!r?.pinned, archived: !!r?.archived, unread: !!r?.unread, mine: !!r?.mine, agentId: r?.agent_id ?? null, taskId: r?.task_id ?? null, parentId: r?.parent_id ?? null, split: r?.branch ?? '', born: r?.created_at ?? 0, merged: !!r?.merged_at, cost: r?.cost ?? 0, backend: (r?.backend ?? 'claude') as Program,
      state: t?.session ? t.state : 'rest', asks: t?.asks.size ?? 0, external: ext && !t?.session ? { status: ext.status, app: appName(ext.app) } : null,
    }
  })
  for (const r of rows.values()) {
    const t = threads.get(r.id)
    if (t?.session) out.push({ id: r.id, project: r.project || projectOf(r.cwd), title: r.title, cwd: r.cwd, branch: '', model: r.model, size: 0, last: '', active: r.active_at, pinned: !!r.pinned, archived: !!r.archived, unread: false, mine: true, agentId: r.agent_id, taskId: r.task_id, parentId: r.parent_id, split: r.branch, born: r.created_at, merged: !!r.merged_at, cost: r.cost, backend: r.backend, state: t.state, asks: t.asks.size, external: null })
  }
  return out.filter(t => !project || t.project === project).sort((a, b) => b.active - a.active)
}
export const models = (backend: Program = 'claude') => setting<any[]>(keyOf('models', backend), [])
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
    for (const [id, t] of threads) if (!t.session && !t.viewers && Date.now() - t.lastTouched() > 600_000) { t.unfollow(); threads.delete(id) }
  }, 30_000).unref()
}
bus.setMaxListeners(200)
