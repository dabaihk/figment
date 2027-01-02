import { isCodex, type Backend } from './backends.tsx'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import * as L from 'lucide-react'
import { say } from './voice.ts'
import { go, toasts, useApi, useStore, usd } from './store.ts'

export type Icon = L.LucideIcon
export const AGENT_ICONS: Record<string, Icon> = { compass: L.Compass, hammer: L.Hammer, shield: L.ShieldCheck, microscope: L.Microscope, radar: L.Radar, wrench: L.Wrench, book: L.BookOpen, pen: L.PenLine, chart: L.ChartLine, bug: L.Bug, rocket: L.Rocket, flask: L.FlaskConical, server: L.Server, database: L.Database, search: L.Search, megaphone: L.Megaphone, scale: L.Scale, coins: L.Coins, bot: L.Bot, broom: L.Paintbrush }
export const agentIcon = (k?: string) => AGENT_ICONS[k ?? 'bot'] ?? L.Bot
export type Agent = { id: string; name: string; role: string; duty: string; goal: string; instructions: string; icon: string; color: number; face: string; cwd: string; /** Empty is Claude. */ backend: string; model: string; effort: string; mode: string; reports_to: string | null; review: string; surface: string; max_parallel: number; run_budget: number; day_budget: number; timeout_min: number; context: string; worktree: boolean; allow: string[]; enabled: boolean; thread_id?: string }

