// The team layer. An agent has a role, a goal and limits. Work reaches it as tasks; carrying out a task is a run,
// and a run happens in a thread. Agents hand work in, report and pass tasks on through the `crew` tools.
import { tool } from './tool.ts'
import { z } from 'zod'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { config } from './config.ts'
import { HOME, isOpen, own, projectById, setOwn } from './projects.ts'
import { all, insert, one, run, setting, setSetting, update } from './db.ts'
import { bus, changed, emit, isHushed } from './bus.ts'
import { taskMoved } from './attention.ts'
import { allowed } from './files.ts'
import { stillRunning } from './processes.ts'
import { chosen, isPaid, mend, NAME, route, standard, stopped } from './backends.ts'
import { outUntil, ranOut, usesCredits } from './plans.ts'
import { fullAccess } from './drivers/codex.ts'
import { circleOf, circling, closeLoops, decided, hold, leadHadIt, loopById, route as wayOf, type Loop } from './loops.ts'
import { BACKENDS, isBackend, programOf as program, type Backend, type Program } from './drivers/index.ts'
import { capacity, checkChoice, extensions, knows, models, externalOf, hasRoom, lowMemory, Problem, startThread, thread, MODES, type Thread, type TurnResult } from './threads.ts'

export const STATUSES = ['inbox', 'ready', 'running', 'blocked', 'review', 'done', 'canceled'] as const
type Status = (typeof STATUSES)[number]
export const MAX_DEPTH = 4
const MAX_REVIEW_ROUNDS = 3, TASKS_PER_RUN = 20
const tag = (id: number) => `T-${id}`

// ---------------------------------------------------------------- agents
/** Tools that go with a duty, added by the module that knows the duty. */
export const toolsFor: ((t: Thread) => any[])[] = []
export const toolsForAll: ((t: Thread) => any[])[] = []
/** What other modules add to the assignment of a task when it starts. */
export const briefings: ((t: any, a: any) => string)[] = []
/** In its sandbox Codex runs commands unasked where Claude asks for them or, with dontAsk, refuses them. In dontAsk and auto they reach
 *  the services of the server as well, so they can do whatever Claude can in auto. */
const RANK: Record<Program, Record<string, number>> = { claude: { plan: 0, dontAsk: 0, default: 1, acceptEdits: 2, auto: 3 }, codex: { plan: 0, default: 1, acceptEdits: 2.5, dontAsk: 3, auto: 3 } }
export type Rights = { mode: string; allow: string[]; /** The program the mode is meant for. Empty is Claude. */ backend?: string }
export const programOf = (a: { backend?: string }): Program => program(a.backend)
export const PROGRAM: Record<Program, string> = { claude: 'Claude', codex: 'Codex' }
/** With full access every mode of Codex but plan may do all there is. */
const rank = (r: Rights) => programOf(r) === 'codex' && r.mode !== 'plan' && fullAccess() ? 3 : RANK[programOf(r)][r.mode]
/** May `a` do things without asking that `b` may not? Then work `b` hands to `a` must not use those rights unseen. */
export const outranks = (a: Rights, b: Rights) => rank(a) > rank(b) || a.allow.some(r => !b.allow.includes(r))
/** The rights both have, as a mode of the program of `a`. */
export const lesser = (a: Rights, b: Rights): Rights => ({
  mode: rank(a) <= rank(b) ? a.mode : programOf(a) === programOf(b) ? b.mode : ['acceptEdits', 'default', 'plan'].find(mode => rank({ ...a, mode }) <= rank(b))!, allow: a.allow.filter(r => b.allow.includes(r)), backend: a.backend,
})
const AGENT_FIELDS = ['name', 'role', 'duty', 'goal', 'instructions', 'icon', 'color', 'face', 'cwd', 'backend', 'model', 'effort', 'mode', 'reports_to', 'review', 'surface', 'max_parallel', 'run_budget', 'day_budget', 'timeout_min', 'context', 'worktree', 'allow', 'enabled', 'archived']
const pick = (o: any, keys: string[]) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]))
/** The crew of a project. What is built in, such as the log keeper, is not one of them; `everyone` has both. */
export const agents = (project: string) => everyone(project).filter(a => !a.duty)
export const everyone = (project: string) => all('select * from agents where project=? and archived=0 order by created_at', project).map(agentOut)
const agentOut = (a: any) => ({ ...a, allow: JSON.parse(a.allow), enabled: !!a.enabled, worktree: !!a.worktree })
export const agentById = (id: string) => { const a = one('select * from agents where id=?', id); if (!a) throw new Problem('That agent does not exist.', 404); return agentOut(a) }
/** What an agent has that Codex cannot keep to. Dropped unseen, it would work with other rights than its page says. */
function unfit(a: { name: string; id?: string; allow: string[] }, project: string) {
  if (a.allow.length) throw new Problem(`${a.name} cannot work with Codex, which cannot keep to its rules for what may go without asking: ${a.allow.join(', ')}. Take them out first, or stay with Claude.`)
  const skills = all(`select distinct skill from grants where project=? and agent_id in ('', ?)`, project, a.id ?? '').map(g => g.skill)
  if (skills.length) throw new Problem(`${a.name} cannot work with Codex, which cannot be held to the skills it was given: ${skills.join(', ')}. Take them away first, or stay with Claude.`)
}
/** The program of an agent, and the model and effort that go with it. Those of the other program mean nothing there. */
function settleProgram(p: any, before: any) {
  if (p.backend !== undefined) { if (p.backend && !isBackend(p.backend)) throw new Problem(`Unknown program. It is one of ${BACKENDS.join(', ')}.`); if (p.backend === 'claude' && standard() === 'claude') p.backend = ''; if (isPaid(p.backend) && p.backend !== before?.backend && stopped(p.backend)?.kind === 'off') throw new Problem(`The ${NAME[p.backend as Backend]} is not switched on. That is done under Settings.`) }
  const to = programOf({ backend: p.backend ?? before?.backend }), moved = !!before && to !== programOf(before)
  if (to === 'codex' && (p.duty || before?.duty)) throw new Problem('What is built in works with Claude.')
  const fits = (model: string, effort: string) => to === 'codex' ? models('codex').length > 0 && knows('codex', model, effort) : (!model || model.startsWith('claude-') || models().some(m => m.value === model)) && knows('claude', model, effort)
  if (moved) {
    const model = p.model ?? before.model, effort = p.effort ?? before.effort
    p.model = fits(model, '') ? model : ''; p.effort = fits(p.model, effort) ? effort : ''
  } else if (p.model !== undefined || p.effort !== undefined) {
    // Another model may not know the effort that went with the last one.
    if (to === 'codex' && before && p.effort === undefined && !knows(to, p.model, before.effort)) p.effort = ''
    checkChoice(to, p.model ?? before?.model ?? '', p.effort ?? before?.effort ?? '')
  }
  return { to, moved }
}
/** Comments, reviews, hand-offs and filters keep an agent by name, so a new name goes into them too. */
export function carryName(from: string, to: string, project: string) {
  if (['you', 'a session', 'figment', 'lonevoyager'].includes(from) || one('select 1 from agents where name=? and archived=0 and project=?', from, project)) return
  for (const [table, column, task] of [['tasks', 'created_by', 'id'], ['comments', 'author', 'task_id'], ['runs', 'reviewed_by', 'task_id']]) run(`update ${table} set ${column}=? where ${column}=? and ${task} in (select id from tasks where project=?)`, to, from, project)
  run(`update triggers set name=? where name=? and project=?`, `${to}'s check-in`, `${from}'s check-in`, project)
  for (const t of all(`select id, filter from triggers where filter<>'{}' and project=?`, project)) { const f = JSON.parse(t.filter); if (String(f.agent_name ?? '').toLowerCase() === from.toLowerCase()) run('update triggers set filter=? where id=?', JSON.stringify({ ...f, agent_name: to }), t.id) }
  changed('tasks', 'runs', 'triggers')
}
export function saveAgent(id: string | undefined, body: any, project = HOME) {
  const p: any = pick(body, AGENT_FIELDS), before = id ? agentById(id) : undefined
  if (before) project = before.project
  if (!id || p.name !== undefined) { if (!String(p.name ?? '').trim()) throw new Problem('Give the agent a name.') }
  if (p.mode && !MODES.includes(p.mode)) throw new Problem('Unknown permission mode.')
  const { to, moved: changedProgram } = settleProgram(p, before)
  if (to === 'codex') unfit({ id, name: p.name ?? before?.name, allow: p.allow ?? before?.allow ?? [] }, project)
  if (p.review && !['human', 'lead', 'none'].includes(p.review)) throw new Problem('Unknown review setting.')
  if (p.surface && !['decisions', 'results'].includes(p.surface)) throw new Problem('Unknown setting for what reaches you.')
  if (p.face !== undefined) p.face = String(p.face).slice(0, 60)
  if (p.duty && !['journal', 'setup'].includes(p.duty)) throw new Problem('Unknown duty.')
  if (before?.duty && (p.archived || (p.duty !== undefined && p.duty !== before.duty))) throw new Problem(`${before.name} is built in. Turn it off instead.`)
  if (p.duty === 'journal') { const k = one(`select id, name from agents where duty='journal' and archived=0 and id<>? and project=?`, id ?? '', project); if (k) throw new Problem(`${k.name} already keeps the log.`) }
  if (p.duty === 'setup' && one(`select 1 from agents where duty='setup' and archived=0 and id<>? and project=?`, id ?? '', project)) throw new Problem('This project already has a quartermaster.')
  if (p.context && !['fresh', 'continuous'].includes(p.context)) throw new Problem('Unknown context setting.')
  if (p.cwd !== undefined || !id) { p.cwd = p.cwd || projectById(project).folder; p.cwd = folder(p.cwd) }
  for (const k of ['max_parallel', 'timeout_min', 'run_budget', 'day_budget']) if (p[k] !== undefined) { p[k] = Number(p[k]); if (!(p[k] >= 0)) throw new Problem('Limits must be zero or more.') }
  if (p.reports_to && agentById(p.reports_to).project !== project) throw new Problem('That agent belongs to another project.')
  if (p.reports_to) { for (let up = p.reports_to, n = 0; up; up = one('select reports_to from agents where id=?', up)?.reports_to) if (up === id || ++n > 20) throw new Problem('An agent cannot report to itself, directly or through others.') }
  if (p.reports_to === '') p.reports_to = null
  const now = Date.now()
  if (id && before) { update('agents', 'id', id, { ...p, updated_at: now }); if (p.name !== undefined && p.name !== before.name) carryName(before.name, p.name, project); if (changedProgram || (p.backend !== undefined && p.backend !== before.backend)) goAgain(`agent_id='${before.id}'`) }
  else { id = randomUUID().slice(0, 8); insert('agents', { id, project, max_parallel: 0, ...p, created_at: now, updated_at: now }) }
  changed('agents'); if (!isHushed()) void dispatch()
  return agentById(id)
}
const folder = (p: string) => { const real = allowed(p); if (!existsSync(real)) throw new Problem(`The folder ${p} does not exist.`); return real }
const spentToday = (agent: string) => { const d = new Date(); d.setHours(0, 0, 0, 0); return one<{ c: number }>('select coalesce(sum(cost),0) c from runs where agent_id=? and started_at>=?', agent, d.getTime())!.c }

