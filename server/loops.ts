// Work that goes round in a circle: agents that hand each other the same thing, a standing order that sets itself off, a workflow
// that starts itself, or a step that is sent back time and again. Each piece of automatic work knows what it came from (`cause`), so
// what led to a new one can be read back. If that has been there twice already, or once and the chain is too long, it stops, and
// somebody looks: the lead for what agents hand each other, the captain for what the captain has set up. This module finds a
// circle and writes it down; who starts the work breaks it, and `server/cards.ts` settles it.
import { all, insert, one, run, update } from './db.ts'
import { changed, emit } from './bus.ts'
import type { CrewEvent } from './bus.ts'

const LAPS = 2, LONGEST = 60, DAY = 86_400_000
/** What was held back, to be taken up again if somebody says so. */
export type Held = { task?: number; flow?: number; order?: string; event?: Partial<CrewEvent>; workflow?: string; input?: Record<string, any>; by?: string }
export type Loop = { id: number; project: string; who: string; circle: string; title: string; why: string; held: Held; lead_task: number | null; created_at: number }

// ---------------------------------------------------------------- where work came from
/** What an event followed from, as the `cause` of the work it starts. What a hook call says of itself does not count. */
export function causeOf(e: Partial<CrewEvent>): string {
  const p = e.payload ?? {}; if (e.type === 'webhook') return ''
  if (e.type === 'message.posted') { const m = one('select task_id, flow_id from messages where id=?', p.message); return m?.flow_id ? `flow:${m.flow_id}` : m?.task_id ? `task:${m.task_id}` : '' }
  if (p.task ?? p.after) return `task:${p.task ?? p.after}`
  return p.flow ? `flow:${p.flow}` : /^flow:\d+$/.test(e.source ?? '') ? e.source! : ''
}
/** Everybody and everything the work went through, oldest first. What does two things in a row is named once. */
export function trail(cause: string): string[] {
  const names: string[] = [], add = (kind: string, id: unknown) => { if (id && names[0] !== `${kind}:${id}`) names.unshift(`${kind}:${id}`) }
  for (let n = 0; cause && n < LONGEST; n++) {
    const id = Number(cause.slice(5))
    if (cause.startsWith('task:')) {
      const t = one('select t.agent_id, t.trigger_id, t.cause, s.flow_id from tasks t left join steps s on s.id=t.step_id where t.id=?', id)
      add('agent', t?.agent_id); add('order', t?.trigger_id); cause = t?.flow_id ? `flow:${t.flow_id}` : t?.cause ?? ''
    } else { const f = one('select workflow_id, trigger_id, cause from flows where id=?', id); add('workflow', f?.workflow_id); add('order', f?.trigger_id); cause = f?.cause ?? '' }
  }
  return names
}
/** The way that leads round to `who`, if what follows from `cause` has gone round too often. `tooLong`: the chain ends here in any case. */
export function circling(who: string, cause: string, tooLong = false): string[] | undefined {
  const way = trail(cause); if (way.at(-1) !== who) way.push(who)
  const before = way.filter(x => x === who).length - 1
  return before >= LAPS || (tooLong && (before > 0 || way.length === 1)) ? way : undefined
}
const TABLE: Record<string, string> = { agent: 'agents', order: 'triggers', workflow: 'workflows' }
const nameOf = (x: string) => { const [kind, id] = x.split(':'), n = one(`select name from ${TABLE[kind]} where id=?`, id)?.name ?? 'something that is gone'; return kind === 'agent' ? n : `“${n}”` }
export const route = (way: string[]) => way.map(nameOf).join(' → ')
/** The agents, orders and workflows on the way, whatever the order they came in. */
export const circleOf = (way: string[]) => [...new Set(way)].sort().join(' ')

// ---------------------------------------------------------------- what is held back
/** Writes a circle down. An older one at the same place is replaced. */
export function hold(l: { project: string; who: string; circle?: string; title: string; why: string; held: Held }): number {
  closeLoops(l.who)
  const id = insert('loops', { circle: l.who, ...l, title: l.title.slice(0, 200), created_at: Date.now() })
  emit('loop.stopped', l.title, { loop: id, project: l.project }, `loop:${id}`); changed('attention'); return id
}
/** Somebody stepped in at the place itself. */
export function closeLoops(who: string) { if (run(`update loops set status='gone', decided_at=? where who=? and status='open'`, Date.now(), who).changes) changed('attention') }
/** What a circle holds back must still stand still, or it is settled already. */
const stands = (h: Held) => h.task ? one('select status from tasks where id=?', h.task)?.status === 'inbox' : h.flow ? one('select status from flows where id=?', h.flow)?.status === 'failed'
  : h.order ? !!one('select enabled from triggers where id=?', h.order)?.enabled : !!one('select 1 from workflows where id=?', h.workflow)
export const openLoops = (project: string): Loop[] => all(`select * from loops where project=? and status='open' order by id`, project).map(l => ({ ...l, held: JSON.parse(l.held) }) as Loop).filter(l => stands(l.held))
export const loopById = (id: number) => { const l = one('select project from loops where id=?', id); return l && openLoops(l.project).find(x => x.id === id) }
export const isHeld = (who: string) => !!one(`select 1 from loops where who=? and status='open'`, who)
/** The lead has it in hand, or will. If it ends without a word on it, the captain is asked. */
export const leadHasIt = (l: Loop) => !!l.lead_task && !!one(`select 1 from tasks t join agents a on a.id=t.agent_id where t.id=? and a.archived=0 and (t.status='running' or (t.status='ready' and a.enabled=1))`, l.lead_task)
/** A lead lets the same circle go on once a day. After that it is for the captain. */
export const leadHadIt = (project: string, circle: string) => !!one(`select 1 from loops where project=? and circle=? and status='again' and decided_by<>'you' and decided_at>?`, project, circle, Date.now() - DAY)
export function decided(l: Loop, again: boolean, by: string, note: string) { update('loops', 'id', l.id, { status: again ? 'again' : 'stopped', decided_by: by, note, decided_at: Date.now() }); changed('attention') }
