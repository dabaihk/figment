// Workflows: a drawing of steps that says who does what, in which order, and what happens then. Starting one makes a flow, with
// a copy of the drawing, so that a change never reaches what is under way. All state is in the database; a restart loses nothing.
//   A step starts when every way that leads to it is settled, and at least one was taken. If none was, it is passed over.
//   A way that leads back to an earlier step starts a new round from there, `max_rounds` times at most.
import { tool } from './tool.ts'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { config } from './config.ts'
import { all, insert, one, run, update } from './db.ts'
import { bus, changed, emit } from './bus.ts'
import { isOpen, own } from './projects.ts'
import { Problem } from './threads.ts'
import { callerOf, guard, MAX_DEPTH, toolsForAll } from './team.ts'
import { cancelTask, lines, nodeType, outcomeOf, type Done, type Edge, type Graph, type Node } from './nodes.ts'
import { TEMPLATES } from './templates.ts'
import { circleOf, circling, closeLoops, hold, isHeld, route } from './loops.ts'

const MAX_NODES = 100, MAX_TEXT = 60_000
// ---------------------------------------------------------------- drawings
const read = (g: string) => JSON.parse(g) as Graph
const out = (w: any) => { const graph = read(w.graph); return { ...w, graph, crew_may_start: !!w.crew_may_start, problems: problems(graph, w.project), asks: lines(graph.nodes.find(n => n.type === 'start')?.data.asks) } }
export const workflowById = (id: string) => { const w = one('select * from workflows where id=?', id); if (!w) throw new Problem('That workflow does not exist.', 404); return out(w) }
export const workflows = (project: string) => all(`select w.*, (select count(*) from flows f where f.workflow_id=w.id) runs, (select count(*) from flows f where f.workflow_id=w.id and f.status='running') live from workflows w where w.project=? order by w.updated_at desc`, project).map(out)

