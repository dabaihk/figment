// The life of a card: every kind says how it can be settled, settling works in one place, and nothing that waits is hidden or left behind.
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { boot, check, failures } from './harness.ts'
const s = await boot(18955), { api, until, work } = s
const queue = async () => (await api('GET', '/api/attention')).items as any[], card = (f: (i: any) => boolean) => until('the card', async () => (await queue()).find(f)) as Promise<any>
const settle = (key: string, act: string, note = '') => api('POST', '/api/attention/settle', { key, act, note }), why = (p: Promise<any>) => p.then(() => '', e => e.message as string)
const task = (id: number) => api('GET', `/api/tasks/${id}`), status = (id: number, want: string) => until(`T-${id} to be ${want}`, async () => { const t = await task(id); return t.status === want && t }, 40_000) as Promise<any>
const session = async (prompt: string, more = {}) => (await api('POST', '/api/threads', { prompt, cwd: work, ...more })).id, gone = async (key: string) => !(await queue()).some(i => i.key === key)
const waits = () => { const db = new DatabaseSync(join(s.dir, 'data/figment.db')); try { return db.prepare('select key from waits where ended_at is null').all().map((r: any) => r.key) as string[] } finally { db.close() } }
const seen = new Map<string, any>(), look = (c: any) => { seen.set(c.kind, c); return c }
try {
  // a proposal: the card that could not be settled
  const t1 = await session(`proposes ${JSON.stringify({ agents: [{ name: 'Noa', role: 'Tester' }] })}`), p1 = look(await card(i => i.kind === 'setup' && i.thread === t1))
  check('a proposal can be accepted or declined on its card', p1.acts.map((a: any) => a.id).join() === 'accept,decline', p1.acts)
  check('a way out it does not have is refused', (await why(settle(p1.key, 'read'))).includes('accept, decline') && !await gone(p1.key))
  await settle(p1.key, 'accept', 'Good.'); check('accepted: it is in place, and the card is gone', (await api('GET', '/api/agents')).some((a: any) => a.name === 'Noa') && await gone(p1.key))
  check('it is settled once', (await why(settle(p1.key, 'decline'))).includes('not waiting'))
  const t2 = await session(`proposes ${JSON.stringify({ agents: [{ name: 'Zed' }] })}`), p3 = await card(i => i.kind === 'setup' && i.thread === t2); await settle(p3.key, 'decline'); check('declined: nothing changes', !(await api('GET', '/api/agents')).some((a: any) => a.name === 'Zed') && await gone(p3.key))

  // what a session asks
  const q = look(await session('Please ask me about colours').then(id => card(i => i.kind === 'question' && i.thread === id))); check('a question needs an answer', (await why(settle(q.key, 'answer'))).includes('few words')); await settle(q.key, 'answer', 'Purple'); check('and takes it', await gone(q.key) && !!await until('the answer to arrive', async () => s.mock.seen.some((m: any) => JSON.stringify(m.messages).includes('Purple'))))
  const w = look(await session('Now write a file').then(id => card(i => i.kind === 'permission' && i.thread === id))); await settle(w.key, 'deny', 'Not there'); check('a permission can be refused', await gone(w.key))
  const pl = look(await session('Now make a plan', { mode: 'plan' }).then(id => card(i => i.kind === 'plan' && i.thread === id))); await settle(pl.key, 'change', 'Shorter'); check('a plan can be sent back', await gone(pl.key))
  const n = look(await session('This needs the captain').then(id => card(i => i.kind === 'needs' && i.thread === id))); await settle(n.key, 'answer', 'Hello, it has access now'); await until('the need to go', () => gone(n.key)); check('a need is answered on its card', true)

  // work: handed in, blocked, taken out of the lead's hands
  const lead = await api('POST', '/api/agents', { name: 'Elena', cwd: work, review: 'none' }), ann = await api('POST', '/api/agents', { name: 'Ann', cwd: work, review: 'lead', reports_to: lead.id }), kim = await api('POST', '/api/agents', { name: 'Kim', cwd: work, review: 'human' })
  const mk = (title: string, agent_id: string, brief = 'Look at it.') => api('POST', '/api/tasks', { title, brief, agent_id })
  const a = await mk('Hand in', kim.id); await status(a.id, 'review'); const rc = look(await card(i => i.task === a.id)); check('sending back needs a reason', (await why(settle(rc.key, 'reject'))).includes('few words'))
  const first = await task(a.id), routine = first.reportList[0]
  const db = new DatabaseSync(join(s.dir, 'data/figment.db'))
  const incident = Number(db.prepare("insert into reports(project,task_id,run_id,title,kind,body,created_at) values(?,?,?,'Outage','incident','Investigate',?)").run(first.project, a.id, first.last_run, Date.now()).lastInsertRowid)
  db.close()
  const incidentKey = `report:${incident}`, read = (keys: string[], unread = false) => api('POST', '/api/attention/read', { keys, unread })
  check('incident counted inside the task', (await card(i => i.key === rc.key)).unreadIncidents === 1 && await gone(incidentKey))
  await read([rc.key, `report:${routine.id}`])
  const sleep = (minutes: number) => api('POST', '/api/attention/snooze', { key: rc.key, minutes })
  const wake = (pair: any) => api('POST', '/api/attention/unsnooze', pair)
  const old = await sleep(60), latest = await sleep(120)
  check('deferred task exposes incident and stored return time', !await gone(incidentKey) && (await api('GET', '/api/attention')).snoozedItems[0].until === latest.until)
  check('old Undo cannot remove a new snooze', !!await why(wake(old)) && await gone(rc.key))
  check('restore is idempotent', (await wake(latest)).restored && !(await wake(latest)).restored && await gone(incidentKey))
  await settle(rc.key, 'accept')
  const after = await task(a.id)
  check('only the explicitly read report was cleared', after.status === 'done' && await gone(rc.key) && !await gone(incidentKey) && after.reportList.find((r: any) => r.id === routine.id).read_at && after.reportList.some((r: any) => r.id === incident && r.run_id === first.last_run && r.read_at === null), after.reportList)
  await read([incidentKey]); await read([incidentKey], true)
  check('an individual report can be marked unread again', !await gone(incidentKey))
  const b = await mk('Goes wrong', kim.id, 'It breaks.'); await status(b.id, 'blocked'); const bc = look(await card(i => i.task === b.id)); await settle(bc.key, 'again', 'Try the other feed'); check('blocked work runs again, with the note', (await task(b.id)).commentList.some((c: any) => c.body === 'Try the other feed')); await until('a second run', async () => (await task(b.id)).runList.length === 2); await status(b.id, 'blocked')
  await settle(bc.key, 'cancel'); check('or is given up', (await task(b.id)).status === 'canceled' && await gone(bc.key))
  // The lead has spent the day's budget, so a review stays in line.
  await status((await mk('Warm up', lead.id)).id, 'done'); await api('PUT', `/api/agents/${lead.id}`, { day_budget: 0.000001 })
  const reviewOf = (id: number) => until('the review', async () => (await api('GET', '/api/tasks')).find((t: any) => t.subject_id === id)) as Promise<any>
  const c = await mk('First', ann.id); await status(c.id, 'review'); const rv = await reviewOf(c.id); check('what the lead will review does not reach the captain', !(await queue()).some(i => i.task === c.id && i.level === 'decide') && rv.status === 'ready', [rv.status, (await queue()).filter(i => i.task === c.id)])
  await api('PUT', `/api/tasks/${rv.id}`, { status: 'canceled' }); check('if that review is canceled, it does', !!(await queue()).find(i => i.task === c.id && i.kind === 'review'))
  const d = await mk('Second', ann.id); await status(d.id, 'review'); const rd = await reviewOf(d.id); await api('PUT', `/api/agents/${lead.id}`, { enabled: false })
  const dc = await card(i => i.task === d.id); check('also if the lead goes off duty', dc.kind === 'review'); await settle(dc.key, 'accept'); check('and nobody is asked to review what is settled', (await task(rd.id)).status === 'canceled')
  await until('its wait to be noted', async () => waits().includes(`task:${c.id}`)); await api('DELETE', `/api/tasks/${c.id}`); check('a deleted task leaves no card and no wait', await gone(`task:${c.id}`) && !!await until('the wait to end', async () => !waits().includes(`task:${c.id}`)))
  const e = await mk('Orphan', kim.id, 'It breaks.'); await status(e.id, 'blocked'); await api('PUT', `/api/agents/${kim.id}`, { archived: true }); check('work of a retired agent says so instead of vanishing', (await why(settle(`task:${e.id}`, 'again'))).includes('Nobody is on this task') && !await gone(`task:${e.id}`))

  // workflows
  const flow = await api('POST', '/api/workflows', { name: 'Release', graph: { nodes: [{ id: 'start', type: 'start', x: 0, y: 0, data: {} }, { id: 'ok', type: 'approve', name: 'Your approval', x: 200, y: 0, data: {} }], edges: [{ id: 'e', from: 'start', port: 'out', to: 'ok' }] } })
  await api('POST', `/api/workflows/${flow.id}/start`, { text: 'One' }); const ap = look(await card(i => i.kind === 'approval')); await settle(ap.key, 'approve'); const fl = look(await card(i => i.kind === 'flow')); await settle(fl.key, 'read'); check('an approval is given, and its result read', await gone(ap.key) && await gone(fl.key))
  const run2 = await api('POST', `/api/workflows/${flow.id}/start`, { text: 'Two' }), ap2 = await card(i => i.kind === 'approval'); await api('POST', `/api/flows/${run2.id ?? run2}/stop`).catch(() => null); check('stopping the workflow takes its approval back', await gone(ap2.key))

  check('every card says how to settle it', [...seen.values(), ...await queue()].every(i => i.acts.length && i.acts.every((x: any) => x.id && x.label)))
  check('waits and cards agree', await until('them to agree', async () => { const x = (await queue()).filter(i => i.level === 'decide').map(i => i.key).sort().join(); return x === waits().sort().join() }))
  check('the server names its pages', typeof (await api('GET', '/api/state')).build === 'string')
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