export type Face = { id: string; name: string; trait: string; shipped: boolean; portrait?: string; sheet?: string; moods: Record<string, string>; changed: string[] }
export const useFaces = () => useApi<Face[]>('/api/avatars', ['avatars']).data
export const useMoods = () => useApi<Record<string, { mood: string; why: string }>>('/api/moods', ['agents', 'tasks', 'runs', 'asks', 'threads'])
/** An agent's face in its present mood. Small ones, and agents without a face, show the icon. */
export function Avatar({ agent, size = 32, state, mood }: { agent?: Pick<Agent, 'icon' | 'color' | 'name'> & { id?: string; face?: string; enabled?: boolean }; size?: number; state?: 'running' | 'waiting'; mood?: string }) {
  const face = useFaces()?.find(f => f.id === agent?.face), now = useMoods().data?.[agent?.id ?? ''], m = mood ?? now?.mood ?? 'calm', I = agent ? agentIcon(agent.icon) : L.User
  if (agent && face && size >= 26) return <span className={`avatar face ${state ?? ''}`} style={{ '--s': `${size}px`, '--c': `var(--c${agent.color % 8})` } as CSSProperties} title={now && !mood ? `${agent.name}: ${now.why}` : agent.name} data-mood={m}><img src={face.moods[m] ?? face.moods.calm} alt="" draggable={false} /></span>
  return <span className={`avatar ${state ?? ''} ${agent && agent.enabled === false ? 'off' : ''}`} style={{ '--s': `${size}px`, '--c': agent ? `var(--c${agent.color % 8})` : 'var(--muted)' } as CSSProperties} title={agent?.name ?? 'You'}><I size={size * 0.52} strokeWidth={2} /></span>
}
/** The captain's own face, or an icon until there is one. */
export function You({ size = 32 }: { size?: number }) {
  const c = useAppState()?.captain
  return c?.picture ? <span className="avatar face" style={{ '--s': `${size}px`, '--c': 'var(--muted)' } as CSSProperties} title={say.captain(c.name)}><img src={c.picture} alt="" draggable={false} /></span> : <Avatar size={size} />
}
export function Button({ icon: I, kind = 'plain', small, busy, children, ...p }: { icon?: Icon; kind?: 'main' | 'plain' | 'quiet' | 'bad'; small?: boolean; busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} disabled={p.disabled || busy} className={`btn ${kind} ${small ? 'small' : ''} ${children ? '' : 'only'} ${p.className ?? ''}`} aria-label={p['aria-label'] ?? (children ? undefined : p.title)}>{busy ? <L.LoaderCircle className="spin" size={small ? 14 : 16} /> : I && <I size={small ? 14 : 16} />}{children}</button>
}
export function Link({ to, children, className, title, style }: { to: string; children: ReactNode; className?: string; title?: string; style?: CSSProperties }) {
  return <a href={to} className={className} title={title} style={style} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to) }}>{children}</a>
}
export function Head({ title, back, children, sub }: { title: ReactNode; back?: [string, string]; children?: ReactNode; sub?: ReactNode }) {
  return <header className="head"><div className="head-t">{back && <Link to={back[0]} className="back"><L.ChevronLeft size={15} />{back[1]}</Link>}<h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="head-a">{children}</div></header>
}
export const Empty = ({ icon: I, title, children, action }: { icon: Icon; title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><I size={30} strokeWidth={1.5} /><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>
export const Loading = () => <div className="loading" role="status" aria-label="Loading"><span className="swirl">{[...Array(12).keys()].map(i => <i key={i} style={{ '--i': i } as CSSProperties} />)}</span></div>
export function Field({ label, hint, children, wide }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode; wide?: boolean }) { const id = useId(); return <div className={`field ${wide ? 'wide' : ''}`}><label htmlFor={id}>{label}</label>{children(id)}{hint && <small>{hint}</small>}</div> }
export function Select({ value, onChange, options, id, icon: I, title }: { value: string; onChange: (v: string) => void; options: [string, string][]; id?: string; icon?: Icon; title?: string }) {
  return <span className={`select ${I ? 'has' : ''}`} title={title}>{I && <I size={14} />}<select id={id} aria-label={title} value={value} onChange={e => onChange(e.target.value)}>{!options.some(o => o[0] === value) && <option value={value}>{value}</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><L.ChevronDown size={13} /></span>
}
export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) { return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)}><i /></button> }
export function Tabs<K extends string>({ tabs, value, onChange }: { tabs: [K, string, Icon, (number | string)?][]; value: K; onChange: (k: K) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, l, I, n]) => <button key={k} role="tab" aria-selected={k === value} onClick={() => onChange(k)} title={l}><I size={15} /><span>{l}</span>{n ? <em>{n}</em> : null}</button>)}</div>
}
export function Menu({ button, items, align = 'right' }: { button: (open: () => void, isOpen: boolean) => ReactNode; items: ({ label: string; icon?: Icon; hint?: string; run: () => void; bad?: boolean; on?: boolean } | null)[]; align?: 'left' | 'right' }) {
  const [at, setAt] = useState<DOMRect>(), ref = useRef<HTMLSpanElement>(null), box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!at) return
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) setAt(undefined) }, key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setAt(undefined); ref.current?.querySelector('button')?.focus() }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const b = [...box.current!.querySelectorAll('button')], i = b.indexOf(document.activeElement as any); b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length]?.focus() }
    }
    setTimeout(() => document.addEventListener('pointerdown', out)); document.addEventListener('keydown', key); box.current?.querySelector('button')?.focus()
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key) }
  }, [at])
  const up = at && at.bottom + items.length * 38 > innerHeight - 20
  return <span ref={ref} className="menu-at">{button(() => setAt(at ? undefined : ref.current!.getBoundingClientRect()), !!at)}{at && createPortal(
    <div ref={box} className="menu" role="menu" style={{ [up ? 'bottom' : 'top']: up ? innerHeight - at.top + 6 : at.bottom + 6, ...(align === 'right' ? { right: Math.max(8, innerWidth - at.right) } : { left: Math.max(8, Math.min(at.left, innerWidth - 250)) }) }}>
      {items.map((i, n) => i ? <button key={n} role="menuitem" className={i.bad ? 'bad' : ''} onClick={() => { setAt(undefined); i.run() }}>{i.icon && <i.icon size={15} />}<span>{i.label}{i.hint && <small>{i.hint}</small>}</span>{i.on && <L.Check size={15} />}</button> : <hr key={n} />)}
    </div>, document.body)}</span>
}
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { ref.current?.showModal() }, [])
  return createPortal(<dialog ref={ref} className={wide ? 'wide' : ''} onCancel={e => { e.preventDefault(); onClose() }} onPointerDown={e => { if (e.target === ref.current) onClose() }}><div className="dialog"><header><h2>{title}</h2><Button icon={L.X} kind="quiet" title="Close" onClick={onClose} /></header>{children}</div></dialog>, document.body)
}
let askSet: ((v: any) => void) | undefined
/** Asks before something that cannot be undone. */
export const confirm = (title: string, text: string, action: string) => new Promise<boolean>(r => askSet?.({ title, text, action, r }))
export function Overlays() {
  const t = useStore(toasts), [q, set] = useState<any>(); askSet = set
  const end = (v: boolean) => { q.r(v); set(undefined) }
  return <>{q && <Dialog title={q.title} onClose={() => end(false)}><p>{q.text}</p><footer><Button onClick={() => end(false)}>Cancel</Button><Button kind="bad" onClick={() => end(true)} autoFocus>{q.action}</Button></footer></Dialog>}
    <div className="toasts" aria-live="polite">{t.map(x => <div key={x.id} className={x.bad ? 'bad' : ''}>{x.bad ? <L.CircleAlert size={16} /> : <L.Check size={16} />}{x.text}</div>)}</div></>
}