/** What does not hold together is refused. What is only unfinished may be saved, and is listed by `problems`. */
function sound(g: any): Graph {
  if (!Array.isArray(g?.nodes) || !Array.isArray(g?.edges)) throw new Problem('That is not a workflow.')
  if (g.nodes.length > MAX_NODES || g.edges.length > MAX_NODES * 4) throw new Problem(`A workflow has at most ${MAX_NODES} steps. Put a part of it in a workflow of its own.`)
  const nodes: Node[] = g.nodes.map((n: any) => ({ id: String(n.id), type: String(n.type), name: String(n.name || nodeType(String(n.type))?.label || 'Step').trim().slice(0, 60), x: Math.round(Number(n.x) || 0), y: Math.round(Number(n.y) || 0), data: n.data && typeof n.data === 'object' && !Array.isArray(n.data) ? n.data : {} }))
  const ids = new Set(nodes.map(n => n.id)), names = new Set<string>(), seen = new Set<string>()
  if (ids.size !== nodes.length || [...ids].some(i => !/^[\w-]{1,40}$/.test(i))) throw new Problem('Two steps have the same number.')
  if (nodes.filter(n => n.type === 'start').length !== 1) throw new Problem('A workflow has exactly one start.')
  // Steps are named in {{steps.Name}}, so each name is used once.
  for (const n of nodes) { const base = n.name; for (let i = 2; names.has(n.name.toLowerCase()); i++) n.name = `${base} ${i}`; names.add(n.name.toLowerCase()) }
  const edges: Edge[] = g.edges.map((e: any) => ({ from: String(e.from), port: String(e.port), to: String(e.to) })).filter((e: any) => { const k = JSON.stringify(e); return !seen.has(k) && seen.add(k) }).map((e: any, i: number) => ({ id: `e${i}`, ...e }))
  const start = nodes.find(n => n.type === 'start')!.id
  for (const e of edges) { if (!ids.has(e.from) || !ids.has(e.to)) throw new Problem('A line leads to a step that is not there.'); if (e.to === start) throw new Problem('Nothing can lead back to the start. Lead to the step after it.') }
  return { nodes, edges }
}
function problems(g: Graph, project: string) {
  const list: { node: string; text: string }[] = [], reach = reachable(g, g.nodes.find(n => n.type === 'start')!.id, g.edges)
  for (const n of g.nodes) {
    const t = nodeType(n.type), add = (text: string) => list.push({ node: n.id, text: `${n.name}: ${text}.` })
    if (!t) { add('the plugin that brought this step is gone'); continue }
    if (!reach.has(n.id)) add('nothing leads here')
    const why = t.check?.(n.data, project), empty = t.fields.find(f => f.needed && !String(n.data[f.key] ?? f.initial ?? '').trim())
    if (why) add(why); else if (empty) add(`“${empty.label}” is empty`)
    const ports = new Set(t.ports(n.data).map(p => p[0])); if (g.edges.some(e => e.from === n.id && !ports.has(e.port))) add('a line starts at a way out that is gone')
  }
  return list
}
function reachable(g: Graph, from: string, edges: Edge[]) { const s = new Set([from]), todo = [from]; for (let n = todo.pop(); n; n = todo.pop()) for (const e of edges) if (e.from === n && !s.has(e.to)) { s.add(e.to); todo.push(e.to) } return s }
/** The ways that lead back to a step they came from. */
export function backEdges(g: Graph) {
  const back = new Set<string>(), state = new Map<string, 1 | 2>()
  const visit = (n: string) => { state.set(n, 1); for (const e of g.edges) if (e.from === n) { if (state.get(e.to) === 1) back.add(e.id); else if (!state.has(e.to)) visit(e.to) } state.set(n, 2) }
  visit(g.nodes.find(n => n.type === 'start')!.id); for (const n of g.nodes) if (!state.has(n.id)) visit(n.id)
  return back
}
export function saveWorkflow(id: string | undefined, b: any, project: string) {
  const old = id ? workflowById(id) : undefined, now = Date.now(), name = String(b.name ?? old?.name ?? '').trim().slice(0, 80)
  if (!name) throw new Problem('Give the workflow a name.')
  // Two pages with the same drawing open: the second to save must not undo the first unseen.
  if (old && b.updated_at && b.updated_at !== old.updated_at) throw new Problem('It was changed somewhere else since you opened it. Reload it first.', 409)
  const at = (k: string, d: number, max: number) => { const v = Number(b[k] ?? old?.[k] ?? d); if (!(v >= 0)) throw new Problem('Limits must be zero or more.'); return Math.min(v, max) }
  const row = { name, about: String(b.about ?? old?.about ?? '').slice(0, 500), graph: b.graph ? sound(b.graph) : old?.graph ?? sound(TEMPLATES[0].graph), crew_may_start: b.crew_may_start ?? old?.crew_may_start ?? false, max_rounds: at('max_rounds', 3, 20), budget: at('budget', 0, 10_000), updated_at: Math.max(now, (old?.updated_at ?? 0) + 1) }
  if (old) update('workflows', 'id', id, row); else insert('workflows', { id: (id = randomUUID().slice(0, 8)), project, ...row, created_at: now })
  changed('workflows'); return workflowById(id!)
}
export function deleteWorkflow(id: string) { workflowById(id); if (one(`select 1 from flows where workflow_id=? and status='running'`, id)) throw new Problem('It is running. Stop it first.', 409); run('delete from workflows where id=?', id); changed('workflows') }

