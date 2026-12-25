// Fills a test instance with a small team at work, for looking at the pages.
import { boot } from './harness.ts'
/** `met` is false for a captain who arrives for the first time. */
export async function seeded(port: number, met = true) {
  const s = await boot(port), { api, until, work } = s
  await api('PUT', '/api/settings', { mission: 'Keep the research site healthy and moving, and bring only real decisions to the person.' })
  if (met) await api('PUT', '/api/captain', { name: 'Robin' })
  const mk = (b: any) => api('POST', '/api/agents', { cwd: work, max_parallel: 1, run_budget: 5, day_budget: 25, ...b })
  const ada = await mk({ name: 'Elena', face: 'elena', role: 'First officer', icon: 'compass', color: 0, goal: 'Turn the mission into finished work with few interruptions.', review: 'none', max_parallel: 2 })
  const bram = await mk({ name: 'Yuna', face: 'yuna', role: 'Engineer', icon: 'hammer', color: 1, goal: 'Ship small, tested changes.', review: 'lead', reports_to: ada.id })
  const otis = await mk({ name: 'Freya', face: 'freya', role: 'Operations', icon: 'radar', color: 2, goal: 'Problems are noticed before the person notices them.', review: 'none', reports_to: ada.id })
  const vera = await mk({ name: 'Vera', face: 'vera', role: 'Tactical officer', icon: 'shield', color: 6, goal: 'No serious bug gets past review.', review: 'human', reports_to: bram.id })
  const nora = await mk({ name: 'Mei', face: 'mei', role: 'Communications', icon: 'megaphone', color: 3, goal: 'You know what matters in two minutes.', review: 'human' })
  await api('POST', '/api/triggers', { name: 'Weekday planning', kind: 'cron', spec: { cron: '0 9 * * 1-5' }, agent_id: ada.id, action: { type: 'checkin' } })
  const health = await api('POST', '/api/triggers', { name: 'Site health', kind: 'interval', spec: { minutes: 90 }, agent_id: otis.id, action: { type: 'task', title: 'Check the site at {{time}}', brief: 'Open every page and time it.', acceptance: 'A report lists the slowest page.' } })
  await api('POST', '/api/triggers', { name: 'When a run fails', kind: 'event', spec: { type: 'run.failed' }, filter: { agent_name: 'Vera' }, agent_id: ada.id, action: { type: 'checkin' }, enabled: false })
  await api('POST', '/api/triggers', { name: 'Deploy finished', kind: 'webhook', agent_id: vera.id, action: { type: 'task', title: 'Review the deploy' } })
  await api('POST', '/api/triggers', { name: 'New commit on main', kind: 'git', spec: { path: work, branch: 'main' }, agent_id: vera.id, action: { type: 'task', title: 'Review {{event.payload.subject}}' } })
  const T = (title: string, agent_id: string | undefined, brief = 'Look at every page and note what is slow.', more: any = {}) => api('POST', '/api/tasks', { title, brief, acceptance: 'A report names the slowest page and what causes it.', agent_id, ...more })
  for (let i = 0; i < 3; i++) { await api('POST', `/api/triggers/${health.id}/fire`); await until('health', async () => (await api('GET', '/api/tasks')).filter((t: any) => t.trigger_id === health.id && t.status === 'done').length === i + 1) }
  const a = await T('Find why the library page is slow', nora.id, undefined, { priority: 1 }), b = await T('Write the header component', bram.id, 'This needs a draft first.'), c = await T('Import last night\'s feed', vera.id, 'It breaks.', { priority: 0 }), d = await T('Tune the cache size', otis.id, 'Tune the cache.', { loop_max: 5, loop_until: 'hit rate is above 95%' })
  await T('Retry the import with the new parser', vera.id, 'After the fix.', { depends: [c.id] }); await T('Compare three charting libraries', undefined); await T('Weekly summary for the group', undefined, 'One page.')
  for (const [t, st] of [[a, 'review'], [b, 'done'], [c, 'blocked'], [d, 'done']] as const) await until(t.title, async () => (await api('GET', `/api/tasks/${t.id}`)).status === st, 40_000)
  const runs = await api('GET', '/api/runs'); for (const [i, r] of runs.entries()) if (r.kind === 'task' && i % 2) await api('POST', `/api/runs/${r.id}/rate`, { rating: 3 + (i % 3) })
  const chat = await api('POST', '/api/threads', { prompt: 'track steps please', cwd: work, title: 'Redesign the header' }), w = await s.watch(chat.id)
  await until('steps', async () => w.view?.state === 'ready')
  await s.turn(w, () => api('POST', `/api/threads/${chat.id}/send`, { text: 'What did you change so far?' }))
  await api('POST', `/api/threads/${chat.id}/send`, { text: 'Good. Now write a file with the new sizes' }); await until('ask', async () => w.view.asks[0])
  const q = await api('POST', '/api/threads', { prompt: 'Please ask me about colours', cwd: work, title: 'Pick a button colour' }), w2 = await s.watch(q.id); await until('question', async () => w2.view?.asks[0])
  const p = await api('POST', '/api/threads', { prompt: 'Now make a plan', cwd: work, mode: 'plan', title: 'Plan the migration' }), w3 = await s.watch(p.id); await until('plan', async () => w3.view?.asks[0])
  w.close(); w2.close(); w3.close()
  return { ...s, ids: { chat: chat.id, question: q.id, plan: p.id, task: a.id, agent: otis.id, trigger: health.id, hook: (await api('GET', '/api/triggers')).find((t: any) => t.kind === 'webhook').id } }
}
