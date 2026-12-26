// Pip on the bridge: one conversation that goes on, what Pip notices, and that nothing changes without the captain.
import { boot, check, failures } from './harness.ts'
const s = await boot(18930)
try {
  const { api, until } = s, look = () => api('GET', '/api/quartermaster'), say = (text: string, more = {}) => api('POST', '/api/quartermaster', { text, ...more })
  const idle = () => until('Pip to finish', async () => { const b = await look(); return b.talk && b.talk.state === 'ready' && b.talk.reply && b })
  const keys = async () => (await look()).notes.map((n: any) => n.key.split(':')[0])
  check('without a crew there is nothing to notice', (await look()).agent.name === 'Pip' && !(await look()).notes.length && !(await look()).talk)

  const make = (name: string, more = {}) => api('POST', '/api/agents', { name, role: name, cwd: s.work, mode: 'default', ...more })
  const a = await make('Ada'), b = await make('Ben'), c = await make('Cleo'), d = await make('Dan')
  check('a crew without a lead or a mission is noticed', JSON.stringify((await keys()).sort()) === '["flat","mission"]', await keys())
  await api('PUT', `/api/agents/${b.id}`, { reports_to: a.id, mode: 'acceptEdits' }); await api('PUT', `/api/agents/${c.id}`, { reports_to: a.id })
  const rights = (await look()).notes.find((n: any) => n.key.startsWith('rights'))
  check('a lead whose tasks would wait is noticed, and only for whom it is so', rights?.text.includes('Ada leads Ben,') && !rights.text.includes('Cleo') && !(await keys()).includes('flat'), rights)
  await api('PUT', `/api/agents/${a.id}`, { enabled: false }); check('so is a lead who is off duty', (await keys()).filter((k: string) => k === 'lead-off').length === 2); await api('PUT', `/api/agents/${a.id}`, { enabled: true })
  check('noticing starts no conversation', !(await look()).talk && !s.mock.seen.length)

  const one = await say(`proposes ${JSON.stringify({ agents: [{ name: 'Dan', reports_to: 'Ada', review: 'lead' }] })}`), after = await idle()
  check('Pip answers on the bridge', after.talk.id === one.id && after.talk.said.startsWith('proposes') && after.proposals.length === 1, after)
  const dan = async () => (await api('GET', '/api/agents')).find((x: any) => x.id === d.id)
  check('nothing has changed yet', !(await dan()).reports_to)
  await api('POST', `/api/proposals/${after.proposals[0].id}/answer`, { yes: true }); check('it does when the captain agrees', (await dan()).reports_to === a.id && !(await look()).proposals.length)
  await until('Pip to hear of it', async () => (await look()).talk.reply === 'Aye.'); await idle()
  check('the conversation goes on', (await say('standing by?')).id === one.id); await idle()
  check('a new one begins when asked for', (await say('standing by?', { fresh: true })).id !== one.id); const two = await idle()
  check('and the bridge follows it', two.talk.id !== one.id)
  check('Pip knows the captain comes back from the bridge', s.mock.seen.some((m: any) => { const sys = JSON.stringify(m.system ?? ''); return sys.includes('quartermaster of Figment') && sys.includes('from the bridge') }))

  const q = await api('POST', '/api/projects', { name: 'Other' }); check('another project has a Pip of its own', !(await api('GET', '/api/quartermaster', undefined, { 'x-figment-project': q.id })).talk)
  await api('PUT', `/api/agents/${two.agent.id}`, { enabled: false }); check('off duty, Pip takes no orders', await say('hello').then(() => false, (e: any) => e.status === 409))
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