// ---------------------------------------------------------------- flows
export const flowById = (id: number) => { const f = one('select * from flows where id=?', id); if (!f) throw new Problem('That run does not exist.', 404); return f }
const COST = 'select coalesce(sum(r.cost),0) c from runs r join tasks t on t.id=r.task_id join steps s on s.id=t.step_id where s.flow_id=?'
const BILLED = `select coalesce(sum(u.cost),0) c from usage u join runs r on r.id=u.run_id join tasks t on t.id=r.task_id join steps s on s.id=t.step_id where u.kind='billed' and s.flow_id=?`
const cost = (flow: number) => one<{ c: number }>(COST, flow)!.c
export const flows = (project: string, workflow?: string | null) => all(`select id, workflow_id, name, status, started_by, error, substr(result,1,300) result, unread, created_at, ended_at, (${COST.replace('?', 'f.id')}) cost, (${BILLED.replace('?', 'f.id')}) billed from flows f where project=? and (? is null or workflow_id=?) order by id desc limit 100`, project, workflow ?? null, workflow ?? null)
export function flowPage(id: number) {
  const f = flowById(id)
  if (f.unread) { update('flows', 'id', id, { unread: 0 }); changed('attention', 'flows') }
  return { ...f, graph: read(f.graph), edges: JSON.parse(f.edges), cost: cost(id), billed: one<{ c: number }>(BILLED, id)!.c, steps: all('select s.*, t.status task_status, (select thread_id from runs r where r.task_id=t.id order by r.id desc limit 1) thread_id from steps s left join tasks t on t.id=s.task_id where s.flow_id=? order by s.id', id) }
}
/** The run that a run inside another belongs to in the end. */
const outermost = (id: number): number => { const f = flowById(id); return f.started_by.startsWith('flow:') ? outermost(Number(f.started_by.slice(5))) : id }
/** `input.text` is what it should work on; the rest answers what the start asks for. `origin` is what led to it, if that was no person. */
export function startFlow(id: string, input: Record<string, any> = {}, by = 'you', depth = 0, origin: { cause?: string; trigger_id?: string } = {}): number {
  const w = workflowById(id)
  if (w.problems.length) throw new Problem(`It cannot start yet. ${w.problems[0].text}`)
  const way = by === 'you' ? undefined : circling(`workflow:${id}`, origin.cause ?? '', depth > MAX_DEPTH)
  if (way) {
    // A run inside another cannot go on by itself, so the outer one is what is taken up again.
    const outer = by.startsWith('flow:') ? outermost(Number(by.slice(5))) : undefined
    hold({ project: w.project, who: outer ? `flow:${outer}` : `workflow:${id}`, circle: circleOf(way), title: `“${w.name}” goes round in a circle`, why: `It was about to start again as a result of itself, so it was stopped.\n\nThe way it went: ${route(way)}`, held: outer ? { flow: outer } : { workflow: id, input, by } })
    if (depth <= MAX_DEPTH) throw new Problem(`“${w.name}” goes round in a circle, so it was not started again. The captain was asked to look at it.`)
  }
  if (depth > MAX_DEPTH) throw new Problem('This chain of automatic work is too long. It may be feeding itself.')
  const given = Object.fromEntries(Object.entries(input).slice(0, 40).map(([k, v]) => [k, String(v ?? '').slice(0, MAX_TEXT)]))
  const flow = insert('flows', { workflow_id: id, project: w.project, name: w.name, graph: w.graph, input: given, started_by: by, ...origin, depth, max_rounds: w.max_rounds, budget: w.budget, created_at: Date.now() })
  emit('flow.started', `${w.name} started`, { flow, workflow: id, depth, project: w.project }, by)
  enter(flow, w.graph.nodes.find((n: Node) => n.type === 'start')!, [given.text, ...w.asks.map((k: string) => given[k] && `${k}: ${given[k]}`)].filter(Boolean).join('\n\n'))
  return flow
}
const current = (flow: number) => new Map(all('select * from steps where flow_id=? and stale=0 order by id', flow).map(s => [s.node as string, s]))
function filler(f: any, input: string) {
  const given = JSON.parse(f.input), g = read(f.graph), done = current(f.id)
  return (text: unknown) => String(text ?? '').replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, k: string) => {
    if (k === 'input') return input
    if (k === 'start') return done.get(g.nodes.find(n => n.type === 'start')!.id)?.output ?? ''
    if (k === 'date') return new Date().toLocaleDateString('sv-SE', { timeZone: config.timezone })
    if (k.startsWith('start.')) return given[Object.keys(given).find(x => x.toLowerCase() === k.slice(6).toLowerCase()) ?? ''] ?? ''
    if (k.startsWith('steps.')) return done.get(g.nodes.find(n => n.name.toLowerCase() === k.slice(6).toLowerCase())?.id ?? '')?.output ?? ''
    return ''
  })
}
/** Starts one step. */
function enter(id: number, node: Node, input: string) {
  const f = flowById(id); if (f.status !== 'running') return
  const g = read(f.graph), step = insert('steps', { flow_id: id, node: node.id, input: input.slice(0, MAX_TEXT), started_at: Date.now() })
  changed('flows')
  try {
    const type = nodeType(node.type); if (!type) throw new Problem('The plugin that brought this step is gone.')
    if (f.budget > 0 && cost(id) >= f.budget) throw new Problem(`The limit of $${f.budget} for one run is reached.`)
    const r = type.start({ flow: f, step, node, data: node.data, input: input.slice(0, MAX_TEXT), fill: filler(f, input), startFlow: (w, text) => { if (workflowById(w).project !== f.project) throw new Problem('That workflow belongs to another project.'); return startFlow(w, { text }, `flow:${id}`, f.depth + 1, { cause: `flow:${id}` }) } })
    if ('port' in r) return leave(step, r)
    update('steps', 'id', step, { task_id: r.task_id, child_id: r.child_id, due_at: r.due_at, status: r.person ? 'asking' : 'running' })
    if (r.person) changed('attention')
  } catch (e: any) { leave(step, { port: 'failed', output: String(e.message ?? e) }, !g.edges.some(x => x.from === node.id && x.port === 'failed')) }
}
/** A step is over: settle the ways out of it, and start what comes next. */
function leave(id: number, r: Done, fatal = false) {
  const s = one('select * from steps where id=?', id)
  if (!s || s.stale || !['running', 'asking'].includes(s.status)) return
  const f = flowById(s.flow_id), g = read(f.graph), node = g.nodes.find(n => n.id === s.node)!, back = backEdges(g), exits = g.edges.filter(e => e.from === s.node)
  const failed = r.port === 'failed', lost = fatal || (failed && !exits.some(e => e.port === 'failed'))
  update('steps', 'id', id, { status: failed ? 'failed' : 'done', port: r.port, output: r.output.slice(0, MAX_TEXT), ended_at: Date.now() })
  emit('flow.step', `${f.name}: ${node.name} ${failed ? 'failed' : 'is done'}`, { flow: f.id, workflow: f.workflow_id, step: node.name, choice: r.port, project: f.project, depth: f.depth }, `flow:${f.id}`)
  changed('flows', 'attention')
  if (f.status !== 'running') return
  if (lost) return finish(f.id, 'failed', `${node.name}: ${r.output.slice(0, 500)}`)
  const again = exits.find(e => back.has(e.id) && e.port === r.port)
  if (again) return round(f, g, back, again, r.output)
  // Whoever comes after a decision needs the work, not only the word about it.
  if (s.task_id && !failed && one(`select 1 from tasks where id=? and choices<>'[]'`, s.task_id)) update('steps', 'id', id, { output: `${r.output}\n\n## The work\n${s.input}`.slice(0, MAX_TEXT) })
  const ways = JSON.parse(f.edges); for (const e of exits) ways[e.id] = !back.has(e.id) && e.port === r.port ? 'taken' : 'skipped'
  update('flows', 'id', f.id, { edges: ways }); go(f.id)
}
/** Back to an earlier step: everything from there on is done anew. */
function round(f: any, g: Graph, back: Set<string>, e: Edge, output: string) {
  const target = g.nodes.find(n => n.id === e.to)!, forward = g.edges.filter(x => !back.has(x.id)), redo = reachable(g, e.to, forward)
  if (one<{ n: number }>(`select count(*) n from steps where flow_id=? and node=? and status<>'skipped'`, f.id, e.to)!.n > f.max_rounds) {
    const from = g.nodes.find(n => n.id === e.from)!.name, why = `${target.name} was sent back ${f.max_rounds} times, which is the limit. The last word was: ${output.slice(0, 400)}`
    if (!f.started_by.startsWith('flow:')) hold({ project: f.project, who: `flow:${f.id}`, title: `${f.name}: work bounces between ${target.name} and ${from}`, why: `${why}\n\nLet it go on to give it ${workflowRounds(f)} more.`, held: { flow: f.id } })
    return finish(f.id, 'failed', why)
  }
  const before = current(f.id), old = before.get(e.to), ways = JSON.parse(f.edges)
  for (const n of redo) { const s = before.get(n); if (s) { update('steps', 'id', s.id, { stale: 1 }); halt(s) } }
  for (const x of forward) if (redo.has(x.from)) delete ways[x.id]
  update('flows', 'id', f.id, { edges: ways })
  const first = one('select input from steps where flow_id=? and node=? order by id limit 1', f.id, e.to)?.input ?? ''
  enter(f.id, target, [first, old?.output && `## The last version\n${old.output}`, `## Sent back with this\n${output}`].filter(Boolean).join('\n\n'))
}
/** Starts every step whose ways in are settled. */
function go(id: number) {
  for (let moved = true; moved;) {
    moved = false
    const f = flowById(id); if (f.status !== 'running') return
    const g = read(f.graph), back = backEdges(g), ways = JSON.parse(f.edges), has = current(id)
    for (const n of g.nodes) {
      const ins = g.edges.filter(e => e.to === n.id && !back.has(e.id))
      if (has.has(n.id) || !ins.length || ins.some(e => !ways[e.id])) continue
      moved = true
      const taken = ins.filter(e => ways[e.id] === 'taken')
      if (taken.length) {
        const from = [...new Set(taken.map(e => e.from))].filter(x => has.get(x)?.output)
        enter(id, n, from.map(x => from.length > 1 ? `## ${g.nodes.find(y => y.id === x)!.name}\n${has.get(x)!.output}` : has.get(x)!.output).join('\n\n'))
      } else {
        insert('steps', { flow_id: id, node: n.id, status: 'skipped', started_at: Date.now(), ended_at: Date.now() })
        for (const e of g.edges) if (e.from === n.id) ways[e.id] = 'skipped'
        update('flows', 'id', id, { edges: ways })
      }
      break // a step that ended at once has moved others
    }
  }
  const f = flowById(id), has = [...current(id).values()]
  if (f.status !== 'running' || has.some(s => ['running', 'asking'].includes(s.status))) return
  // The result is what was produced where nothing follows.
  const g = read(f.graph), ways = JSON.parse(f.edges), last = has.filter(s => s.status !== 'skipped' && !g.edges.some(e => e.from === s.node && ways[e.id] === 'taken'))
  finish(id, 'done', '', last.map(s => last.length > 1 ? `## ${g.nodes.find(n => n.id === s.node)!.name}\n${s.output}` : s.output).filter(Boolean).join('\n\n'))
}
function halt(s: any) {
  if (!['running', 'asking'].includes(s.status)) return
  update('steps', 'id', s.id, { status: 'stopped', ended_at: Date.now() })
  if (s.task_id) cancelTask(s.task_id)
  if (s.child_id && one('select status from flows where id=?', s.child_id)?.status === 'running') finish(s.child_id, 'stopped', 'The workflow it belongs to went another way.')
}
function finish(id: number, status: 'done' | 'failed' | 'stopped', error = '', result = '') {
  const f = flowById(id); if (f.status !== 'running') return
  const inner = f.started_by.startsWith('flow:')
  update('flows', 'id', id, { status, error, result, ended_at: Date.now(), unread: !inner && !(status === 'failed' && isHeld(`flow:${id}`)) && (status === 'failed' || (status === 'done' && f.started_by === 'you')) })
  for (const s of current(id).values()) halt(s)
  emit(status === 'done' ? 'flow.finished' : status === 'failed' ? 'flow.failed' : 'flow.stopped', `${f.name} ${status === 'done' ? 'is done' : status === 'failed' ? 'failed' : 'was stopped'}`, { flow: id, workflow: f.workflow_id, status, error, summary: result.slice(0, 1500), project: f.project, depth: f.depth }, `flow:${id}`)
  changed('flows', 'workflows', 'attention'); if (inner) soon()
}
export function stopFlow(id: number) { if (flowById(id).status !== 'running') throw new Problem('It is not running.', 409); finish(id, 'stopped', 'You stopped it.') }
const workflowRounds = (f: any) => Math.max(1, one('select max_rounds n from workflows where id=?', f.workflow_id)?.n ?? 1)
/** Takes up a run that failed or was stopped where it stood. What is done stays done. */
export function resumeFlow(id: number) {
  const f = flowById(id); if (!['failed', 'stopped'].includes(f.status)) throw new Problem('Only a run that failed or was stopped can go on.', 409)
  // Also a step that is done but led nowhere, because the limit of rounds was reached: it looks again, with new rounds to give.
  const g = read(f.graph), ways = JSON.parse(f.edges), redo = [...current(id).values()].filter(s => s.status !== 'skipped' && (s.status === 'stopped' || !g.edges.some(e => e.from === s.node && ways[e.id])) && (s.status !== 'done' || g.edges.some(e => e.from === s.node)))
  closeLoops(`flow:${id}`)
  update('flows', 'id', id, { status: 'running', max_rounds: f.max_rounds + workflowRounds(f), error: '', unread: 0, ended_at: null })
  for (const s of redo) { update('steps', 'id', s.id, { stale: 1 }); enter(id, g.nodes.find(n => n.id === s.node)!, s.input) }
  changed('flows', 'workflows', 'attention'); go(id)
}
export function answerStep(id: number, yes: boolean, note = '') {
  const s = one('select * from steps where id=?', id)
  if (s?.status !== 'asking') throw new Problem('This is not waiting for you any more.', 409)
  leave(id, { port: yes ? 'yes' : 'no', output: [s.input, note.trim() && `The person says: ${note.trim()}`].filter(Boolean).join('\n\n') })
}

