// The setup of a project as one document: mission, agents and workflows, by name. The API for changing it is the same for
// scripts (over HTTP) and agents (as crew tools), with one difference: what an agent hands in is a proposal. It is tried out
// and rolled back, and nothing of it holds until the captain accepts it. An agent could otherwise give itself more rights.
import { tool } from './tool.ts'
import { z } from 'zod'
import { all, insert, one, run, transaction, update } from './db.ts'
import { changed, emit, hush } from './bus.ts'
import { faces } from './faces.ts'
import { nodeType } from './nodes.ts'
import { own, projectById, setOwn } from './projects.ts'
import { agents, callerOf, comment, dispatch, guard, saveAgent, toolsForAll } from './team.ts'
import { MODES, Problem, thread, type Thread } from './threads.ts'
import { arm, saveTrigger, triggers } from './triggers.ts'
import { saveWorkflow, workflows } from './workflows.ts'
import { guide } from './guide.ts'

const text = (max: number) => z.string().max(max), money = z.number().min(0).max(10_000)
// Strict: a field that is not listed is refused by name, not dropped unseen. Folder, tools allowed without asking and duties stay with the captain.
const AgentSpec = z.strictObject({
  name: text(60).trim().min(1).describe('Who it is. An agent of this name is changed, else a new one is made'), role: text(120).optional(), goal: text(1000).optional(), instructions: text(20_000).optional().describe('How it works, in every task'),
  reports_to: text(60).optional().describe('Name of its lead, or empty for the person'), review: z.enum(['human', 'lead', 'none']).optional().describe('Who checks its work'), surface: z.enum(['decisions', 'results']).optional(),
  mode: z.enum(MODES as [string, ...string[]]).optional().describe('What it may do without asking. New agents: default'), backend: z.enum(['', 'claude', 'codex', 'claude-api', 'openai-api']).optional().describe('The program it works with and what pays for it. Empty is Claude. claude-api and openai-api (which runs Codex) are keys billed by token, and only work where the person switched them on. model and effort belong to it'), model: text(80).optional(), effort: text(20).optional(), context: z.enum(['fresh', 'continuous']).optional(), worktree: z.boolean().optional().describe('A git worktree of its own for each task'),
  run_budget: money.optional().describe('Dollars per run, 0 for no limit'), day_budget: money.optional().describe('Dollars per day, 0 for no limit'), timeout_min: z.number().int().min(0).max(1440).optional(), max_parallel: z.number().int().min(0).max(100).optional(),
  icon: text(30).optional(), color: z.number().int().min(0).max(7).optional(), face: text(60).optional(), enabled: z.boolean().optional(),
})
const WorkflowSpec = z.strictObject({
  name: text(80).trim().min(1).describe('A workflow of this name is changed, else a new one is made'), about: text(500).optional(), crew_may_start: z.boolean().optional(), max_rounds: z.number().int().min(0).max(20).optional(), budget: money.optional(),
  nodes: z.array(z.object({ id: text(40), type: text(80), name: text(60).optional(), x: z.number().optional(), y: z.number().optional(), data: z.record(z.string(), z.any()).optional() })).min(1).max(100).describe('Steps. data.agent and data.workflow take a name'),
  edges: z.array(z.object({ from: text(40), port: text(200), to: text(40) })).max(400).describe('Ways from one step to the next. port is the way out'),
})
const OrderSpec = z.strictObject({
  name: text(80).trim().min(1).describe('A standing order of this name is changed, else a new one is made. Always give it whole'),
  when: z.union([
    z.strictObject({ event: text(60).regex(/^[a-z]+\.[a-z_*]+$/).describe('Such as task.done or run.failed'), agent: text(60).optional().describe('Only what this agent did'), kind: z.enum(['task', 'checkin', 'review', 'message']).optional().describe('Only tasks of this kind') }),
    z.strictObject({ cron: text(100) }), z.strictObject({ minutes: z.number().int().min(1) }),
  ]),
  start: z.union([z.strictObject({ workflow: text(80), text: text(20_000).optional().describe('What the workflow is given, before the data of the event') }), z.strictObject({ agent: text(60), title: text(200).min(1), brief: text(20_000).optional(), acceptance: text(4000).optional() })]),
  max_per_hour: z.number().int().min(1).max(60).optional(), enabled: z.boolean().optional(),
})
const SetupSpec = z.strictObject({ mission: text(4000).optional(), agents: z.array(AgentSpec).max(30).optional(), workflows: z.array(WorkflowSpec).max(20).optional(), orders: z.array(OrderSpec).max(20).optional() })
export type Setup = z.infer<typeof SetupSpec>
type Workflow = NonNullable<Setup['workflows']>[number]
export type AgentChange = { name: string; role: string; isNew: boolean; agent: Record<string, any>; before: Record<string, any> }
export type WorkflowChange = { name: string; about: string; isNew: boolean; crew_may_start: boolean; max_rounds: number; budget: number; changed: boolean; steps: { name: string; type: string; agent: string; details: [string, string][]; ways: [string, string][] }[] }
type Order = NonNullable<Setup['orders']>[number]
export type OrderChange = { name: string; isNew: boolean; changed: boolean; order: Order; before: Order | null }
export type Changes = { mission: { before: string; after: string } | null; agents: AgentChange[]; workflows: WorkflowChange[]; orders: OrderChange[] }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
function named<T extends { name: string }>(rows: T[], name: string, what: string): T | undefined {
  const hits = rows.filter(r => same(r.name, name)); if (hits.length > 1) throw new Problem(`Two ${what} are called ${name}. Give one another name first.`)
  return hits[0]
}
function parse(raw: unknown): Setup {
  const r = SetupSpec.safeParse(raw)
  if (!r.success) { const i = r.error.issues[0]; throw new Problem(`The setup does not hold together${i.path.length ? `, at ${i.path.join('.')}` : ''}: ${i.message}`) }
  for (const k of ['agents', 'workflows', 'orders'] as const) { const names = (r.data[k] ?? []).map(x => x.name.toLowerCase()), twice = names.find((n, i) => names.indexOf(n) !== i); if (twice) throw new Problem(`“${twice}” is there twice under ${k}.`) }
  if (r.data.mission === undefined && !r.data.agents?.length && !r.data.workflows?.length && !r.data.orders?.length) throw new Problem('The setup is empty.')
  return r.data
}
const SHOWN = Object.keys(AgentSpec.shape).filter(k => k !== 'name')
/** An agent the way a setup describes it. */
const spec = (a: any, crew: any[]) => Object.fromEntries(['name', ...SHOWN].map(k => [k, k === 'reports_to' ? crew.find(x => x.id === a.reports_to)?.name ?? '' : a[k]]))
const graphOut = (g: any, crew: any[], flows: any[]) => ({
  nodes: g.nodes.map((n: any) => ({ ...n, data: { ...n.data, ...(n.data.agent ? { agent: crew.find(a => a.id === n.data.agent)?.name ?? n.data.agent } : {}), ...(n.type === 'workflow' && n.data.workflow ? { workflow: flows.find(w => w.id === n.data.workflow)?.name ?? n.data.workflow } : {}) } })),
  edges: g.edges.map(({ from, port, to }: any) => ({ from, port, to })),
})
/** A standing order the way a setup describes it. Hooks, watched files and repositories, and the log are not described there. */
function orderOut(t: any, crew: any[], flows: any[]): Order | undefined {
  const { type, workflow, title, brief, acceptance, ...more } = t.action, { agent_name, kind, ...others } = t.filter
  if (!['event', 'cron', 'interval'].includes(t.kind) || !['task', 'workflow'].includes(type ?? 'task') || Object.values(others).some(Boolean) || Object.values(more).some(Boolean) || (t.kind !== 'event' && (agent_name || kind)) || t.spec.tz) return
  const flow = flows.find(w => w.id === workflow)?.name, agent = crew.find(a => a.id === t.agent_id)?.name; if (type === 'workflow' ? !flow : !agent) return
  return { name: t.name, when: t.kind === 'event' ? { event: t.spec.type, ...(agent_name ? { agent: agent_name } : {}), ...(kind ? { kind } : {}) } : t.kind === 'cron' ? { cron: t.spec.cron } : { minutes: Number(t.spec.minutes) },
    start: type === 'workflow' ? { workflow: flow, ...(brief ? { text: brief } : {}) } : { agent, title, ...(brief ? { brief } : {}), ...(acceptance ? { acceptance } : {}) }, max_per_hour: t.max_per_hour, enabled: t.enabled }
}
/** What is there now, in the form that `applySetup` takes. */
export function readSetup(project: string) {
  const crew = agents(project), flows = workflows(project)
  return { mission: own(project, 'mission', ''), agents: crew.map(a => spec(a, crew)), workflows: flows.map(w => ({ name: w.name, about: w.about, crew_may_start: w.crew_may_start, max_rounds: w.max_rounds, budget: w.budget, ...graphOut(w.graph, crew, flows) })), orders: triggers(project).map(t => orderOut(t, crew, flows)).filter(o => !!o) }
}
/** Steps without a place are set out from left to right, in the order they follow each other. */
function laidOut(w: Workflow) {
  const depth = new Map<string, number>(), todo = w.nodes.filter(n => n.type === 'start').map(n => n.id); todo.forEach(id => depth.set(id, 0))
  for (let id = todo.shift(); id !== undefined; id = todo.shift()) for (const e of w.edges) if (e.from === id && !depth.has(e.to)) { depth.set(e.to, depth.get(id)! + 1); todo.push(e.to) }
  const rows = new Map<number, number>()
  return w.nodes.map(n => { const d = depth.get(n.id) ?? 0, row = rows.get(d) ?? 0; rows.set(d, row + 1); return { ...n, x: n.x ?? d * 290, y: n.y ?? 60 + row * 170 } })
}
function write(project: string, s: Setup): Changes {
  const before = agents(project), flowsBefore = workflows(project), ids = new Map<string, string>(), mission = own(project, 'mission', '')
  if (s.mission !== undefined) setOwn(project, 'mission', s.mission.trim())
  for (const { reports_to, ...a } of s.agents ?? []) {
    const old = named(before, a.name, 'agents'), worn = old ? undefined : new Set(agents(project).map(x => x.face))
    // The name stays as it is written, because tasks and filters keep it. A lead is set once everybody is there.
    const saved = old ? saveAgent(old.id, { ...a, name: old.name, ...(reports_to !== undefined ? { reports_to: '' } : {}) })
      : saveAgent(undefined, { mode: 'default', run_budget: 5, day_budget: 25, face: faces().find(f => f.id !== 'pip' && !worn!.has(f.id))?.id ?? '', color: worn!.size % 8, ...a }, project)
    ids.set(a.name, saved.id)
  }
  const now = agents(project)
  for (const a of s.agents ?? []) if (a.reports_to?.trim()) {
    const lead = named(now, a.reports_to, 'agents'); if (!lead) throw new Problem(`${a.name} is to report to ${a.reports_to}, who is not in the crew.`)
    saveAgent(ids.get(a.name), { reports_to: lead.id })
  }
  const crew = agents(project)
  for (const a of s.agents ?? []) { const x = crew.find(c => c.id === ids.get(a.name)); if (x.review === 'lead' && !x.reports_to) throw new Problem(`${x.name} has its work checked by a lead, but reports to nobody.`) }
  const flowChanges = (s.workflows ?? []).map(w => {
    const here = workflows(project), old = named(here, w.name, 'workflows')
    const nodes = laidOut(w).map(n => {
      const d = { ...n.data }
      if (d.agent) { const a = crew.find(x => x.id === d.agent) ?? named(crew, String(d.agent), 'agents'); if (!a) throw new Problem(`${w.name}: ${n.name ?? n.id} is given to ${d.agent}, who is not in the crew.`); d.agent = a.id }
      if (n.type === 'workflow' && d.workflow) { const x = here.find(y => y.id === d.workflow) ?? named(here, String(d.workflow), 'workflows'); if (!x) throw new Problem(`${w.name}: there is no workflow called ${d.workflow}.`); d.workflow = x.id }
      return { ...n, data: d }
    })
    const { nodes: _n, edges, ...rest } = w, saved = saveWorkflow(old?.id, { ...rest, graph: { nodes, edges } }, project)
    if (saved.problems.length) throw new Problem(`${saved.name} would not run. ${saved.problems.map((p: any) => p.text).join(' ')}`)
    const keys = (x: any) => JSON.stringify([x.about, x.crew_may_start, x.max_rounds, x.budget, x.graph])
    return { name: saved.name, about: saved.about, isNew: !old, crew_may_start: saved.crew_may_start, max_rounds: saved.max_rounds, budget: saved.budget, changed: !old || keys(old) !== keys(saved), steps: saved.graph.nodes.map((n: any) => {
      const t = nodeType(n.type)!, names = new Map(t.ports(n.data))
      return { name: n.name, type: t.label, agent: crew.find(a => a.id === n.data.agent)?.name ?? '', details: t.fields.filter(f => f.kind !== 'agent' && String(n.data[f.key] ?? '').trim()).map(f => [f.label, f.kind === 'workflow' ? here.find(x => x.id === n.data[f.key])?.name ?? '' : f.options?.find(o => o[0] === n.data[f.key])?.[1] ?? String(n.data[f.key])] as [string, string]), ways: saved.graph.edges.filter((e: any) => e.from === n.id).map((e: any) => [names.get(e.port) ?? e.port, saved.graph.nodes.find((x: any) => x.id === e.to).name] as [string, string]) }
    }) }
  })
  const orders = (s.orders ?? []).map(o => {
    const flows = workflows(project), old = named(triggers(project), o.name, 'standing orders'), was = old && orderOut(old, crew, flows)
    if (old && !was) throw new Problem(`The standing order ${old.name} is of a kind that only the person changes. Choose another name.`)
    const body: any = { name: old?.name ?? o.name, enabled: o.enabled ?? old?.enabled ?? true, max_per_hour: o.max_per_hour ?? old?.max_per_hour ?? 12, filter: {} }
    if ('event' in o.when) {
      const who = o.when.agent ? named(crew, o.when.agent, 'agents') : undefined; if (o.when.agent && !who) throw new Problem(`${o.name} waits for ${o.when.agent}, who is not in the crew.`)
      Object.assign(body, { kind: 'event', spec: { type: o.when.event }, filter: { ...(who ? { agent_name: who.name } : {}), ...(o.when.kind ? { kind: o.when.kind } : {}) } })
    } else Object.assign(body, 'cron' in o.when ? { kind: 'cron', spec: { cron: o.when.cron } } : { kind: 'interval', spec: { minutes: o.when.minutes } })
    if ('workflow' in o.start) { const w = named(flows, o.start.workflow, 'workflows'); if (!w) throw new Problem(`${o.name}: there is no workflow called ${o.start.workflow}.`); body.action = { type: 'workflow', workflow: w.id, brief: o.start.text ?? '' } }
    else { const { agent, ...task } = o.start, a = named(crew, agent, 'agents'); if (!a) throw new Problem(`${o.name} gives work to ${agent}, who is not in the crew.`); Object.assign(body, { agent_id: a.id, action: { type: 'task', ...task } }) }
    const after = orderOut(saveTrigger(old?.id, body, project), crew, flows)!
    return { name: after.name, isNew: !old, changed: JSON.stringify(was) !== JSON.stringify(after), order: after, before: was ?? null }
  })
  return {
    orders, mission: s.mission !== undefined && s.mission.trim() !== mission ? { before: mission, after: s.mission.trim() } : null,
    agents: (s.agents ?? []).map(a => {
      const x = crew.find(c => c.id === ids.get(a.name)), old = before.find(b => b.id === x.id), after = spec(x, crew), was = old ? spec(old, before) : {}
      return { name: x.name, role: x.role, isNew: !old, agent: after, before: old ? Object.fromEntries(SHOWN.filter(k => was[k] !== after[k]).map(k => [k, was[k]])) : {} }
    }),
    workflows: flowChanges,
  }
}
/** What a setup would change. It is carried out and taken back, so it finds whatever would stand in the way. */
export function checkSetup(project: string, raw: unknown): Changes { projectById(project); const s = parse(raw); return hush(() => transaction(() => write(project, s), false)) }
/** All of it or nothing. */
export function applySetup(project: string, raw: unknown, by = 'you'): Changes {
  projectById(project)
  const s = parse(raw), c = hush(() => transaction(() => write(project, s), true))
  for (const o of c.orders) arm(triggers(project).find(t => t.name === o.name)!.id)
  changed('agents', 'workflows', 'triggers', 'settings', 'projects', 'attention'); void dispatch()
  emit('setup.changed', `The setup was changed: ${[c.mission && 'the mission', c.agents.length && `${c.agents.length} agent(s)`, c.workflows.length && `${c.workflows.length} workflow(s)`, c.orders.length && `${c.orders.length} standing order(s)`].filter(Boolean).join(', ') || 'nothing new'}`, { project, agents: c.agents.map(a => a.name), workflows: c.workflows.map(w => w.name) }, by)
  return c
}