// ---------------------------------------------------------------- tasks
const TASK_FIELDS = ['title', 'brief', 'acceptance', 'status', 'priority', 'agent_id', 'cwd', 'parent_id', 'depends', 'labels', 'loop_max', 'loop_delay', 'loop_until', 'session', 'not_before', 'position']
const taskOut = (t: any) => ({ ...t, depends: JSON.parse(t.depends), labels: JSON.parse(t.labels), choices: JSON.parse(t.choices) })
export function tasks(where = '1=1', ...a: any[]) {
  return all(`select t.*, (select count(*) from runs r where r.task_id=t.id) runs, (select r.id from runs r where r.task_id=t.id order by r.id desc limit 1) last_run,
    (select r.thread_id from runs r where r.task_id=t.id and r.thread_id is not null order by r.id desc limit 1) thread_id, (select r.summary from runs r where r.task_id=t.id order by r.id desc limit 1) summary,
    (select coalesce(sum(r.cost),0) from runs r where r.task_id=t.id) cost, (select coalesce(sum(u.cost),0) from usage u join runs r on r.id=u.run_id where r.task_id=t.id and u.kind='billed') billed, (select count(*) from comments c where c.task_id=t.id) comments, (select count(distinct r.thread_id) from runs r where r.task_id=t.id) sessions, (select count(*) from reports p where p.task_id=t.id) reports
    from tasks t where ${where} order by t.priority, t.position, t.id`, ...a).map(taskOut)
}
export const taskById = (id: number) => { const t = tasks('t.id=?', id)[0]; if (!t) throw new Problem('That task does not exist.', 404); return t }
/** The sessions a task was done in, oldest first, each with the side chats that split off from it. One that goes on over several tasks names the others. */
const sessionsOf = (id: number) => all(`select h.id, h.title, h.branch, h.parent_id, h.merged_at, h.created_at, h.active_at, (select count(*) from runs r where r.thread_id=h.id and r.task_id=?) runs,
  (select group_concat(distinct r.task_id) from runs r where r.thread_id=h.id and r.task_id<>?) others from threads h where h.id in (select thread_id from runs where task_id=?) or (h.task_id=? and h.branch<>'') order by h.created_at`, id, id, id, id).map(h => ({ ...h, others: h.others ? String(h.others).split(',').map(Number).sort((a, b) => a - b) : [] }))
type ReportSummary = { id: number; title: string; kind: string; created_at: number; run_id: number | null; read_at: number | null }
export function taskPage(id: number) {
  const t = withHeld(taskById(id)) as any
  return { ...t, sessionList: sessionsOf(id), runList: all(`select *, exists(select 1 from usage u where u.run_id=runs.id and u.kind='estimate') estimate, exists(select 1 from usage u where u.run_id=runs.id and u.guessed=1) guessed, (select coalesce(sum(u.cost),0) from usage u where u.run_id=runs.id and u.kind='billed') billed from runs where task_id=? order by id desc`, id), commentList: all('select * from comments where task_id=? order by id', id), reportList: all<ReportSummary>('select id,title,kind,created_at,run_id,read_at from reports where task_id=? order by id desc', id), children: tasks('t.parent_id=?', id) }
}
const ours = (a: any, project: string) => { if (a.project !== project) throw new Problem(`${a.name} belongs to another project.`) }
export function createTask(body: any, by = 'you', extra: Record<string, any> = {}) {
  const p: any = pick(body, TASK_FIELDS)
  if (!String(p.title ?? '').trim()) throw new Problem('Give the task a title.')
  // Work belongs to the project it was asked for in, else to that of whoever does it.
  const a = p.agent_id ? agentById(p.agent_id) : undefined, project = extra.project ?? a?.project ?? HOME
  if (a) ours(a, project); else p.agent_id = null
  if (p.cwd) p.cwd = folder(p.cwd)
  p.session = p.session === 'continue' ? 'continue' : ''
  p.status = STATUSES.includes(p.status) && p.status !== 'running' ? p.status : p.agent_id ? 'ready' : 'inbox'
  const now = Date.now()
  const id = insert('tasks', { priority: 2, position: now, ...p, title: String(p.title).trim().slice(0, 200), created_by: by, created_at: now, updated_at: now, ...extra, project })
  const t = taskById(id)
  emit('task.created', `${tag(id)} ${t.title}`, facts(t), by)
  changed('tasks'); void dispatch()
  return t
}
const facts = (t: any) => ({ task: t.id, title: t.title, status: t.status, agent: t.agent_id, agent_name: t.agent_id ? one('select name from agents where id=?', t.agent_id)?.name : null, kind: t.kind, labels: t.labels, trigger: t.trigger_id, step: t.step_id, depth: t.depth, project: t.project })
export function updateTask(id: number, body: any, by = 'you') {
  const old = taskById(id), p: any = pick(body, TASK_FIELDS)
  if (p.agent_id === '') p.agent_id = null
  if (p.agent_id) ours(agentById(p.agent_id), old.project)
  if (p.cwd) p.cwd = folder(p.cwd)
  if (p.session !== undefined) p.session = p.session === 'continue' ? 'continue' : ''
  if (p.agent_id && p.agent_id !== old.agent_id && old.status === 'ready' && one('select outcome from runs where id=?', old.last_run)?.outcome === 'waiting') p.not_before ??= 0
  if (p.status !== undefined && !STATUSES.includes(p.status)) throw new Problem('Unknown status.')
  if (p.status === 'running' && old.status !== 'running') p.status = 'ready' // the dispatcher starts it
  if (p.status === 'ready' && !(p.agent_id ?? old.agent_id)) throw new Problem('Assign an agent first, then the task can start.')
  if (p.depends?.includes(id)) throw new Problem('A task cannot wait for itself.')
  if (old.status === 'running' && p.status && p.status !== 'running') void stopRun(old.last_run, p.status)
  update('tasks', 'id', id, { ...p, updated_at: Date.now(), ...(p.status === 'done' && old.status !== 'done' ? { done_at: Date.now() } : {}) })
  const t = taskById(id)
  if (p.status && t.status !== old.status) { if (old.status === 'inbox') closeLoops(`task:${id}`); moved(t, by) }
  if (p.status === 'done' && old.status === 'review' && by === 'you') judge(old.last_run, 'accepted', 'you')
  changed('tasks'); void dispatch()
  return t
}
function moved(t: any, by = '') { if (t.status !== 'review') dropReviews(t.id); taskMoved(t); emit(t.status === 'done' ? 'task.done' : 'task.status', `${tag(t.id)} ${t.title} → ${t.status}`, facts(t), by) }
/** Nobody needs to review what is settled or gone. A review under way ends by itself. */
function dropReviews(subject: number) { for (const r of all(`select id from tasks where subject_id=? and kind='review' and status in ('inbox','ready','blocked')`, subject)) setStatus(r.id, 'canceled') }
function setStatus(id: number, status: Status, extra: Record<string, any> = {}) {
  update('tasks', 'id', id, { status, updated_at: Date.now(), ...(status === 'done' ? { done_at: Date.now() } : {}), ...extra })
  moved(taskById(id)); changed('tasks')
}
export function comment(id: number, author: string, body: string) {
  if (!body.trim()) return
  taskById(id); insert('comments', { task_id: id, author, body: body.trim(), created_at: Date.now() }); changed('tasks')
}
export function deleteTask(id: number) {
  const t = taskById(id)
  if (t.status === 'running') throw new Problem('Stop the task before deleting it.')
  dropReviews(id)
  for (const table of ['comments', 'runs']) run(`delete from ${table} where task_id=?`, id)
  run('delete from memories where scope=?', `task:${id}`)
  run('delete from tasks where id=?', id); changed('tasks')
}