// ---------------------------------------------------------------- what steps wait for
/** Compares the steps under way with what they wait for. Runs after every change of a task, and now and then in case one was missed. */
function look() {
  for (const s of all(`select s.*, f.project from steps s join flows f on f.id=s.flow_id where s.status='running' and s.stale=0 and f.status='running'`)) {
    if (!isOpen(s.project)) continue
    let r: Done | undefined
    if (s.task_id) r = outcomeOf(s.task_id)
    else if (s.child_id) { const c = one('select * from flows where id=?', s.child_id); r = !c || ['failed', 'stopped'].includes(c.status) ? { port: 'failed', output: c?.error || 'It was stopped.' } : c.status === 'done' ? { port: 'done', output: c.result } : undefined }
    else if (s.due_at) r = Date.now() >= s.due_at && !own(s.project, 'paused', false) ? { port: 'out', output: s.input } : undefined
    // The service stopped between writing the step down and starting it.
    else r = { port: 'failed', output: 'Figment restarted before this step began.' }
    if (r) leave(s.id, r)
  }
}
let due = false
const soon = () => { if (due) return; due = true; setImmediate(() => { due = false; look() }) }
export function startWorkflows() {
  bus.on('event', e => { if (e.type.startsWith('task.') && e.payload.step) soon() })
  look(); for (const f of all(`select id from flows where status='running'`)) go(f.id)
  setInterval(look, 10_000).unref()
}

toolsForAll.push(t => [
  tool('list_workflows', 'Lists the workflows you may start: work in several steps that the person has drawn.', {}, guard(() => workflows(t.project).filter(w => w.crew_may_start && !w.problems.length).map(w => ({ id: w.id, name: w.name, about: w.about, asks_for: w.asks })))),
  tool('run_workflow', 'Starts a workflow. It goes on by itself; you do not wait for it. Its steps are done by the agents it names.', { workflow: z.string().describe('Name or id'), text: z.string().describe('What it should work on, with all the context it needs'), answers: z.record(z.string(), z.string()).optional().describe('What it asks for, by name') }, guard(a => {
    const w = workflows(t.project).find(w => w.crew_may_start && (w.id === a.workflow || w.name.toLowerCase() === a.workflow.toLowerCase())); if (!w) throw new Problem('There is no workflow of that name that agents may start. Use list_workflows.')
    const me = callerOf(t); if (me.count() > 20) throw new Problem('Too much was already started here.')
    return `Started “${w.name}” as run ${startFlow(w.id, { ...a.answers, text: a.text }, me.name, me.depth, { cause: me.task ? `task:${me.task}` : '' })}.`
  })),
])
