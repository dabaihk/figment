// A task that is stopped and started again has one run at a time, and what the first run leaves behind does not touch the second.
import { boot, check, failures } from './harness.ts'
const s = await boot(18990), { api, until, work } = s
const get = (t: any) => api('GET', `/api/tasks/${t.id}`), put = (t: any, status: string) => api('PUT', `/api/tasks/${t.id}`, { status }), live = async () => (await api('GET', '/api/state')).live
const apart = (runs: any[]) => runs.every(r => runs.every(o => o.id <= r.id || o.started_at >= r.ended_at))
try {
  const mei = await api('POST', '/api/agents', { name: 'Mei', role: 'Scientist', cwd: work, review: 'none', allow: ['Bash'] })
  const mk = (title: string, brief: string) => api('POST', '/api/tasks', { title, brief, agent_id: mei.id }), at = (t: any) => until(`${t.title} to run`, async () => (await live()).some((l: any) => l.task === t.id))
  const [again, moved, jobs] = await Promise.all([mk('Again', 'It hands in slowly as done.'), mk('Moved', 'It hands in slowly as done.'), mk('Jobs', 'It waits for its job.')])
  await Promise.all([again, moved, jobs].map(at)); await new Promise(r => setTimeout(r, 1200))
  // stopped and started at once; put back to "Up next" while it runs
  await put(again, 'blocked'); await put(again, 'ready'); await put(moved, 'ready')
  let most = 0; for (const t of [again, moved]) await until(`${t.title} to be done`, async () => { const l = await live(); most = Math.max(most, ...[again, moved].map(x => l.filter((r: any) => r.task === x.id).length)); return (await get(t)).status === 'done' })
  for (const t of [again, moved]) {
    const p = await get(t)
    check(`${t.title}: the first run was stopped, the second did the work`, p.runList.length === 2 && p.runList[0].status === 'succeeded' && p.runList[1].status === 'stopped', p.runList)
    check(`${t.title}: the second began after the first had ended`, apart(p.runList), p.runList); check(`${t.title}: nothing is said to have gone wrong`, p.commentList.length === 0, p.commentList)
  }
  check('never two runs of one task', most === 1, most)
  // nothing but a job in the background is left of the run
  await until('only the job to be left', async () => { const id = (await get(jobs)).runList[0].thread_id, w = await s.watch(id); await new Promise(r => setTimeout(r, 150)); w.close(); return w.view?.state === 'ready' && w.view.background.length > 0 })
  await put(jobs, 'blocked')
  check('a run that only waits for its job can be stopped', !!(await until('the run to end', async () => (await get(jobs)).runList[0].status === 'stopped', 12_000)) && !(await live()).some((l: any) => l.task === jobs.id))
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