// ---------------------------------------------------------------- review and rating
function judge(runId: number, verdict: 'accepted' | 'rejected', by: string, score?: number | null, note = '') {
  if (!runId) return
  update('runs', 'id', runId, { verdict, reviewed_by: by, reviewed_at: Date.now(), ...(score != null ? { score } : {}), ...(note ? { note } : {}) }); changed('runs')
}
export function review(id: number, verdict: 'accept' | 'reject', note = '', by = 'you', score?: number) {
  const t = taskById(id)
  if (t.status !== 'review' && t.status !== 'blocked') throw new Problem('This task is not waiting for a review.', 409)
  judge(t.last_run, verdict === 'accept' ? 'accepted' : 'rejected', by, score, note)
  if (note.trim()) comment(id, by, note)
  if (verdict === 'accept') { setStatus(id, 'done'); void dispatch(); return taskById(id) }
  const reviews = t.reviews + 1
  emit('task.rejected', `${tag(id)} ${t.title} was sent back`, { ...facts(t), note }, by)
  // Agents reviewing agents could go round for ever; after a few rounds a person decides.
  if (by !== 'you' && reviews >= MAX_REVIEW_ROUNDS) { setStatus(id, 'blocked', { reviews }); comment(id, 'figment', `Sent back ${reviews} times. It now needs your decision.`) }
  else setStatus(id, 'ready', { reviews })
  void dispatch()
  return taskById(id)
}
export function rate(runId: number, rating: number) {
  if (!(rating >= 1 && rating <= 5)) throw new Problem('A rating is between 1 and 5.')
  update('runs', 'id', runId, { rating: Math.round(rating) }); changed('runs', 'tasks')
}

// ---------------------------------------------------------------- work that goes round in a circle
/** A task that agents hand each other in a circle waits in the inbox. The lead of those in it looks first, if there is one outside of it. */
function askAbout(t: any, way: string[], from: any) {
  const inIt = new Set(way), circle = circleOf(way), title = `Work goes round: ${t.title}`, why = `Agents hand each other work in a circle, so ${tag(t.id)} was not started.\n\nThe way it went: ${wayOf(way)}`
  const id = hold({ project: t.project, who: `task:${t.id}`, circle, title, why, held: { task: t.id } })
  const lead = !leadHadIt(t.project, circle) && [from, agentById(t.agent_id)].map(a => a?.reports_to && one('select * from agents where id=? and enabled=1 and archived=0', a.reports_to)).find(a => a && !inIt.has(`agent:${a.id}`))
  if (!lead) return 'the captain'
  const ask = createTask({ title: `Step in: ${t.title}`, agent_id: lead.id, priority: Math.min(1, t.priority), acceptance: 'settle_loop was called with a reason.',
    brief: `${why}\n\nFind out why it does not come to an end: read ${tag(t.id)} and the tasks before it with get_task. Then call settle_loop for loop ${id}. Let it go on only if you see why the next round will end it, and say in the reason what has to be different; ${tag(t.id)} gets it as a comment. Otherwise stop it. If the captain has to decide, finish without calling it: the captain is asked then.\n\n## The task that waits\n${t.brief || t.title}` }, 'figment', { kind: 'checkin', depth: t.depth, project: t.project })
  update('loops', 'id', id, { lead_task: ask.id }); changed('attention'); return lead.name as string
}
/** Lets a task that was held back go on, as if a person had handed it out, or gives up on it. */
export function settleTask(l: Loop, again: boolean, by: string, note = '') {
  const id = l.held.task!
  decided(l, again, by, note); comment(id, by, note)
  if (again) update('tasks', 'id', id, { cause: '', depth: 0 })
  updateTask(id, { status: again ? 'ready' : 'canceled' }, by)
  if (by === 'you' && l.lead_task && one('select status from tasks where id=?', l.lead_task)?.status === 'ready') updateTask(l.lead_task, { status: 'canceled' })
}

