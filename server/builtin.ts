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
/** Gives a project its log keeper, with an order that follows the work: no finished task, no log. */
export function buildIn(project: string) {
  if (one(`select 1 from agents where project=? and duty='journal' and archived=0`, project)) return
  // One that was retired, when that was possible, comes back turned off.
  const old = one(`select id from agents where project=? and duty='journal' order by updated_at desc`, project)
  if (old) { update('agents', 'id', old.id, { archived: 0, enabled: 0 }); changed('agents'); return }
  const k = saveAgent(undefined, { ...KEEPER, cwd: projectById(project).folder }, project)
  saveTrigger(undefined, { name: 'Keep the log', kind: 'event', spec: { type: 'task.done' }, filter: { kind: 'task' }, agent_id: k.id, action: { type: 'journal' }, max_per_hour: 1 }, project)
}
/** One project whose folder is gone must not keep the others from starting. */
export const buildInAll = () => { for (const p of projects()) try { buildIn(p.id) } catch (e: any) { console.error(`${p.name} has no log keeper: ${e.message}`) } }