// ---------------------------------------------------------------- shared facts
export type Project = { id: string; name: string; folder: string; home: boolean; agents: number; decide: number }
export const useProjects = () => useApi<Project[]>('/api/projects', ['projects', 'agents', 'attention'])
export type Captain = { met: boolean; name: string; picture: string | null }
export type AppState = { build: string; who: { name: string; via: string }; captain: Captain; account: { signedIn: boolean; method: string; email: string | null; plan: string | null; ends: string | null; perToken: boolean; keyIgnored: boolean }; limits: Record<string, any>; backends: Backend[]; /** Null where Codex is not installed. */ codex: { account: 'in' | 'out' | 'key' | 'unknown'; models: any[]; limits: Record<string, any>; /** No sandbox and no questions, in every mode but plan. */ full: boolean } | null; paused: boolean; project: Project; projects: string; mission: string; dayLimit: number; /** Programs whose plan has run out, and how many tasks wait for each. */ plans: { backend: string; name: string; kind: string; why: string; /** What goes on in its place. */ next: string; until: number; credits: boolean; tasks: number }[]; credits: boolean; prices: { source: string; date: string }; automatic: number; timezone: string; models: any[]; modes: string[]; efforts: string[]; roots: string[]; cwd: string; asks: any[]; live: { run: number; task: number; agent: string; thread: string; since: number }[]; spend: { teamToday: number; team7: number; estimatedToday: number; estimated7: number; billedMonth: number; crewBilledToday: number; crewBilled7: number; runsToday: number }; slots: { used: number; max: number; crew: number; auto: number; working: number; low: boolean; chosen: { max: number; crew: number } }; port: number; title: string; host: { name: string; user: string; load: number; memory: number }; folders: string[] }
export const useAppState = () => useApi<AppState>('/api/state', ['threads', 'asks', 'runs', 'tasks', 'account', 'settings', 'agents', 'projects']).data
/** The crew. */
export const useAgents = () => useApi<Agent[]>('/api/agents', ['agents']).data
/** The crew and what is built in, such as the log keeper: for looking up who did something. */
export const useEveryone = () => useApi<Agent[]>('/api/agents?all=1', ['agents']).data
export type Task = { id: number; title: string; brief: string; acceptance: string; kind: string; status: string; priority: number; agent_id: string | null; cwd: string | null; parent_id: number | null; depends: number[]; labels: string[]; created_by: string; trigger_id: string | null; loop_max: number; loop_delay: number; loop_until: string; session: string; sessions: number; iteration: number; reviews: number; not_before: number; /** Why it does not start yet, where it is up next. */ held: string; unread: number; subject_id: number | null; worktree: string | null; position: number; created_at: number; updated_at: number; runs: number; last_run: number | null; thread_id: string | null; summary: string | null; cost: number; billed: number; comments: number; reports: number }
export type Run = { id: number; task_id: number; agent_id: string; thread_id: string | null; reason: string; status: string; started_at: number; ended_at: number | null; cost: number; /** What paid for it. */ backend: string; billed?: number; /** At least a part of it is an estimate. */ estimate?: number; /** No price is known for its model. */ guessed?: number; turns: number; tokens_in: number; tokens_out: number; outcome: string | null; summary: string; error: string; verdict: string | null; score: number | null; rating: number | null; note: string; reviewed_by: string | null; title?: string; kind?: string }
export const STATUS: Record<string, { label: string; icon: Icon; tone: string }> = {
  inbox: { label: 'Inbox', icon: L.Inbox, tone: 'muted' }, ready: { label: 'Up next', icon: L.CircleDashed, tone: 'muted' }, running: { label: 'Running', icon: L.CirclePlay, tone: 'run' }, blocked: { label: 'Blocked', icon: L.OctagonAlert, tone: 'bad' },
  review: { label: 'For review', icon: L.Eye, tone: 'warn' }, done: { label: 'Done', icon: L.CircleCheck, tone: 'good' }, canceled: { label: 'Canceled', icon: L.CircleSlash, tone: 'muted' },
  succeeded: { label: 'Succeeded', icon: L.CircleCheck, tone: 'good' }, failed: { label: 'Failed', icon: L.CircleX, tone: 'bad' }, stopped: { label: 'Stopped', icon: L.CircleStop, tone: 'muted' },
}
export const StatusChip = ({ s }: { s: string }) => { const x = STATUS[s] ?? STATUS.inbox; return <span className={`chip ${x.tone}`}><x.icon size={13} />{x.label}</span> }
export const PRIORITY = say.priority
export const MODES: Record<string, { label: string; hint: string; icon: Icon }> = {
  default: { label: 'Ask first', hint: 'Asks before edits and commands', icon: L.Hand }, acceptEdits: { label: 'Accept edits', hint: 'Edits files freely, asks before commands', icon: L.PenLine },
  plan: { label: 'Plan', hint: 'Reads only, then proposes a plan', icon: L.Map }, auto: { label: 'Auto', hint: 'Claude checks each action and asks when unsure', icon: L.Zap }, dontAsk: { label: 'Never ask', hint: 'Refuses whatever is not already allowed', icon: L.Ban },
}
export const EFFORT: [string, string][] = [['', 'Default effort'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']]
/** What the chosen model takes. Codex says it for each of its models. */
export const effortOptions = (s?: AppState, backend?: string, model?: string): [string, string][] => {
  if (!isCodex(backend)) return EFFORT
  const m = s?.codex?.models.find(m => model ? m.value === model : m.isDefault)
  return [EFFORT[0], ...(m?.supportedEffortLevels ?? []).map((e: string) => EFFORT.find(k => k[0] === e) ?? [e, e[0].toUpperCase() + e.slice(1)])]
}
const KNOWN: [string, string][] = [['claude-opus-5-6', 'Opus 5.6'], ['claude-fable-5-2', 'Fable 5.2'], ['claude-sonnet-5-6', 'Sonnet 5.6'], ['claude-haiku-5-5', 'Haiku 5.5']]
export const modelOptions = (s?: AppState, backend?: string): [string, string][] => isCodex(backend) ? [['', 'Default model'], ...(s?.codex?.models ?? []).map(m => [m.value, m.displayName] as [string, string])] : [['', 'Default model'], ...KNOWN, ...(s?.models ?? []).filter(m => m.value !== 'default' && !KNOWN.some(k => k[0] === m.value || k[0] === m.resolvedModel)).map(m => [m.value, m.displayName] as [string, string])]
export function Stars({ value, onRate }: { value: number | null; onRate: (n: number) => void }) { return <span className="stars" role="group" aria-label="Your rating">{[1, 2, 3, 4, 5].map(n => <button type="button" key={n} aria-label={`${n} of 5`} className={value && n <= value ? 'on' : ''} onClick={() => onRate(n)}><L.Star size={16} /></button>)}</span> }
export function Tiles({ metrics }: { metrics: { name: string; value: number; unit?: string }[] }) { return metrics.length ? <div className="tiles">{metrics.map((m, i) => <div key={i}><b>{m.value.toLocaleString(undefined, { maximumFractionDigits: 3 })}{m.unit && <small>{m.unit}</small>}</b><span>{m.name}</span></div>)}</div> : null }
export const Money = ({ v }: { v: number }) => <span className="num">{usd(v)}</span>