// ---------------------------------------------------------------- the prompt an agent works from
function standing(a: any) {
  const mission = own(a.project, 'mission', ''), project = projectById(a.project), named = setting('captain', { name: '' }).name
  const team = agents(a.project).filter(x => x.id !== a.id).map(x => `- ${x.name} (${x.id}): ${x.role || 'no role given'}${x.id === a.reports_to ? '. You report to this agent.' : x.reports_to === a.id ? '. Reports to you.' : ''}`)
  return [
    `# Your place in the team\nYou are ${a.name}${a.role ? `, ${a.role}` : ''}, one of several agents working for one person${named ? `, the captain, whose name is ${named}` : ''}. You work on the project ${project.name}, in ${project.folder}.`,
    mission && `The team's mission: ${mission}`, a.goal && `Your goal: ${a.goal}`, a.instructions && `## Standing instructions\n${a.instructions}`,
    team.length && `## The others\n${team.join('\n')}`,
    `## How work moves
- Each task you get is a complete assignment. Work on it until it meets its acceptance criteria, or you are certain you cannot.
- Use the crew tools: file_report for a result a person will read, create_task to hand work to another agent or to propose follow-up work, record_metric for a number worth tracking.
- Use side_chat for detours whose steps do not matter later: lookups, trial and error, logs, deployments. It keeps your own conversation short.
- If only the person can decide something, ask with AskUserQuestion. They may take a while to answer.
- If only the person can do something, such as run a command you were refused, sign in or grant access, call ask_for_help and go on when it is done. Do not give up on the task for it, and do not look for a way round the refusal.
- Other sessions may work in the same folder at the same time, also some that started after you. Change only what your task needs. Never stash, reset, switch branches or discard changes that are not yours, and when you commit, name your own files.
- Finish every task with exactly one finish_task call. Say what you did, what you verified and what is left. Report failures as failures.`,
    programOf(a) === 'codex' && a.mode !== 'plan' && fullAccess() ? `## Your access\nYou have full access to this server. There is no sandbox, and no command or change is asked for. The network, local ports, systemctl and files outside of your folder all work. So be careful with what other people and services here depend on.` : programOf(a) === 'codex' && `## Your sandbox\nYou work in a sandbox. ${a.mode === 'plan' ? 'You can read, but not change anything.' : 'You can write in the folder of your task and in temporary folders.'} ${['plan', 'acceptEdits'].includes(a.mode) ? 'There is no network, not even to 127.0.0.1. So npm install, a test that opens a port, or systemctl fails in it.' : 'The network, local ports and systemctl work in it.'}${['plan', 'dontAsk'].includes(a.mode) ? ' You cannot ask to leave the sandbox: hand in what needs it as blocked, and say what is missing.' : a.mode === 'auto' ? ' To write elsewhere ask to leave the sandbox and say why. A reviewer of Codex decides. What it refuses, do not try again in another way.' : ` To write elsewhere ask to leave the sandbox and say why${a.mode === 'acceptEdits' ? '; for the network ask for additional permissions instead' : ''}. The person answers, which may take a while, so put into one command what belongs together.`}`,
  ].filter(Boolean).join('\n\n').replaceAll('AskUserQuestion', programOf(a) === 'codex' ? 'ask_question' : 'AskUserQuestion')
}
/** `left`: the session it would have gone on in, if that did not belong to another program. */
function assignment(t: any, a: any, cwd: string, left?: string) {
  const before = left ? all(`select r.task_id, r.summary, t.title from runs r join tasks t on t.id=r.task_id where r.thread_id=? and r.task_id<>? and r.summary<>'' order by r.id desc limit 5`, left, t.id).reverse() : []
  const beside = [...live.values()].filter(l => l.thread.cwd === cwd)
  const talk = all('select author, body from comments where task_id=? order by id desc limit 12', t.id).reverse()
  const past = all('select summary, outcome, verdict, note from runs where task_id=? and ended_at is not null and outcome<>\'waiting\' order by id desc limit 3', t.id).reverse(), handed = past.at(-1)?.outcome === 'handover' ? past.pop() : undefined
  return [
    `# ${tag(t.id)}: ${t.title}`, t.brief, t.acceptance && `## Done when\n${t.acceptance}`,
    t.loop_max > 0 && `## This task runs in rounds\nThis is round ${t.iteration + 1} of at most ${t.loop_max}.${t.loop_until ? ` Stop when: ${t.loop_until}` : ''}\nIf the stop condition is not met at the end of this round, call finish_task with outcome "again". Otherwise use "done".`,
    t.choices.length > 0 && `## Choose how it goes on\nCall finish_task with outcome "done" and with choice set to exactly one of: ${t.choices.map((c: string) => `"${c}"`).join(', ')}.`,
    ...briefings.map(f => f(t, a)),
    beside.length > 0 && `## Under way in the same folder\n${beside.map(l => `- ${tag(l.taskId)} ${taskById(l.taskId).title} (${l.agent.id === a.id ? 'another session of yours' : l.agent.name})`).join('\n')}\nTheir changes appear while you work. Leave them alone, and read a file again right before you change it.`,
    handed && `## Handed over from your last session\nThis task is under way. You went on in this new session, which knows nothing of the last one but this:\n\n${handed.summary}`,
    left && `## A new session\nYour earlier session cannot go on here, so this one starts with only what is written here. Check what is already done before you go on.${before.length ? `\nWhat was done in it before this task:\n${before.map(r => `- ${tag(r.task_id)} ${r.title}: ${r.summary.slice(0, 700)}`).join('\n')}` : ''}`,
    past.length && `## Earlier runs of this task\n${past.map((r, i) => `${i + 1}. ${r.outcome ?? 'ended'}${r.verdict ? `, ${r.verdict}` : ''}: ${r.summary.slice(0, 700)}${r.note ? `\n   Reviewer: ${r.note}` : ''}`).join('\n')}`,
    talk.length && `## Comments\n${talk.map(c => `- ${c.author === 'you' ? 'The person' : c.author}: ${c.body}`).join('\n')}`,
  ].filter(Boolean).join('\n\n')
}
function checkin(a: any, extra: string) {
  const open = tasks(`t.status not in ('done','canceled') and t.kind='task' and t.project=?`, a.project).slice(0, 40)
  return [`This is a check-in. Look at your goal and the state of the work, then decide what, if anything, needs doing now. Create tasks for yourself or others for real work; do small things directly. If nothing needs doing, say so and finish.`, extra,
    `## Open tasks\n${open.length ? open.map(t => `- ${tag(t.id)} [${t.status}] ${t.title}${t.agent_id ? ` (${t.agent_id === a.id ? 'yours' : one('select name from agents where id=?', t.agent_id)?.name})` : ' (unassigned)'}`).join('\n') : 'None.'}`].filter(Boolean).join('\n\n')
}
export const createCheckin = (agentId: string, extra = '', by = 'you', more: Record<string, any> = {}) => {
  const a = agentById(agentId)
  return createTask({ title: `Check-in: ${a.name}`, brief: checkin(a, extra), agent_id: agentId }, by, { kind: 'checkin', ...more, project: a.project })
}

// ---------------------------------------------------------------- a ceiling on work nobody started by hand
const dayKey = () => `spent:${new Date().toLocaleDateString('sv-SE')}`
export const dayLimit = () => setting('day_limit', 50)
/** Team runs, and turns in other sessions that a trigger started. */
export const automaticToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return one<{ c: number }>('select coalesce(sum(cost),0) c from runs where started_at>=?', d.getTime())!.c + setting(dayKey(), 0) }
export const overLimit = (held = 0) => dayLimit() > 0 && automaticToday() + held >= dayLimit()

