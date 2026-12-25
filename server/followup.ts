// What the captain wants next from work that is in front of them. One step settles the card (accepts the task, approves the
// step, takes the plan off its author's hands, or marks it read) and starts a task that carries the work along.
import { existsSync } from 'node:fs'
import { all, one } from './db.ts'
import { markRead } from './attention.ts'
import { pendingAsks, Problem, thread } from './threads.ts'
import { agentById, createTask, review, taskById } from './team.ts'
import { answerStep } from './workflows.ts'

type Source = { title: string; from: string; body: string; project: string; task?: any; cwd?: string | null; plan?: boolean; settle: (to: any, next: any, note: string) => void }
const gone = () => new Problem('This is not waiting for you any more.', 409)
const name = (id?: string | null) => id ? one('select name from agents where id=?', id)?.name as string | undefined : undefined
const text = (r: any) => `### ${r.title}\n\n${r.body}`

/** `key` is that of the card on the bridge. */
function source(key: string): Source {
  const kind = key.slice(0, key.indexOf(':')), id = key.slice(kind.length + 1), read = () => markRead([key])
  if (kind === 'task') {
    const t = taskById(Number(id))
    if (!['review', 'done'].includes(t.status)) throw gone()
    // After a round of changes only the reports of the last run still hold.
    const reports = all('select title, body from reports where task_id=? and run_id=? order by id', t.id, t.last_run)
    return { title: t.title, from: name(t.agent_id) ?? 'the crew', project: t.project, task: t, body: [t.summary, ...reports.map(text)].filter(Boolean).join('\n\n'), settle: (_to, _next, note) => { if (t.status === 'review') review(t.id, 'accept', note); read() } }
  }
  if (kind === 'report') {
    const r = one('select * from reports where id=?', Number(id)); if (!r) throw new Problem('That report does not exist.', 404)
    return { title: r.title, from: name(r.agent_id) ?? 'a session', project: r.project, task: r.task_id && one('select 1 from tasks where id=?', r.task_id) ? taskById(r.task_id) : undefined, body: r.body, settle: read }
  }
  if (kind === 'ask') {
    const a = pendingAsks().find(a => a.id === id); if (!a) throw gone()
    if (a.kind !== 'plan') throw new Problem('Only a plan can be handed over. Answer this one.')
    if (!a.input.plan) throw new Problem('The plan is only in the conversation. Ask its author to write it out.')
    const t = thread(a.thread), task = t.agentId && t.taskId ? taskById(t.taskId) : undefined
    return { title: task?.title ?? t.title(), from: name(t.agentId) ?? 'a session', project: t.project, task, cwd: t.cwd, body: a.input.plan, plan: true,
      settle: (to, next) => t.answer(a.id, { decision: 'deny', message: `The plan is good. The captain gave it to ${to.name}, who carries it out as T-${next.id}. Do not carry it out yourself and do not present it again. ${task ? 'Your part is done: call finish_task with outcome "done".' : 'End your turn now.'}` }) }
  }
  if (kind === 'step') {
    const s = one('select s.*, f.name, f.project from steps s join flows f on f.id=s.flow_id where s.id=?', Number(id)); if (s?.status !== 'asking' || s.stale) throw gone()
    return { title: s.name, from: 'a workflow', project: s.project, body: s.input, settle: (_to, _next, note) => answerStep(s.id, true, note) }
  }
  if (kind === 'flow') {
    const f = one('select * from flows where id=?', Number(id)); if (!f) throw new Problem('That run does not exist.', 404)
    return { title: f.name, from: 'a workflow', project: f.project, body: f.error || f.result, settle: read }
  }
  if (kind === 'message') {
    const m = one('select * from messages where id=?', Number(id)); if (!m) throw new Problem('That message does not exist.', 404)
    return { title: `Message from ${m.author}`, from: m.author, project: m.project, body: m.body, settle: read }
  }
  throw new Problem('There is nothing to follow up on here.')
}

/** `text` is what the captain says; without it, another agent is asked to carry the work out. `note` goes to whoever did the work so far. */
export function followUp(key: string, b: { agent_id?: string; text?: string; note?: string }) {
  const s = source(key), said = String(b.text ?? '').trim(), t = s.task
  if (!b.agent_id) throw new Problem('Choose who should do it.')
  const to = agentById(b.agent_id), same = !!t && to.id === t.agent_id
  if (to.project !== s.project || to.archived || to.duty) throw new Problem(`${to.name} is not in this crew.`)
  if (same && s.plan) throw new Problem(`${to.name} wrote this plan. Approve it instead.`)
  if (same && !said) throw new Problem(`Say what ${to.name} should do next.`)
  // It goes on where the work was done, so changes nobody has committed are there.
  const tree = t?.worktree && existsSync(t.worktree) ? t.worktree : undefined, dir = tree ?? t?.cwd ?? s.cwd, cwd = dir && existsSync(dir) ? dir : undefined
  const last = same ? one('select thread_id from runs where task_id=? and agent_id=? and thread_id is not null order by id desc limit 1', t.id, to.id) : undefined
  const place = cwd ?? (t?.agent_id && agentById(t.agent_id).cwd)
  const next = createTask({
    title: said ? said.split('\n')[0].slice(0, 120) : `Carry out: ${s.title}`, agent_id: to.id, priority: t?.priority ?? 2, parent_id: t?.id, cwd,
    brief: `${said || 'Carry out what is described below.'}\n\n## What this follows\n${t ? `T-${t.id}, “${t.title}”` : `“${s.title}”`}, from ${s.from}.${place ? ` The work was done in ${place}.` : ''} The captain has read it and passes it on to you.\n\n## ${s.plan ? 'The plan' : 'What came of it'}\n${s.body || 'Nothing was written down.'}`,
  }, 'you', { project: s.project, worktree: tree, resume: last?.thread_id })
  s.settle(to, next, String(b.note ?? ''))
  return next
}
