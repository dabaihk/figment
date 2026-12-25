// What an agent hands in reaches the bridge as what it is, even if an earlier run of the task ended late and marked it as blocked.
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { boot, check, failures } from './harness.ts'
import { plain } from '../server/plain.ts'
const home = mkdtempSync('/tmp/figment-blocked-'), PORT = 18950
let s = await boot(PORT, home)
const sql = (q: string, ...a: any[]) => { const db = new DatabaseSync(join(home, 'data/figment.db')); try { db.exec('pragma busy_timeout=5000'); db.prepare(q).run(...a) } finally { db.close() } }
const get = (t: any) => s.api('GET', `/api/tasks/${t.id}`), card = async (t: any) => (await s.api('GET', '/api/attention')).items.find((i: any) => i.task === t.id)
try {
  check('a line keeps the words and drops the marks', plain('## Done\n\n**One** of `two` [links](https://x.example/a), 2 * 3, snake_case\n- a - b\n\n| A | B |\n|---|---|\n| 1 | 2 |') === 'Done One of two links, 2 * 3, snake_case a - b A B 1 2', plain('## Done\n\n**One** of `two` [links](https://x.example/a), 2 * 3, snake_case\n- a - b\n\n| A | B |\n|---|---|\n| 1 | 2 |'))
  const kim = await s.api('POST', '/api/agents', { name: 'Kim', cwd: s.work, review: 'human', allow: ['Bash'] })
  const mk = async (outcome: string) => { const t = await s.api('POST', '/api/tasks', { title: `Ends ${outcome}`, brief: `It hands in slowly as ${outcome}.`, agent_id: kim.id }); await s.until('it to run', async () => (await get(t)).status === 'running' && (await get(t)).thread_id); return t }
  const over = (t: any) => s.until('the run to end', async () => { const x = await get(t); return x.runList[0].ended_at && x })
  const a = await mk('done'); sql(`update tasks set status='blocked' where id=?`, a.id); await over(a)
  const x = await card(a); check('work handed in as done is a review, though the task was marked as blocked', x?.kind === 'review' && x.level === 'decide', x)
  check('its line has no Markdown marks', x?.line === 'The site is up as proposal 1. Checked The service is active. No errors.', x?.line)
  const b = await mk('blocked'); await over(b); check('work handed in as blocked stays blocked', (await card(b))?.kind === 'blocked')
  const c = await mk('done'), first = (await get(c)).last_run
  sql(`insert into runs(task_id, agent_id, reason, started_at, status) values(?,?,'you',?,'running')`, c.id, kim.id, Date.now())
  await s.until('the older run to end', async () => (await get(c)).runList.find((r: any) => r.id === first).ended_at)
  check('an older run that ends late does not move the task', (await get(c)).status === 'running', (await get(c)).status)
  // what was left behind by this before
  sql(`update tasks set status='canceled' where id=?`, c.id); sql(`update runs set status='stopped', ended_at=1 where ended_at is null`)
  sql(`update tasks set status='blocked' where id=?`, a.id); sql(`insert into runs(task_id, agent_id, reason, started_at, ended_at, status, outcome) values(?,?,'you',1,2,'stopped','stopped')`, a.id, kim.id); sql(`update runs set id=0 where task_id=? and outcome='stopped'`, a.id)
  sql(`delete from settings where key='late_ends'`); await s.stop(); s = await boot(PORT, home)
  check('a task that was left blocked is put right at the start', (await card(a))?.kind === 'review', await card(a)); check('one that is blocked stays so', (await card(b))?.kind === 'blocked')
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop(); rmSync(home, { recursive: true, force: true }) }
process.exit(failures ? 1 : 0)
