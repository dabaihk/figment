// What Figment needs from the program that does the thinking, in terms that belong to none. A driver starts that program for
// a session, passes on what is said, and turns what comes back into the events below. It also reads the program's own record
// of past sessions. Queue, cards, limits, cost and state are the business of server/threads.ts, and no driver knows them.
import type { Tool } from '../tool.ts'

// ---------------------------------------------------------------- what a conversation is made of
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
export type Op = ['put', Item] | ['del', string] | ['delta', string, string, Item['kind']]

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

// ---------------------------------------------------------------- a session that runs
export type Mode = 'default' | 'acceptEdits' | 'plan' | 'auto' | 'dontAsk'
/** What a session signs in with, as `prepare` found it. It holds the key, so it is never written down or shown. */
export type Access = { env: Record<string, string>; key?: string; /** Paid by token. Otherwise the login pays. */ billed: boolean; /** The captain chose a key for it. */ paid: boolean }
export type Setup = {
  access: Access
  id: string; /** The program's own id for it, where that is another one. */ native: string; /** Go on with the session of this id, instead of starting it. */ resume: boolean
  cwd: string; /** Whether settings the folder brings may be loaded: they can run things. */ trusted: boolean
  model: string; effort: string; mode: Mode; /** Dollars it may spend. */ budget?: number
  /** Added to the program's own instructions. */
  append?: string
  tools: Tool[]; plugins: { path: string; skills: string[] }[]; /** What it may do without asking. */ allow: string[]
}
export type Image = { type: string; /** Base64. */ data: string }
export type Message = { id: string; texts: string[]; images: Image[]; /** Reaches it between two steps of the running turn. */ steer: boolean; /** The person typed it. */ human: boolean }
/** What came of a side chat, for the conversation it split off from. */
export type Note = { id: string; from: string; title: string; text: string }
/** A job in the background. `own`: a program of its own, which can outlive the session. */
export type Job = { id: string; label: string; kind: string; own: boolean }

/** Why a turn failed, where it makes a difference to what can be done about it. */
export type Reason = 'limit' | 'signin' | 'context' | 'overloaded' | 'sandbox'

export type Event =
  /** Something was heard, whatever it was. Comes before the event it led to. */
  | { type: 'alive' }
  /** `max` is the size of the context. */
  | { type: 'ready'; max: number }
  /** The program calls the session by an id of its own, which `open` and `fork` want to hear from now on. */
  | { type: 'native'; id: string }
  /** `fresh`: a new answer begins, so nothing is being tried again any more. */
  | { type: 'working'; fresh: boolean }
  | { type: 'items'; ops: Op[] }
  /** News of a tool call that is under way. */
  | { type: 'progress'; id: string; elapsed?: number; meta?: Record<string, any> }
  /** A turn ended. `cost` is what it added, in dollars. */
  | { type: 'result'; id: string; ok: boolean; text: string; error: string; cost: number; ms: number; turns: number; tokensIn: number; /** Of those, read from the cache. */ cached: number; tokensOut: number; /** A key pays for it. Otherwise `cost` is what it would have been worth. */ billed: boolean; /** No price is known for the model. */ guessed?: boolean; model: string; reason?: Reason }
  /** What the running turn has cost so far, where the program says so before its end. */
  | { type: 'cost'; cost: number }
  | { type: 'status'; mode?: Mode; compacting: boolean }
  | { type: 'retry'; attempt: number; of: number }
  | { type: 'jobs'; jobs: Job[] }
  /** How much of a plan is used up. */
  | { type: 'limit'; name: string; info: Record<string, any> }
  | { type: 'models'; models: any[] }
  | { type: 'commands'; commands: any[] }
  /** A moment that standing orders can listen for. */
  | { type: 'hook'; name: string; input: any }
  /** It stands still until `answer` is called. */
  | { type: 'ask'; question: Question; answer: (a: Answer) => void }
  /** The program is gone, and not because of `close`. `failure` is empty when it left by itself. */
  | { type: 'end'; failure: string }

