// Pip on the bridge: one conversation that goes on, and what Pip notices about the crew. Noticing follows plain rules and uses no
// model, so it costs nothing. Whatever comes of it is a proposal, as with every agent.
import { all, one } from './db.ts'
import { pip } from './onboarding.ts'
import { own, projectById } from './projects.ts'
import { agentById, agents, outranks } from './team.ts'
import { externalOf, Problem, startThread, thread } from './threads.ts'
import { workflows } from './workflows.ts'

/** What Pip noticed. `ask` is what the captain says to Pip to have it dealt with. */
export type Note = { key: string; text: string; ask: string }
const names = (of: string[]) => of.length > 1 ? `${of.slice(0, -1).join(', ')} and ${of.at(-1)}` : of[0]
const DAY = 86_400_000, STALE = DAY, CROWD = 4

export function notes(project: string): Note[] {
  const crew = agents(project), on = crew.filter(a => a.enabled), out: Note[] = [], add = (key: string, text: string, ask: string) => out.push({ key, text, ask })
  if (!crew.length) return []
  for (const w of workflows(project)) if (w.problems.length) add(`flow:${w.id}:${w.problems[0].text}`, `The workflow “${w.name}” cannot start. ${w.problems[0].text}`, `The workflow “${w.name}” cannot start: ${w.problems[0].text} Propose how to repair it.`)
  for (const a of on) {
    const last = all(`select outcome from runs where agent_id=? and ended_at>? and outcome is not null order by id desc limit 5`, a.id, Date.now() - 7 * DAY), bad = last.filter(r => ['failed', 'blocked'].includes(r.outcome)).length
    if (bad >= 3) add(`trouble:${a.id}`, `${a.name} failed or got stuck in ${bad} of the last ${last.length} runs.`, `${a.name} failed or got stuck in ${bad} of the last ${last.length} runs. Look at those tasks, find out why, and propose what to change in the setup, if that is the cause.`)
    const lead = crew.find(x => x.id === a.reports_to)
    if (lead && !lead.enabled) add(`lead-off:${a.id}:${lead.id}`, `${a.name} reports to ${lead.name}, who is off duty.`, `${a.name} reports to ${lead.name}, who is off duty. Propose who should lead ${a.name} instead.`)
  }
  for (const lead of on) {
    const above = on.filter(a => a.reports_to === lead.id && outranks(a, lead)).map(a => a.name)
    if (above.length) add(`rights:${lead.id}:${above.join()}`, `${lead.name} leads ${names(above)}, who may do more without asking. Tasks ${lead.name} gives them wait for you to start them.`, `${lead.name} leads ${names(above)}, who may do more without asking than ${lead.name}, so tasks ${lead.name} gives them wait in the inbox. Explain my choices and what each one risks, then propose the one I choose.`)
  }
  if (on.length >= CROWD && on.every(a => !a.reports_to)) add(`flat:${on.length}`, `All ${on.length} agents report to you, and nobody leads.`, `All ${on.length} agents report to me. Propose who should report to whom, and who checks whose work.`)
  if (!own(project, 'mission', '')) add('mission', 'The crew has no mission yet, so nobody knows what all of this is for.', 'The crew has no mission yet. Read what is in the project folder, ask me what you need to know, and propose one.')
  return out
}

/** The conversation that goes on. A new one begins after a day, or when this one has used up its budget: Pip reads the setup afresh anyway, and a long history costs more than it helps. */
function current(project: string, a: any) {
  const r = one(`select id, title, active_at, needs from threads where agent_id=? and project=? and archived=0 and parent_id is null and task_id is null order by active_at desc, rowid desc limit 1`, a.id, project)
  if (!r) return
  const t = thread(r.id), busy = ['starting', 'running', 'waiting'].includes(t.state)
  return { t, row: r, goesOn: busy || (Date.now() - r.active_at < STALE && !externalOf(r.id) && !(a.run_budget && t.spent >= a.run_budget * 0.8)) }
}
const theirs = (project: string) => { const id = pip(project); if (!id) throw new Problem('This project has no quartermaster.', 404); return agentById(id) }

export function bridge(project: string) {
  const a = theirs(project), c = current(project, a)
  let talk = null
  if (c?.goesOn) {
    c.t.load()
    const items = c.t.items.list.filter(i => !i.parent), from = items.findLastIndex(i => i.kind === 'user')
    talk = { id: c.row.id, state: c.t.state, asks: c.t.publicAsks().length, said: (items[from]?.text ?? '').slice(0, 300), reply: (items.slice(from + 1).findLast(i => i.kind === 'text' && !i.live)?.text ?? '').slice(0, 4000) }
  }
  return { agent: a, talk, notes: notes(project), proposals: all(`select id, title from proposals where project=? and agent_id=? and status='open' order by id desc`, project, a.id) }
}
/** The captain says something to Pip. `fresh` begins a new conversation. */
export async function tell(project: string, b: any) {
  const text = String(b.text ?? '').trim().slice(0, 8000), a = theirs(project)
  if (!text) throw new Problem('Write a message first.')
  if (!a.enabled) throw new Problem(`${a.name} is off duty. Turn them on first.`, 409)
  const c = b.fresh ? undefined : current(project, a)
  if (c?.goesOn) { await c.t.send(text, [], 'queue', { human: true }); return { id: c.row.id } }
  const t = await startThread({ project, cwd: projectById(project).folder, prompt: text, agentId: a.id, model: a.model, effort: a.effort, mode: a.mode, budget: a.run_budget || undefined, allow: a.allow, human: true })
  return { id: t.id }
}