// ---------------------------------------------------------------- dispatcher
type Live = { since: number; runId: number; taskId: number; agent: any; thread: Thread; /** Stopped because the plan ran out. */ out?: boolean; finish?: { outcome: string; summary: string; choice?: string }; made: number; said: number; timer?: NodeJS.Timeout; off: () => void }
const live = new Map<number, Live>()
export const liveRuns = () => [...live.values()].map(l => ({ run: l.runId, task: l.taskId, agent: l.agent.id, thread: l.thread.id, since: l.since }))
/** What a run costs is known when it ends. Until then it counts with what this agent's runs cost on average, or with what it has cost so far if that is more. Not with its whole budget: that is a brake for one that goes wrong, and one large budget would keep everybody else from starting. */
const USUAL = 5
const usual = (a: any) => Math.min(a.run_budget || Infinity, one<{ c: number | null }>('select avg(cost) c from (select cost from runs where agent_id=? and ended_at is not null and cost>0 order by id desc limit 20)', a.id)!.c ?? USUAL)
const held = (runs: Live[]) => runs.reduce((n, l) => n + Math.max(usual(l.agent), l.thread.live), 0)
let busy = false, again = false
export async function dispatch() {
  if (busy) { again = true; return }
  busy = true
  try {
    do { again = false; await round() } while (again)
  } finally { busy = false }
}
/** One long conversation and the log are written by one hand. Everything else runs side by side, each task in a session of its own. */
const atOnce = (a: any) => a.context === 'continuous' || a.duty === 'journal' ? 1 : a.max_parallel || Infinity
const money = (n: number) => `$${n.toFixed(2)}`
const spoken = (spent: number, runs: Live[]) => `${money(spent)} is spent${runs.length ? `, and about ${money(held(runs))} is set aside for what is under way` : ''}`
/** Why a task that is up next does not start now, in words for the captain. Nothing if it may. The dispatcher goes by this too, so what the board says is what holds it. */
export function heldBack(t: any): string | undefined {
  const runs = [...live.values()], a = one('select * from agents where id=?', t.agent_id)
  if (!a || a.archived) return 'Its agent is gone.'
  if (!isOpen(t.project)) return 'Its project is closed.'
  if (own(t.project, 'paused', false)) return 'The crew is paused.'
  if (!a.enabled) return `${a.name} is off duty.`
  if (t.not_before > Date.now()) return `It starts ${new Date(t.not_before).toLocaleString('en-GB', { timeZone: config.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} at the latest.`
  const before = t.depends.length ? all<{ id: number }>(`select id from tasks where id in (${t.depends.map(Number).join(',')}) and status not in ('done','canceled')`) : []
  if (before.length) return `It waits for ${before.map(x => tag(x.id)).join(', ')}.`
  // Started again while its last run is still stopping: that one ends first.
  if (runs.some(l => l.taskId === t.id)) return 'Its last run is still stopping.'
  const mine = runs.filter(l => l.agent.id === a.id), most = atOnce(a)
  if (mine.length >= most) return `${a.context === 'continuous' ? `${a.name} keeps one long conversation, which takes one task at a time` : a.duty === 'journal' ? 'The log is written by one hand' : `${a.name} is set to ${most} at once`}. Under way: ${mine.map(l => `${tag(l.taskId)}${l.thread.state === 'waiting' ? ' (waits for you)' : ''}`).join(', ')}.`
  const { use, stop } = route(chosen(a.backend), true)
  if (!use) return stop?.why ?? 'What pays for it cannot be used now.'
  const spent = spentToday(a.id)
  if (a.day_budget > 0 && spent + held(mine) >= a.day_budget) return `${a.name} may spend ${money(a.day_budget)} a day: ${spoken(spent, mine)}.`
  // A run that waits for the captain does not hold up the others.
  const { crew, max } = capacity()
  if (runs.filter(l => l.thread.state !== 'waiting').length >= crew) return `The crew takes ${crew} at once.`
  if (!hasRoom()) return lowMemory() ? 'The server is short of memory.' : `All ${max} sessions are busy, yours included.`
  if (overLimit(held(runs))) return `Automatic work may cost ${money(dayLimit())} a day: ${spoken(automaticToday(), runs)}.`
}
async function round() {
  for (const t of tasks(`t.status='ready' and t.agent_id is not null and t.not_before<=?`, Date.now())) if (!heldBack(t)) await begin(t, agentOut(one('select * from agents where id=?', t.agent_id)))
}
/** Tasks as the board shows them: those that are up next say what they wait for. */
export const withHeld = <T extends Record<string, any>>(t: T) => ({ ...t, held: t.status === 'ready' && t.agent_id ? heldBack(t) ?? '' : '' })
const git = (cwd: string, ...args: string[]) => new Promise<string>((ok, no) => execFile('git', ['-C', cwd, ...args], { timeout: 60_000 }, (e, out, err) => e ? no(new Error(err.trim() || e.message)) : ok(out.trim())))
async function workdir(t: any, a: any) {
  const cwd = t.cwd || a.cwd
  if (!a.worktree) return cwd
  if (t.worktree && existsSync(t.worktree)) return t.worktree
  const dir = join(config.worktrees, tag(t.id))
  mkdirSync(config.worktrees, { recursive: true, mode: 0o700 })
  await git(cwd, 'worktree', 'add', '-b', `crew/${tag(t.id).toLowerCase()}`, dir)
  update('tasks', 'id', t.id, { worktree: dir })
  return dir
}
/** A follow-up goes on in the conversation the work was done in, unless something else is under way there. */
const atRest = (id: string) => { try { return !externalOf(id) && ['ready', 'rest'].includes(thread(id).state) && ![...live.values()].some(l => l.thread.id === id) } catch { return false } }
const CUT_OFF = ' restarted during this run.'
/** The sessions that handed over to the next one, since the task last started anew. Together they are one run where money is concerned. So is one that waited for a plan. */
const chain = (id: number) => all(`select cost, outcome from runs where task_id=? and outcome in ('handover','waiting') and id>coalesce((select max(id) from runs where task_id=? and ended_at is not null and outcome not in ('handover','waiting')),0)`, id, id)
const costOf = (runs: { cost?: number }[]) => runs.reduce((n, r) => n + (r.cost ?? 0), 0)
/** Whether a task can go on in a session: it keeps its program for life, and with Codex its tools as well. */
const goesOn = (id: string, to: Program) => { try { const th = thread(id), has = th.driver.toolsOf?.(id); return th.backend === to && (!has || ['finish_task', 'review_task'].every(n => has.includes(n))) } catch { return false } }
async function begin(t: any, a: any) {
  const own = a, program = programOf(a), pays = chosen(a.backend)
  // Asked for by somebody with fewer rights: it runs with theirs.
  if (t.cap) a = { ...a, ...lesser(a, JSON.parse(t.cap)), context: 'fresh' }
  const runId = insert('runs', { task_id: t.id, agent_id: a.id, backend: route(pays, true).use ?? pays, reason: t.created_by, started_at: Date.now() })
  setStatus(t.id, 'running')
  try {
    if (program === 'codex') unfit(own, a.project)
    const cwd = await workdir(t, a)
    const last = one('select thread_id, agent_id, outcome, verdict, error from runs where task_id=? and thread_id is not null order by id desc limit 1', t.id)
    const wanted = last?.outcome === 'handover' ? undefined : last && ((last.outcome === 'waiting' && last.agent_id === a.id) || last.verdict === 'rejected' || last.error?.endsWith(CUT_OFF) || (a.context === 'continuous' && t.iteration > 0) || (t.session === 'continue' && last.agent_id === a.id && atRest(last.thread_id))) ? last.thread_id : !last && t.resume && atRest(t.resume) ? t.resume : a.context === 'continuous' && !last ? a.thread_id : undefined
    const back = wanted && goesOn(wanted, program) ? wanted : undefined, left = back ? undefined : wanted
    const props = { project: t.project, agentId: a.id, taskId: t.id, append: standing(a), budget: a.run_budget ? Math.max(0.01, a.run_budget - costOf(chain(t.id))) : undefined, allow: a.allow }
    let th: Thread | undefined
    if (back) {
      try {
        th = thread(back); await th.close(); const { project: home, ...rest } = props; Object.assign(th, rest, { home, pays }); run('update threads set pays=? where id=?', pays, th.id)
        await th.send(assignment(t, a, cwd)); run('update threads set task_id=? where id=?', t.id, th.id)
      } catch { th = undefined }
    }
    th ??= await startThread({ backend: pays, cwd, prompt: assignment(t, a, cwd, left), title: `${tag(t.id)} ${t.title}${t.sessions ? ` (${t.sessions + 1})` : ''}`, model: a.model, effort: a.effort, mode: a.mode, ...props })
    update('runs', 'id', runId, { thread_id: th.id, backend: th.used }); update('agents', 'id', a.id, { thread_id: th.id })
    watchRun(t, a, th, runId)
  } catch (e: any) {
    const { use, stop } = route(pays, true)
    if (!use && stop) {
      // The last of the month went to another in this very moment. Nobody failed.
      update('runs', 'id', runId, { status: 'stopped', ended_at: Date.now(), outcome: 'waiting' })
      update('tasks', 'id', t.id, { status: 'ready', not_before: stop.until, updated_at: Date.now() }); goLater(stop.until); return changed('runs', 'tasks')
    }
    update('runs', 'id', runId, { status: 'failed', ended_at: Date.now(), outcome: 'failed', error: String(e.message ?? e) })
    comment(t.id, 'figment', `Could not start: ${e.message ?? e}`)
    setStatus(t.id, 'blocked')
    emit('run.failed', `${tag(t.id)} could not start`, { ...facts(t), run: runId, error: String(e.message ?? e) }, a.id)
  }
}
// A reply can arrive long after the previous turn ended, including from the session queue.
// Only the task's current session can reopen it. Forks and side chats inherit its ids too.
function continuation(th: Thread) {
  if (!th.taskId || !th.agentId || runOf(th)) return
  const t = tasks('t.id=?', th.taskId)[0]
  if (!t || t.kind !== 'task' || t.agent_id !== th.agentId || t.project !== th.project || t.thread_id !== th.id || !['blocked', 'review', 'done'].includes(t.status)) return
  const a = agentById(th.agentId)
  if (a.archived || a.project !== t.project) return
  return { t, a: t.cap ? { ...a, ...lesser(a, JSON.parse(t.cap)) } : a }
}
function watchRun(t: any, a: any, th: Thread, runId: number) {
  const onTurn = (r: TurnResult) => ended(l, r)
  const l: Live = { since: Date.now(), runId, taskId: t.id, agent: a, thread: th, made: 0, said: 0, off: () => th.off('turn', onTurn) }
  th.on('turn', onTurn)
  if (a.timeout_min > 0) {
    // Only its own time counts, not how long it stood still for the captain.
    let worked = 0, at = Date.now()
    l.timer = setInterval(() => {
      const n = Date.now(); if (th.state !== 'waiting') worked += n - at; at = n
      if (worked < a.timeout_min * 60_000) return
      clearInterval(l.timer); l.finish = { outcome: 'failed', summary: `Stopped after ${a.timeout_min} minutes, the agent's time limit.` }; void th.stop()
    }, 1000)
  }
  live.set(runId, l); brake()
  emit('run.started', `${a.name} started ${tag(t.id)} ${t.title}`, { ...facts(t), run: runId, thread: th.id }, a.id)
  changed('runs')
}
function ended(l: Live, r: TurnResult) {
  run('update runs set cost=cost+?, turns=turns+?, tokens_in=tokens_in+?, tokens_out=tokens_out+? where id=?', r.cost, r.turns, r.tokensIn, r.tokensOut, l.runId)
  changed('runs')
  // Work it left running in the background will wake the thread again.
  if (r.ok && !l.finish && r.background > 0) return
  live.delete(l.runId); clearInterval(l.timer); l.off()
  const t = taskById(l.taskId), a = agentById(l.agent.id)
  const waited = !l.finish && !r.ok && (l.out || r.reason === 'limit')
  if (l.finish?.choice) update('runs', 'id', l.runId, { choice: l.finish.choice })
  const outcome = l.finish?.outcome ?? (r.ok ? 'done' : r.interrupted ? 'stopped' : 'failed')
  const summary = l.finish?.summary ?? r.text.slice(0, 4000)
  update('runs', 'id', l.runId, { status: outcome === 'failed' ? 'failed' : outcome === 'stopped' ? 'stopped' : 'succeeded', ended_at: Date.now(), outcome, summary, error: r.ok ? '' : r.error })
  // Let the final words reach the transcript, then free the slot.
  setTimeout(() => { if (l.thread.state === 'ready' && ![...live.values()].some(x => x.thread === l.thread)) void l.thread.close(); void dispatch() }, 1500)
  if (waited) return waits(l, t, a, r)
  // Only the last run moves the task; an earlier one may end late. What the last run hands in counts even if the task was marked as blocked meanwhile.
  if (outcome === 'handover') {
    if (t.last_run === l.runId && t.status === 'running') {
      if (a.run_budget > 0 && costOf(chain(t.id)) >= a.run_budget) { comment(t.id, 'figment', `Its sessions together reached the limit of $${a.run_budget} for a run.`); setStatus(t.id, 'blocked') } else setStatus(t.id, 'ready')
    }
    emit('run.handed_over', `${a.name} goes on with ${tag(t.id)} ${t.title} in a new session`, { ...facts(taskById(t.id)), run: l.runId, thread: l.thread.id }, a.id)
    return changed('runs', 'tasks')
  }
  if (t.last_run === l.runId && (t.status === 'running' || (t.status === 'blocked' && l.finish && outcome !== 'stopped'))) {
    if (outcome === 'failed' || outcome === 'blocked' || outcome === 'stopped') {
      if (r.error && !l.finish) comment(t.id, 'figment', `The run ended with an error: ${r.error}`)
      setStatus(t.id, t.kind === 'review' ? 'canceled' : 'blocked')
      if (t.kind === 'review') handBack(t)
    } else if (outcome === 'again' && t.iteration + 1 < t.loop_max) setStatus(t.id, 'ready', { iteration: t.iteration + 1, not_before: Date.now() + t.loop_delay * 60_000 })
    else {
      const iteration = t.iteration + (t.loop_max ? 1 : 0)
      if (outcome === 'again') comment(t.id, 'figment', `Reached its limit of ${t.loop_max} rounds before the stop condition was met.`)
      const review = t.review || a.review, lead = review === 'lead' && a.reports_to && t.kind === 'task' ? one('select * from agents where id=? and enabled=1 and archived=0', a.reports_to) : undefined
      if (t.kind !== 'task' || review === 'none') { setStatus(t.id, 'done', { iteration }); if (t.kind === 'review') handBack(t) }
      else {
        if (lead) createTask({ title: `Review ${tag(t.id)}: ${t.title}`, agent_id: lead.id, cwd: t.worktree || t.cwd || a.cwd, priority: t.priority, acceptance: 'review_task was called with a verdict, a score and a reason.',
          brief: `${a.name} handed in ${tag(t.id)}. Check the work itself against the acceptance criteria, not only the summary. Then call review_task for ${tag(t.id)}.\n\n## The task\n${t.brief || t.title}\n\n## Done when\n${t.acceptance || 'No criteria were given; judge whether the brief is fully met.'}\n\n## What ${a.name} says\n${summary}` }, a.name, { kind: 'review', subject_id: t.id, depth: t.depth, project: t.project })
        setStatus(t.id, 'review', { iteration })
      }
    }
  }
  const failed = outcome === 'failed'
  emit(failed ? 'run.failed' : 'run.finished', `${a.name} ${failed ? 'failed' : outcome === 'stopped' ? 'was stopped on' : outcome === 'blocked' ? 'is blocked on' : 'finished'} ${tag(t.id)} ${t.title}`, { ...facts(taskById(t.id)), run: l.runId, thread: l.thread.id, outcome, summary: summary.slice(0, 1500), cost: one('select cost from runs where id=?', l.runId)?.cost }, a.id)
  changed('runs', 'tasks')
}
/** The plan ran out under it. That is nobody's failure: the task goes on in the same session once there is a new one. */
function waits(l: Live, t: any, a: any, r: TurnResult) {
  const b = l.thread.used; if (r.reason === 'limit' && !isPaid(b) && !stopped(b)) ranOut(b)
  const { use, stop } = route(chosen(a.backend), true), until = use ? Date.now() : stop!.until, why = (stopped(b) ?? stop)?.why ?? `The ${PROGRAM[l.thread.backend]} plan ran out.`, plan = !isPaid(b) && stopped(b)?.kind !== 'cap', at = new Date(until).toLocaleString('en-GB', { timeZone: config.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  update('runs', 'id', l.runId, { status: 'stopped', outcome: 'waiting', summary: '', error: '' })
  if (t.last_run === l.runId && t.status === 'running') {
    const rest = 'Go on where you stopped, and check first what is already done.'
    comment(t.id, 'figment', use && use !== b ? `${why} The task goes on with the ${NAME[use]}${isPaid(use) ? ', billed by token' : ''}, as was allowed under Settings. ${rest}` : plan ? `The ${PROGRAM[l.thread.backend]} plan ran out during this run, so the task waited for it, until ${at} at the latest. ${rest}` : `${why} So the task waited. ${rest}`)
    update('tasks', 'id', t.id, { status: 'ready', not_before: until, updated_at: Date.now() })
    goLater(until)
  }
  emit('run.waiting', `${tag(t.id)} ${t.title} ${use && use !== b ? `goes on with the ${NAME[use]}` : plan ? `waits for the ${PROGRAM[l.thread.backend]} plan` : `waits for the ${NAME[b]}`}`, { ...facts(taskById(t.id)), run: l.runId, thread: l.thread.id, until }, a.id)
  changed('runs', 'tasks')
}
const goLater = (until: number) => { if (until - Date.now() < 2 ** 31) setTimeout(() => void dispatch(), Math.max(0, until - Date.now()) + 50).unref() }
/** Codex goes on with bought credits once a plan is used up. The crew does not, unless the captain said so. One that waits for the captain is stopped when it goes on. */
function brake() {
  if (![...live.values()].some(l => l.thread.used === 'codex') || !outUntil('codex')) return
  for (const l of live.values()) if (l.thread.used === 'codex' && l.thread.state === 'running' && !l.finish && !l.out) { l.out = true; void l.thread.stop() }
}
/** Tasks that wait for a plan may start at once. The dispatcher still looks at the plan. */
function goAgain(where: string) { run(`update tasks set not_before=0 where status='ready' and ${where} and (select outcome from runs r where r.task_id=tasks.id order by r.id desc limit 1)='waiting'`) }
/** The agents that a way to pay was chosen for, by themselves or by the default. */
const on = (b: Backend) => `(case backend when '' then '${standard()}' else backend end)='${b}'`
export function tryPlan(b: Backend) { mend(b); paysAgain() }
/** Something about the ways to pay changed, so what waited for one may go on. */
export function paysAgain() { goAgain('1=1'); changed('tasks', 'account'); void dispatch() }
/** The ways to pay that cannot go on, for a crew that uses them. A key is told of in any case: the captain's own sessions stand still as well. */
export const plansOut = (project: string) => BACKENDS.flatMap(b => {
  const stop = stopped(b); if (!stop || !['limit', 'cap', 'broken'].includes(stop.kind) || (!isPaid(b) && !one(`select 1 from agents where project=? and archived=0 and enabled=1 and ${on(b)}`, project))) return []
  const next = route(b, true).use
  return [{ backend: b, name: NAME[b], kind: stop.kind, why: stop.why, next: next ? NAME[next] : '', until: stop.until, credits: b === 'codex' && usesCredits(), tasks: one<{ n: number }>(`select count(*) n from tasks where project=? and status='ready' and agent_id in (select id from agents where archived=0 and enabled=1 and ${on(b)})`, project)!.n }]
})
/** A lead that finished without a verdict leaves the decision to the person. */
function handBack(t: any) { const s = t.subject_id && tasks('t.id=?', t.subject_id)[0]; if (s && s.status === 'review') { comment(s.id, 'figment', 'The lead gave no verdict, so this needs your review.'); moved(s) } }
async function stopRun(runId: number, _to: string) {
  const l = live.get(runId); if (!l) return
  l.finish = { outcome: 'stopped', summary: 'Stopped by the person.' }
  await l.thread.stop()
  // Between two turns, waiting for work in the background, it has no turn whose end would end the run.
  if (live.get(runId) === l) await l.thread.close()
  if (live.get(runId) === l) ended(l, { ok: false, text: '', error: '', cost: 0, turns: 0, tokensIn: 0, tokensOut: 0, background: 0, interrupted: true })
}
export function setPaused(project: string, p: boolean) { setOwn(project, 'paused', p); changed('settings'); emit(p ? 'team.paused' : 'team.resumed', p ? 'The team was paused' : 'The team was resumed', { project }); if (!p) void dispatch() }

// ---------------------------------------------------------------- tools
const ok = (v: unknown) => ({ content: [{ type: 'text' as const, text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }] })
const no = (e: any) => ({ content: [{ type: 'text' as const, text: e?.message ?? String(e) }], isError: true })
const taskId = z.union([z.number(), z.string()]).describe('Task number, such as 12 or "T-12"')
const num = (v: number | string) => { const n = Number(String(v).replace(/^T-/i, '')); if (!Number.isInteger(n)) throw new Problem(`"${v}" is not a task number.`); return n }
const brief = (t: any) => ({ id: tag(t.id), title: t.title, status: t.status, agent: t.agent_id, priority: t.priority, parent: t.parent_id ? tag(t.parent_id) : undefined, waits_for: t.depends.length ? t.depends.map(tag) : undefined, not_started: t.held || undefined })
const findAgent = (project: string, v?: string) => { if (!v) return undefined; const a = agents(project).find(x => x.id === v || x.name.toLowerCase() === v.toLowerCase()); if (!a) throw new Problem(`No agent is called "${v}". Use team_overview to see them.`); return a }

/** Wraps what a tool does, so that a problem reaches Claude as an answer. */
export const guard = <A,>(f: (a: A) => unknown) => async (a: A) => { try { return ok(await f(a)) } catch (e) { return no(e) } }
const runOf = (t: Thread) => [...live.values()].find(l => l.thread.id === t.id)
/** Who uses a tool, and how many automatic steps away from a person what follows from it is. */
export function callerOf(t: Thread) {
  const l = runOf(t), a = t.agentId ? one('select name from agents where id=?', t.agentId) : undefined
  return { id: t.agentId ?? null, name: (a?.name ?? 'a session') as string, task: l?.taskId ?? null, depth: l ? taskById(l.taskId).depth + 1 : (t.chain ?? -1) + 1, mode: t.mode, allow: t.allow, backend: t.backend, count: () => l ? ++l.said : ++t.made }
}
const HANDOVERS = 10
/** Ends the session of a task, but not the task: it goes on in a new one that knows only `text`. */
export function handOver(t: Thread, text: string) {
  const l = runOf(t)
  if (!l || l.finish) throw new Problem('No task is under way here.')
  if (text.trim().length < 40) throw new Problem('The next session knows nothing of this one. Write down what is done, what is left and where things are.')
  if (chain(l.taskId).filter(r => r.outcome === 'handover').length >= HANDOVERS) throw new Problem(`This task already went through ${HANDOVERS} handovers. Finish it here, or hand it in as blocked.`)
  l.finish = { outcome: 'handover', summary: text.trim().slice(0, 12_000) }
}
/** Reaches an agent in the middle of its work. False if it is not at work, or already handing in. */
export function tellAtWork(agentId: string, text: string) {
  const l = [...live.values()].find(l => l.agent.id === agentId && !l.finish && l.thread.state === 'running')
  if (l) void l.thread.send(text, [], 'steer').catch(() => {})
  return !!l
}
export function fileReport(r: { title: string; body: string; kind?: string; metrics?: any[]; run_id?: number; task_id?: number; agent_id?: string; project: string }, by: string, depth: number, source: string) {
  const id = insert('reports', { ...r, kind: r.kind ?? 'report', metrics: r.metrics ?? [], created_at: Date.now() })
  emit('report.filed', `${by} filed “${r.title}”`, { report: id, title: r.title, kind: r.kind ?? 'report', task: r.task_id, agent: r.agent_id, agent_name: r.agent_id && by, project: r.project, depth }, source)
  changed('reports'); return id
}
function crewTools(t: Thread) {
  const me = () => t.agentId ? one('select * from agents where id=?', t.agentId) : undefined
  const mine = () => runOf(t), author = () => callerOf(t).name
  /** A crew sees the work of its own project only. */
  const here = (v: number | string) => { const n = num(v); if (taskById(n).project !== t.project) throw new Problem(`${tag(n)} belongs to another project.`, 404); return n }
  const base: any[] = [
    tool('team_overview', 'Lists the agents with their roles and goals, and how much open work each has.', {}, guard(() => ({ project: projectById(t.project).name, mission: own(t.project, 'mission', ''), agents: agents(t.project).map(a => ({ id: a.id, name: a.name, role: a.role, goal: a.goal, reports_to: a.reports_to, enabled: a.enabled, open_tasks: one(`select count(*) n from tasks where agent_id=? and status in ('ready','running')`, a.id)?.n })) }))),
    tool('list_tasks', 'Lists tasks on the board.', { status: z.enum(STATUSES).optional(), agent: z.string().optional().describe('Agent name or id') }, guard(a => tasks(`t.project=? and t.kind='task' and (? is null or t.status=?) and (? is null or t.agent_id=?)`, t.project, a.status ?? null, a.status ?? null, findAgent(t.project, a.agent)?.id ?? null, findAgent(t.project, a.agent)?.id ?? null).slice(0, 100).map(withHeld).map(brief))),
    tool('get_task', 'Reads one task in full, with its comments and runs.', { task: taskId }, guard(a => { const p = taskPage(here(a.task)); return { ...brief(p), brief: p.brief, acceptance: p.acceptance, comments: p.commentList.map((c: any) => `${c.author}: ${c.body}`), runs: p.runList.map((r: any) => ({ outcome: r.outcome, summary: r.summary, verdict: r.verdict, score: r.score })), reports: p.reportList.map(({ id, title, kind, created_at }: ReportSummary) => ({ id, title, kind, created_at })) } })),
    tool('create_task', 'Puts a task on the board. With an agent it starts as soon as that agent is free; without one it waits in the inbox for the person to assign.', {
      title: z.string(), brief: z.string().describe('Everything the agent needs: context, files, constraints. It sees nothing of this conversation.'), acceptance: z.string().describe('How to tell that it is done'),
      agent: z.string().optional().describe('Agent name or id'), priority: z.number().int().min(0).max(4).optional().describe('0 is most urgent, 2 is normal'), waits_for: z.array(taskId).optional(),
    }, guard(a => {
      const l = mine(), from = l ? taskById(l.taskId) : undefined
      if ((l ? ++l.made : ++t.made) > TASKS_PER_RUN) throw new Problem(`${TASKS_PER_RUN} tasks were already created here. Ask the person before adding more.`)
      const depth = from ? from.depth + 1 : (t.chain ?? -1) + 1
      const assignee = findAgent(t.project, a.agent)
      // A chain of agents creating work for agents stops here and waits for the person.
      const tooDeep = depth > MAX_DEPTH, tooMuch = !!assignee && outranks(assignee, t)
      const cause = l ? `task:${l.taskId}` : '', way = assignee && !tooMuch ? circling(`agent:${assignee.id}`, cause, tooDeep) : undefined
      const n = createTask({ title: a.title, brief: a.brief, acceptance: a.acceptance, agent_id: assignee?.id, priority: a.priority ?? 2, depends: (a.waits_for ?? []).map(here), status: tooDeep || tooMuch || way ? 'inbox' : undefined, parent_id: from?.kind === 'task' ? from.id : undefined }, author(), { depth, cause, project: t.project })
      if (way) return `Created ${tag(n.id)}, but it was not started: this work goes round in a circle (${wayOf(way)}). ${askAbout(n, way, me())} was asked to step in. Do not hand it out again in another way.`
      return `Created ${tag(n.id)}${tooDeep ? '. It waits in the inbox, because it is too many hand-offs away from a person.' : tooMuch ? `. It waits in the inbox: ${assignee!.name} may do more without asking than you may, so the person has to start it.` : n.status === 'ready' ? `, assigned to ${assignee!.name}.` : ' in the inbox.'}`
    })),
    tool('comment', 'Adds a comment to a task.', { task: taskId, body: z.string() }, guard(a => { comment(here(a.task), author(), a.body); return 'Added.' })),
    tool('file_report', 'Files a report for the person to read. Lead with the conclusion. Markdown, with tables where they help.', {
      title: z.string(), body: z.string(), kind: z.enum(['report', 'finding', 'plan', 'review', 'incident']).optional(),
      metrics: z.array(z.object({ name: z.string(), value: z.number(), unit: z.string().optional() })).optional().describe('Headline numbers, shown as tiles'),
    }, guard(a => {
      const l = mine()
      return `Filed as report ${fileReport({ ...a, run_id: l?.runId, task_id: t.taskId, agent_id: t.agentId, project: t.project }, t.agentId ? author() : 'A session', l ? taskById(l.taskId).depth : 0, t.agentId ?? t.id)}.`
    })),
    tool('wait_for_captain', 'Puts what you need from the person on their list of decisions, where they see it without opening this conversation. Call it right before you end a turn that cannot go on without them: a decision, an approval, access, something only they can do. If you could go on in this turn once they have done it, call ask_for_help instead. This does not wait; end your turn after it, and their answer comes as the next message. Not for a finished result, and not for offers of more work. During a task use AskUserQuestion or finish_task with outcome "blocked" instead.', {
      need: z.string().describe('What you need and why, with your recommendation. It must make sense without the conversation.'),
    }, guard(a => {
      const l = mine()
      if (l && !l.finish) throw new Problem('A task is under way. Ask with AskUserQuestion or ask_for_help, or hand it in with outcome "blocked".')
      if (!t.human && one('select branch from threads where id=?', t.id)?.branch === 'side') throw new Problem('This is a side chat of your own. Put it into your answer.')
      if (!a.need.trim()) throw new Problem('Say what you need.')
      t.need = a.need.trim().slice(0, 2000); return 'It is on their list once your turn ends. End your turn now.'
    })),
  ]
  base.push(...toolsForAll.flatMap(f => f(t)))
  if (!t.agentId) return base
  return [...base, ...toolsFor.flatMap(f => f(t)),
    tool('record_metric', 'Records a number that shows how you are doing against your goal, so it can be followed over time.', { name: z.string(), value: z.number(), unit: z.string().optional() }, guard(a => { insert('metrics', { agent_id: t.agentId, task_id: t.taskId, name: a.name, value: a.value, unit: a.unit ?? '', at: Date.now() }); changed('runs'); return 'Recorded.' })),
    tool('finish_task', 'Hands in your current task. Call it once, as the last thing you do.', {
      outcome: z.enum(['done', 'again', 'blocked', 'failed']).describe('done: the acceptance criteria are met. again: only for a task that runs in rounds, when another round is needed. blocked: you need something you cannot get. failed: you tried and it did not work.'),
      summary: z.string().describe('What you did, what you verified, what is left. Written for the person.'),
      choice: z.string().optional().describe('Only for a task that asks you to choose how it goes on: one of its choices'),
    }, guard(a => {
      const l = mine()
      if (!l) throw new Problem('There is no running task to finish.')
      if (l.finish?.outcome === 'handover') throw new Problem('This task already goes on in a new session. End your turn now.')
      if (a.outcome === 'again' && !taskById(l.taskId).loop_max) throw new Problem('This task does not run in rounds. Use done, blocked or failed.')
      const choices: string[] = taskById(l.taskId).choices, choice = choices.find(c => c.toLowerCase() === a.choice?.trim().toLowerCase())
      if (choices.length && a.outcome === 'done' && !choice) throw new Problem(`Set choice to one of: ${choices.join(', ')}.`)
      l.finish = { ...a, choice }; return 'Handed in. End your turn now.'
    })),
    tool('settle_loop', 'Decides about work that went round in a circle and was stopped, when you were asked to step in.', { loop: z.number().int().describe('Its number, as in your task'), go_on: z.boolean().describe('true lets the task that waits start, false gives up on it'), reason: z.string().describe('Why, and if it goes on, what has to be different this time') },
      guard(a => {
        const l = loopById(a.loop), cur = mine()
        if (!l || !cur || l.lead_task !== cur.taskId) throw new Problem('You can only settle the loop you were asked about, while it still waits.')
        if (!a.reason.trim()) throw new Problem('Give the reason.')
        settleTask(l, a.go_on, author(), a.reason); return a.go_on ? 'It goes on.' : 'It stays stopped.'
      })),
    tool('review_task', 'Accepts another agent\'s work or sends it back.', { task: taskId, verdict: z.enum(['accept', 'reject']), score: z.number().int().min(0).max(100).describe('Quality of the work: 90 or more is excellent, 70 is acceptable, below 50 is poor'), reason: z.string().describe('What was checked; for a rejection, exactly what to change') },
      guard(a => {
        const l = mine(), cur = l ? taskById(l.taskId) : undefined
        if (cur?.kind !== 'review' || cur.subject_id !== num(a.task)) throw new Problem('You can only review the task you were asked to review.')
        review(cur.subject_id, a.verdict, a.reason, author(), a.score); return a.verdict === 'accept' ? 'Accepted.' : 'Sent back.'
      })),
  ]
}

/** On the way out: a task that was handed in counts, though its last words are cut off. The others go on after the restart. */
export function leave() { for (const l of [...live.values()]) if (l.finish) ended(l, { ok: true, text: '', error: '', cost: 0, turns: 0, tokensIn: 0, tokensOut: 0, background: 0, interrupted: true }) }
export function startTeam() {
  // Once: agents took one task at a time because the form said so. Now 0 stands for as many as fit.
  if (!setting('side_by_side', false)) { run('update agents set max_parallel=0 where max_parallel=1'); setSetting('side_by_side', true) }
  // Once: work that was handed in as done, but stayed blocked because an earlier run of it ended late.
  if (!setting('late_ends', false)) {
    for (const t of tasks(`t.status='blocked' and t.kind='task'`)) {
      const [last, ...before] = all('select outcome, verdict from runs where task_id=? order by id desc', t.id)
      if (last?.outcome === 'done' && !last.verdict && before.some(r => r.outcome === 'stopped')) setStatus(t.id, 'review')
    }
    setSetting('late_ends', true)
  }
  extensions.spent = usd => setSetting(dayKey(), setting(dayKey(), 0) + usd)
  extensions.tools = crewTools
  extensions.prepareReply = th => {
    const next = continuation(th)
    if (next) Object.assign(th, { append: standing(next.a), allow: next.a.allow, budget: next.a.run_budget || undefined })
  }
  extensions.replied = th => {
    const next = continuation(th); if (!next) return
    const { t, a } = next
    const runId = insert('runs', { task_id: t.id, agent_id: a.id, thread_id: th.id, backend: th.used, reason: 'you', started_at: Date.now() })
    setStatus(t.id, 'running', { done_at: null })
    watchRun(taskById(t.id), a, th, runId)
  }
  // Runs that were under way when the service stopped go on in the same session, with their next turn.
  for (const r of all(`select * from runs where status='running'`)) {
    update('runs', 'id', r.id, { status: 'stopped', ended_at: Date.now(), outcome: 'stopped', error: `Figment${CUT_OFF}` })
    if (one('select status from tasks where id=?', r.task_id)?.status === 'running') {
      // A task that takes the service down with it must not do so again and again.
      const again = one<{ n: number }>(`select count(*) n from runs where task_id=? and error like ?`, r.task_id, `%${CUT_OFF}`)!.n < 2
      const jobs = r.thread_id ? stillRunning(r.thread_id) : []
      comment(r.task_id, 'figment', [again ? 'Figment restarted during this run. Go on where you stopped, and check first what is already done.' : 'Figment restarted during this run for the second time, so the task waits for you.',
        ...jobs.map(j => `Still running in the background: ${j.jobs.map(x => `“${x}”`).join(', ')}.`)].join(' '))
      setStatus(r.task_id, again ? 'ready' : 'blocked')
    }
  }
  setInterval(() => void dispatch(), 15_000).unref()
  bus.on('changed', (w: string[]) => { if (w.includes('threads') || w.includes('account') || w.includes('settings')) brake(); if (w.includes('threads') && !busy) void dispatch() })
  void dispatch()
}
