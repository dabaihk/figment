// What every project has without anybody setting it up. The captain can turn it off, and need not know it is there.
import { one, update } from './db.ts'
import { changed } from './bus.ts'
import { projectById, projects } from './projects.ts'
import { saveAgent } from './team.ts'
import { saveTrigger } from './triggers.ts'

const KEEPER = {
  name: 'Log keeper', role: 'Built in', duty: 'journal', icon: 'book', color: 3, goal: 'The captain can look up what happened and what mattered.',
  instructions: 'Write like a good log: plain, exact, in order of time. Say what came of the work, not how it was done. Never dress up a failure, and never guess.',
  mode: 'dontAsk', model: 'claude-sonnet-5-6', effort: 'low', review: 'none', surface: 'decisions', run_budget: 1, day_budget: 5, timeout_min: 60,
}
/** What Pip has to know in any case is in server/onboarding.ts. */
const QUARTERMASTER = {
  name: 'Pip', role: 'Quartermaster, built in', duty: 'setup', icon: 'wrench', face: 'pip', color: 5, goal: 'A project starts with the few agents it needs, and each of them knows what to do.',
  instructions: 'Be brief, friendly and plain. Prefer a small crew that works today to a complete one. Say so when something the captain asks for would not work well.',
  mode: 'default', review: 'none', surface: 'decisions', run_budget: 5, day_budget: 10, timeout_min: 60,
}
function has(project: string, duty: string) {
  if (one(`select 1 from agents where project=? and duty=? and archived=0`, project, duty)) return true
  // One that was retired, when that was possible, comes back turned off.
  const old = one(`select id from agents where project=? and duty=? order by updated_at desc`, project, duty)
  if (old) { update('agents', 'id', old.id, { archived: 0, enabled: 0 }); changed('agents') }
  return !!old
}
/** Gives a project its quartermaster, and its log keeper with an order that follows the work: no finished task, no log. */
export function buildIn(project: string) {
  const cwd = projectById(project).folder
  if (!has(project, 'journal')) {
    const k = saveAgent(undefined, { ...KEEPER, cwd }, project)
    saveTrigger(undefined, { name: 'Keep the log', kind: 'event', spec: { type: 'task.done' }, filter: { kind: 'task' }, agent_id: k.id, action: { type: 'journal' }, max_per_hour: 1 }, project)
  }
  // Comments and filters go by name, so somebody else who is called Pip keeps it.
  if (!has(project, 'setup')) saveAgent(undefined, { ...QUARTERMASTER, ...(one(`select 1 from agents where project=? and archived=0 and lower(name)='pip'`, project) ? { name: 'Quartermaster' } : {}), cwd }, project)
}
/** One project whose folder is gone must not keep the others from starting. */
export const buildInAll = () => { for (const p of projects()) try { buildIn(p.id) } catch (e: any) { console.error(`${p.name} lacks what is built in: ${e.message}`) } }
