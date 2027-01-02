// Tasks and sessions side by side, and what holds them back: the captain's numbers, budgets, memory.
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { boot, check, failures } from './harness.ts'
const home = mkdtempSync('/tmp/figment-parallel-')
let s = await boot(18900, home)
const { work } = s, api = (m: string, p: string, b?: any) => s.api(m, p, b), until = <T,>(w: string, f: () => Promise<T | undefined | false>, ms?: number) => s.until(w, f, ms)
const state = () => api('GET', '/api/state'), mk = (name: string, more = {}) => api('POST', '/api/agents', { name, role: 'Engineer', cwd: work, review: 'none', ...more })
const task = (title: string, agent: any, brief = 'It takes a while.') => api('POST', '/api/tasks', { title, brief, agent_id: agent.id }), get = async (t: any) => (await api('GET', `/api/tasks/${t.id}`))
const done = (ts: any[]) => until('the tasks to end', async () => (await Promise.all(ts.map(get))).every(t => t.status === 'done'), 60_000)
/** The most runs under way at one moment, from their times. */
const most = async (ts: any[]) => { const runs = (await Promise.all(ts.map(get))).flatMap(t => t.runList); return Math.max(...runs.map(r => runs.filter(o => o.started_at <= r.started_at && (o.ended_at ?? Infinity) > r.started_at).length)) }
try {
  const st = await state(); check('the machine decides how many, and two places are kept for the captain', st.slots.max >= 6 && st.slots.crew === st.slots.max - 2, st.slots)
  // one agent, five tasks
  const ann = await mk('Ann'); check('a new agent takes as many as fit', ann.max_parallel === 0)
  const held = async (t: any) => (await get(t)).held as string
  const five = await Promise.all([1, 2, 3, 4].map(i => task(`Part ${i}`, ann))); await until('four at once', async () => (await state()).live.length === 4)
  const live = (await state()).live; check('one agent works on four tasks at once, each in a session of its own', new Set(live.map((l: any) => l.thread)).size === 4 && live.every((l: any) => l.agent === ann.id && l.since > 0), live)
  check('its mood says how many', /and 3 more$/.test((await api('GET', '/api/moods'))[ann.id].why))
  const mine = await api('POST', '/api/threads', { prompt: 'Hello meanwhile', cwd: work }), w = await s.watch(mine.id); await until('my own session', async () => w.list().some((i: any) => i.kind === 'result')); check('a session of my own runs beside them', (await state()).live.length > 0); w.close()
  await done(five); check('all of them end, none is mixed up with another', (await Promise.all(five.map(get))).every((t: any, i) => t.title === `Part ${i + 1}` && t.runList.length === 1 && t.runList[0].summary === 'It took a while.') && await most(five) === 4)
  check('a task is told what else is under way in its folder', /Under way in the same folder/.test(JSON.stringify(s.mock.seen)) && /T-\d+ Part \d \(another session of yours\)/.test(JSON.stringify(s.mock.seen)))
  // the captain's number
  await api('PUT', '/api/settings', { max_crew: 2 }); const few = await Promise.all([1, 2, 3, 4].map(i => task(`Few ${i}`, ann))); const full = await until('one to say why it waits', async () => (await Promise.all(few.map(held))).find(Boolean)); check('and one that waits says so', full === 'The crew takes 2 at once.', full); await done(few); check('the crew keeps to the number I set', await most(few) === 2, await most(few))
  // waiting for me does not hold up others
  await api('PUT', '/api/settings', { max_crew: 1 }); const asks = await task('Pick', ann, 'First ask the captain.'); await until('the question', async () => (await state()).asks.length === 1); const goes = await task('Meanwhile', ann); await done([goes]); check('a task that waits for my answer holds up no other', (await get(asks)).status === 'running')
  await api('PUT', '/api/settings', { max_crew: 0 })
  // one by one where it has to be
  const con = await mk('Con', { context: 'continuous' }), row = await Promise.all([1, 2].map(i => task(`Long ${i}`, con))); const long = await until('the second to say why', async () => held(row[1])); check('and says which one comes first', /^Con keeps one long conversation.*Under way: T-\d+\.$/.test(long), long); await done(row); check('one long conversation takes one task at a time', await most(row) === 1)
  const own = await mk('Own', { max_parallel: 1 }), solo = await Promise.all([1, 2].map(i => task(`Solo ${i}`, own))); await done(solo); check('an agent set to one keeps to one', await most(solo) === 1)
  // money that may still be spent
  const cheap = await mk('Cheap', { run_budget: 5, day_budget: 10 }), paid = await Promise.all([1, 2, 3].map(i => task(`Paid ${i}`, cheap))); const short = await until('the third to say why', async () => held(paid[2])); check('a task held back by money says how much', /^Cheap may spend \$10\.00 a day: .* set aside for what is under way\.$/.test(short), short); await done(paid); check('runs under way count, with $5 while nothing is known of the agent', await most(paid) === 2, await most(paid))
  const known = await Promise.all([1, 2, 3].map(i => task(`Known ${i}`, cheap))); await done(known); check('then with what its runs usually cost', await most(known) === 3, await most(known))
  const rich = await mk('Rich', { max_parallel: 8, run_budget: 500, day_budget: 500 }), big = await Promise.all([1, 2, 3].map(i => task(`Big ${i}`, rich))), beside = await task('Beside', ann); await done([...big, beside]); check('one large budget holds up neither its own agent nor the crew', await most([...big, beside]) === 4, await most([...big, beside]))
  await api('PUT', '/api/settings', { day_limit: 0.001 }); const late = await task('Late', ann), over = await until('the reason', () => held(late)); check('the limit of the day still holds, and is named', /^Automatic work may cost \$0\.00 a day/.test(over) && (await get(late)).status === 'ready', over)
  const at = Date.now(); await api('PUT', '/api/settings', { day_limit: 50 }); await until('it to start', async () => (await get(late)).status !== 'ready'); check('a higher one counts at once', Date.now() - at < 5000, Date.now() - at); await done([late])
  await s.stop()
  // an earlier version, and a server short of memory
  const db = new DatabaseSync(join(home, 'data/figment.db')); db.exec(`update agents set max_parallel=1; update agents set max_parallel=3 where name='Con'; delete from settings where key='side_by_side'`); db.close()
  s = await boot(18900, home, false, { FIGMENT_KEEP_FREE_MB: '9000000' }); const now = await api('GET', '/api/agents'); check('agents from before take several, a number somebody chose stays', now.find((a: any) => a.name === 'Ann').max_parallel === 0 && now.find((a: any) => a.name === 'Con').max_parallel === 3)
  const kept = await task('Held back', ann); await new Promise(r => setTimeout(r, 1500)); check('short of memory, a task waits', (await get(kept)).status === 'ready' && (await state()).slots.low && (await get(kept)).held === 'The server is short of memory.')
  const why = await api('POST', '/api/threads', { prompt: 'Hello', cwd: work }).then(() => '', (e: any) => e.message); check('and a session says why it cannot start', why.includes('short of memory'), why)
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop(); rmSync(home, { recursive: true, force: true }) }
process.exit(failures ? 1 : 0)