// ---------------------------------------------------------------- proposals
const row = (id: number) => { const p = one('select * from proposals where id=?', id); if (!p) throw new Problem('That proposal does not exist.', 404); return p }
export function proposal(id: number) {
  const p = row(id), setup = JSON.parse(p.setup); let changes: Changes | null = null, problem = ''
  // Looked at anew each time: the crew may have changed since it was made.
  if (p.status === 'open') try { changes = checkSetup(p.project, setup) } catch (e: any) { if (!(e instanceof Problem)) throw e; problem = e.message }
  return { ...p, setup, changes: changes ?? (p.changes ? JSON.parse(p.changes) : null), problem }
}
function close(id: number, status: string, note = '', changes?: Changes) { update('proposals', 'id', id, { status, note, decided_at: Date.now(), ...(changes ? { changes } : {}) }); changed('proposals', 'attention') }
function propose(t: Thread, a: { title: string; why: string; setup: unknown }) {
  const me = callerOf(t), changes = checkSetup(t.project, a.setup)
  if (!a.title.trim()) throw new Problem('Give the proposal a title.')
  for (const o of all(`select id from proposals where thread_id=? and status='open'`, t.id)) close(o.id, 'replaced')
  if (one<{ n: number }>(`select count(*) n from proposals where project=? and status='open'`, t.project)!.n >= 10) throw new Problem('Ten proposals already wait for the person. Let them answer those first.')
  const id = insert('proposals', { project: t.project, thread_id: t.id, task_id: me.task, agent_id: me.id, author: me.name, title: a.title.trim().slice(0, 120), why: a.why.trim().slice(0, 4000), setup: a.setup, changes, created_at: Date.now() })
  changed('proposals', 'attention')
  emit('setup.proposed', `${me.name} proposes: ${a.title.trim().slice(0, 120)}`, { proposal: id, project: t.project, agent: me.id, depth: me.depth }, me.id ?? t.id)
  return id
}
export function answerProposal(id: number, yes: boolean, note = '') {
  const p = row(id); if (p.status !== 'open') throw new Problem('This proposal is not open any more.', 409)
  note = note.trim().slice(0, 4000)
  close(id, yes ? 'accepted' : 'declined', note, yes ? applySetup(p.project, JSON.parse(p.setup), p.author) : undefined)
  void tellAuthor(p, `${yes ? `I accepted your proposal “${p.title}”. It is in place now.` : `I did not accept your proposal “${p.title}”. Nothing was changed.`}${note ? ` ${note}` : ''}`).catch(e => console.error(`The answer to a proposal did not arrive: ${e.message}`))
  return proposal(id)
}
/** The answer goes where the proposal came from. A task that is over is not started again for it. */
async function tellAuthor(p: any, words: string) {
  if (!p.task_id) return thread(p.thread_id).send(words, [], 'queue', { human: true })
  if (one('select 1 from tasks where id=?', p.task_id)) comment(p.task_id, 'you', words)
  const t = thread(p.thread_id); if (t.state === 'running' && t.taskId === p.task_id) await t.send(words, [], 'steer', { human: true })
}

toolsForAll.push(t => [
  tool('figment_guide', 'Explains how to configure Figment itself, the system you work in: agents, workflows, the kinds of step, and what makes a good setup. Read it before propose_setup.', { topic: z.enum(['agents', 'workflows']).optional().describe('Leave it out for everything') }, guard(a => guide(a.topic))),
  tool('read_setup', 'Reads the setup of this project: its mission, its agents with their settings, its workflows and its standing orders, in the form that propose_setup takes.', {}, guard(() => readSetup(t.project))),
  tool('propose_setup', 'Proposes a change to the setup of this project: new or changed agents, workflows and standing orders, and the mission. It is checked at once, and takes effect only when the person accepts it. Name only what should change; everything else stays. A new proposal from the same conversation takes the place of an open one. Their answer comes later; do not wait for it.', {
    title: z.string().describe('What this would do, in a few words'), why: z.string().describe('What it is for and what the person should look at, in two or three plain sentences'), setup: SetupSpec,
  }, guard(a => { const id = propose(t, a); return `It is proposal ${id}, and it holds together. The person finds it on the bridge and at /setup/${id}. Nothing has changed yet.` })),
])