export type Question = {
  id?: string; kind: 'permission' | 'question' | 'plan' | 'help'; tool: string; input: any; title?: string; description?: string; reason?: string
  /** Whether "always" can be answered. */
  canAlways: boolean; /** Aborted when nobody waits for the answer any more. */ signal?: AbortSignal
}
export type Answer =
  | { yes: true; input: any; /** Also for the rest of the session. */ always?: boolean; /** Goes on in this mode. */ mode?: Mode }
  | { yes: false; why: string; /** Ends the turn as well. */ interrupt?: boolean }

/** One running program. No event comes before `open` has returned it. */
export interface Session {
  send(m: Message): void
  /** Adds something to the conversation without starting a turn. Returns it as the history shows it. */
  note(n: Note): Item[]
  interrupt(): Promise<unknown>
  /** An empty model or effort stands for the program's own choice. */
  configure(p: { model?: string; effort?: string; mode?: Mode }): Promise<void>
  /** How full the context is. */
  usage(): Promise<{ used: number; max: number }>
  /** Puts files back to how they were at a message. */
  rewind(message: string, dry: boolean): Promise<unknown>
  stopJob(id: string): Promise<unknown>
  /** It is over: nothing of the conversation is reported from here on. It may leave by itself, and is ended after `grace` milliseconds. */
  close(grace: number): void
  /** Settled once the program is gone. */
  ended: Promise<void>
  /** The end of what it wrote to its error output. */
  lastWords(): string
}

// ---------------------------------------------------------------- the program
export type SessionFile = { id: string; file: string; size: number; mtime: number; title: string; first: string; last: string; cwd: string; branch: string; model: string }
/** A session that a program outside of Figment has open. */
export type External = { pid: number; id: string; status: string; name: string; app: string; since: number }

export interface Driver {
  name: string
  /** What it supports. Where one is false, the method that belongs to it must not be called, or its events never come. */
  can: { /** Rules for what may go without asking. */ allow: boolean; steer: boolean; note: boolean; fork: boolean; rewind: boolean; stopJob: boolean; usage: boolean; plugins: boolean; hooks: boolean; commands: boolean; external: boolean; cost: boolean }
  /** Files in a folder that can make the program run things, so the person has to agree to them. */
  brings: string[]
  /** It also takes them from the folders above, up to the top of the repository. */
  climbs: boolean
  /** Finds out what has to be known before a session can start. Comes right before `open`, and fails when none may start. */
  prepare(paid: boolean): Promise<Access>
  open(s: Setup, on: (e: Event) => void): Session
  /** Copies a session, up to a message if one is given, and returns the id of the copy. `busy`: what was said last may not be written down yet. */
  fork(id: string, o: { cwd: string; upTo?: string; title: string; busy: () => boolean; native: string; trusted: boolean; mode: Mode }): Promise<{ id: string; native: string }>
  /** The message an item belongs to, as `fork` takes it. */
  messageOf(item: string): string | undefined
  /** The tools a session was started with, where it keeps them for life. */
  toolsOf?(id: string): string[]
  rename(id: string, title: string, cwd: string): Promise<void>
  /** One answer from a small, quick model, without tools and without leaving a session behind. */
  once(o: { system: string; prompt: string; title: string; access: Access; budget?: number; stop: AbortController }): Promise<{ text?: string; cost: number; model: string }>

  // The record it keeps, one file per session. These can be large, so they are read in pieces.
  sessions(): SessionFile[]
  fileOf(id: string): string | undefined
  /** Reads back from `end` until there are enough items. `start` is where the next, earlier piece ends. */
  back(file: string, end?: number, want?: number): { items: Item[]; start: number; end: number }
  /** What was added since `from`. */
  forward(file: string, from: number): { items: Item[]; end: number }
  /** What a subagent did, for the tool call that started it. */
  subagent(id: string, toolUse: string): Item[]
  externals(): Map<string, External>
  /** What to call the program that has a session open. */
  appName(app: string): string
}
