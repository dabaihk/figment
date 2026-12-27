// Accepting, reading or approving can say what comes next, for the same agent or another one.
import { boot, check, failures } from './harness.ts'
const s = await boot(18945), { api, until, work } = s
const task = (id: number) => api('GET', `/api/tasks/${id}`), status = (id: number, want: string) => until(`T-${id} to be ${want}`, async () => { const t = await task(id); return t.status === want && t }, 40_000) as Promise<any>
const follow = (key: string, agent_id: string, text = '', note = '') => api('POST', '/api/follow-ups', { key, agent_id, text, note })
const refused = (f: () => Promise<any>) => f().then(() => '', e => e.message as string), queue = async () => (await api('GET', '/api/attention')).items as any[]
const idle = () => until('the crew to rest', async () => !(await api('GET', '/api/state')).live.length)
try {
  const lila = await api('POST', '/api/agents', { name: 'Lila', role: 'Architect', cwd: work, review: 'human' }), yuna = await api('POST', '/api/agents', { name: 'Yuna', role: 'Engineer', cwd: work, review: 'human' })
  const t = await api('POST', '/api/tasks', { title: 'Plan the header', brief: 'Look at it.', agent_id: lila.id }), r = await status(t.id, 'review')
  check('the same agent needs to be told what is next', (await refused(() => follow(`task:${t.id}`, lila.id))).includes('Say what Lila') && (await task(t.id)).status === 'review')
  // accept, and hand it to the engineer
  const n = await follow(`task:${t.id}`, yuna.id, '', 'Well thought out.'), old = await task(t.id)
  check('one step accepts the work, with the note for its author', old.status === 'done' && old.runList[0].verdict === 'accepted' && old.commentList.some((c: any) => c.body === 'Well thought out.'), old)
  check('and gives another agent all of it', n.agent_id === yuna.id && n.parent_id === t.id && n.title === 'Carry out: Plan the header' && n.brief.includes('No errors') && n.brief.includes('All pages answer') && n.brief.includes('Library | 200'), n)
  const remaining = (await queue()).filter(i => i.task === t.id)
  check('the task is settled but its report is still unread', remaining.length === 1 && remaining[0].key === `report:${r.reportList[0].id}` && !old.reportList[0].read_at, remaining)
  const m = await status(n.id, 'review'); check('the result comes back for review', (await queue()).some(i => i.key === `task:${n.id}` && i.level === 'decide')); check('the other agent works in a session of its own', m.runList[0].thread_id !== r.runList[0].thread_id)
  // a question to the same agent
  await idle(); const q = await follow(`task:${n.id}`, yuna.id, 'Which page is the slowest?\nOne line will do.'), a = await status(q.id, 'review')
  check('the same agent goes on in the same conversation', q.title === 'Which page is the slowest?' && a.runList[0].thread_id === m.runList[0].thread_id, [q.title, a.runList[0].thread_id, m.runList[0].thread_id])
  // something to read
  await idle(); await api('POST', `/api/tasks/${q.id}/review`, { verdict: 'accept' }); const rep = (await api('GET', '/api/reports')).find((x: any) => x.task_id === q.id)
  const f = await follow(`report:${rep.id}`, lila.id, 'Plan a fix for this'); check('a report can be followed up', f.brief.startsWith('Plan a fix for this') && f.brief.includes('All pages answer') && !!(await api('GET', `/api/reports/${rep.id}`)).read_at, f)
  // a plan that waits for approval
  await status(f.id, 'review'); await idle()
  const { id } = await api('POST', '/api/threads', { prompt: 'Now make a plan', cwd: work, mode: 'plan', title: 'Plan the move' }), ask: any = await until('the plan', async () => (await queue()).find(i => i.kind === 'plan' && i.thread === id))
  const p = await follow(ask.key, yuna.id, 'Build this, step by step'); check('a plan goes to another agent in full', p.brief.includes('## The plan') && p.brief.includes('Change the header') && p.cwd === work, p)
  await until('the planner to stop', async () => (await api('GET', '/api/threads')).find((x: any) => x.id === id)?.state === 'ready'); check('its author does not carry it out as well', !(await queue()).some(i => i.key === ask.key) && (await api('GET', '/api/threads')).find((x: any) => x.id === id).mode !== 'acceptEdits')
  check('a card that was dealt with cannot be sent again', (await refused(() => follow(ask.key, yuna.id))).includes('not waiting'))
  // the approval in a workflow
  const w = await api('POST', '/api/workflows', { name: 'Release', graph: { nodes: [{ id: 'start', type: 'start', x: 0, y: 0, data: {} }, { id: 'ok', type: 'approve', name: 'Your approval', x: 200, y: 0, data: {} }], edges: [{ id: 'e', from: 'start', port: 'out', to: 'ok' }] } })
  await api('POST', `/api/workflows/${w.id}/start`, { text: 'The notes for version two' }); const step: any = await until('the approval', async () => (await queue()).find(i => i.kind === 'approval'))
  const g = await follow(step.key, yuna.id, 'Publish them'); check('an approval can be followed up', g.brief.includes('version two') && !(await queue()).some(i => i.key === step.key), g)
  const other = await api('POST', '/api/projects', { name: 'Elsewhere' }), eve = await api('POST', '/api/agents', { name: 'Eve', cwd: work }, { 'x-figment-project': other.id })
  check('work stays in its project', (await refused(() => follow(`task:${t.id}`, eve.id))).includes('not in this crew'))
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
