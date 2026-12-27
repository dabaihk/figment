// Work that goes round in a circle: found, stopped, and put before the lead or the captain. Work that only comes often goes on.
import { boot, check, failures } from './harness.ts'
const s = await boot(18985)
try {
  const { api, until, work } = s
  const agent = (name: string, more = {}) => api('POST', '/api/agents', { name, role: 'Crew', cwd: work, review: 'none', mode: 'acceptEdits', ...more })
  const loops = async () => (await api('GET', '/api/attention')).items.filter((i: any) => i.kind === 'loop'), settle = (key: string, act: string, note = '') => api('POST', '/api/attention/settle', { key, act, note })
  const tasks = () => api('GET', '/api/tasks') as Promise<any[]>, named = async (title: string) => (await tasks()).find(t => t.title === title)
  const idle = () => until('all work to end', async () => !(await tasks()).some(t => ['ready', 'running'].includes(t.status)), 60_000)
  /** A brief that makes each agent hand the work to the next. The last one is what the last task says. */
  const pass = (names: string[], title: string, last: string): string => names.length ? `This one uses create_task with ${JSON.stringify({ title: `${title} ${names.length}`, brief: pass(names.slice(1), title, last), acceptance: 'x', agent: names[0] })}` : last

  // ---- agents, and no lead
  const ada = await agent('Ada'), bo = await agent('Bo')
  await api('POST', '/api/tasks', { title: 'Ping', brief: pass(['Bo', 'Ada', 'Bo', 'Ada'], 'Ping', 'This takes a while.'), agent_id: ada.id })
  const [a] = await until('the captain is asked', async () => { const l = await loops(); return l.length && l }, 60_000), held = await named('Ping 1')
  check('work that agents hand each other in a circle stops', held.status === 'inbox' && held.agent_id === ada.id && (await named('Ping 2')).runs > 0, held)
  check('the captain sees the way it went', a.level === 'decide' && a.body.includes('Ada → Bo → Ada → Bo → Ada') && a.link === `/tasks/${held.id}`, a)
  await idle(); check('the agent is told, and the rest of its work ends well', (await named('Ping 2')).summary.includes('goes round in a circle') && (await named('Ping 2')).summary.includes('the captain'), (await named('Ping 2')).summary)
  await settle(a.key, 'again', 'Once more'); await until('it goes on', async () => (await named('Ping 1')).status === 'done')
  check('let go, it runs with the note, and the card is gone', !(await loops()).length && (await api('GET', `/api/tasks/${held.id}`)).commentList.some((c: any) => c.body === 'Once more'))

  // ---- agents with a lead
  const cy = await agent('Cy'), di = await agent('Di', { reports_to: cy.id }), number = Number(a.key.split(':')[1])
  await api('POST', '/api/tasks', { title: 'Pong', brief: pass(['Bo', 'Di', 'Bo', 'Di'], 'Pong', `This one uses settle_loop with ${JSON.stringify({ loop: number + 1, go_on: false, reason: 'They wait for each other.' })}`), agent_id: di.id })
  const pong = await until('the lead settles it', async () => { const t = await named('Pong 1'); return t?.status === 'canceled' && t }, 60_000), step = (await tasks()).find(t => t.title === 'Step in: Pong 1')
  check('the lead is asked first, and decides', step?.agent_id === cy.id && (await api('GET', `/api/tasks/${pong.id}`)).commentList.some((c: any) => c.author === 'Cy' && c.body === 'They wait for each other.') && !(await loops()).length, step)
  await idle()
  await api('POST', '/api/tasks', { title: 'Pang', brief: pass(['Bo', 'Di', 'Bo', 'Di'], 'Pang', 'This takes a while.'), agent_id: di.id })
  const pang = await until('the lead said nothing', async () => (await loops())[0], 60_000); check('a lead that does not decide leaves it to the captain', pang.title.includes('Pang 1') && (await tasks()).find(t => t.title === 'Step in: Pang 1')?.status === 'done', pang)
  await settle(pang.key, 'stop'); check('given up, the task is canceled', (await named('Pang 1')).status === 'canceled' && !(await loops()).length); await idle()

  // ---- a standing order
  const order = await api('POST', '/api/triggers', { name: 'Again and again', kind: 'event', spec: { type: 'task.done' }, filter: { agent: ada.id }, agent_id: ada.id, action: { type: 'task', title: 'Echo', brief: 'This takes a while.' } }), echoes = async () => (await tasks()).filter(t => t.title === 'Echo').length
  await api('POST', '/api/tasks', { title: 'First', brief: 'This takes a while.', agent_id: ada.id })
  const o = await until('the order is stopped', async () => (await loops())[0], 60_000); check('a standing order that sets itself off is stopped', await echoes() === 2 && o.title.includes('Again and again') && o.body.includes('Ada → “Again and again” → Ada'), o)
  await api('POST', '/api/tasks', { title: 'Second', brief: 'This takes a while.', agent_id: ada.id }); await until('second', async () => (await named('Second')).status === 'done'); await idle()
  check('until somebody answers it starts nothing', await echoes() === 2 && (await loops()).length === 1)
  await settle(o.key, 'again'); const o2 = await until('it is stopped again', async () => (await loops()).find((l: any) => l.key !== o.key), 60_000); check('let go, it starts anew, and is stopped again', await echoes() > 3, await echoes())
  await settle(o2.key, 'stop'); check('kept stopped, it is switched off', !(await api('GET', '/api/triggers')).find((t: any) => t.id === order.id).enabled && !(await loops()).length); await idle()

  // ---- a workflow
  const N = (id: string, type: string, data = {}) => ({ id, type, name: id, x: 0, y: 0, data }), E = (from: string, port: string, to: string) => ({ from, port, to })
  const wf = await api('POST', '/api/workflows', { name: 'Rounds', max_rounds: 2, graph: { nodes: [N('start', 'start'), N('make', 'text', { text: 'x' }), N('check', 'if', { text: 'a', op: 'is', value: 'b' })], edges: [E('start', 'out', 'make'), E('make', 'out', 'check'), E('check', 'no', 'make')] } })
  const { id: run } = await api('POST', `/api/workflows/${wf.id}/start`, {}), items = (await api('GET', '/api/attention')).items
  check('steps that send work back and forth are one card, to decide', items.filter((i: any) => i.link === `/workflows/runs/${run}`).length === 1 && (await loops())[0]?.title === 'Rounds: work bounces between make and check', items)
  const first = (await loops())[0]; await settle(first.key, 'again'); const next = await loops()
  check('let go, it gets new rounds, and is stopped again', next.length === 1 && next[0].key !== first.key && (await api('GET', `/api/flows/${run}`)).steps.filter((x: any) => x.node === 'make').length > 3, next)
  await settle(next[0].key, 'stop'); check('kept stopped, it stays as it is', (await api('GET', `/api/flows/${run}`)).status === 'failed' && !(await loops()).length)
  const self = await api('POST', '/api/workflows', { name: 'Snake', graph: { nodes: [N('start', 'start')], edges: [] } }); await api('PUT', `/api/workflows/${self.id}`, { graph: { nodes: [N('start', 'start'), N('tail', 'workflow', { workflow: self.id })], edges: [E('start', 'out', 'tail')] } })
  const { id: snake } = await api('POST', `/api/workflows/${self.id}/start`, {}), [bite] = await until('snake', async () => { const l = await loops(); return l.length && l }); check('a workflow that starts itself is one card for the outer run', bite.link === `/workflows/runs/${snake}`, bite); await settle(bite.key, 'stop')

  // ---- often, but not in a circle
  await api('POST', '/api/triggers', { name: 'After Bo', kind: 'event', spec: { type: 'task.done' }, filter: { agent: bo.id }, agent_id: cy.id, action: { type: 'task', title: 'Look after Bo', brief: 'This takes a while.', overlap: 'queue' } })
  for (let n = 0; n < 5; n++) await api('POST', '/api/tasks', { title: `Job ${n}`, brief: 'This takes a while.', agent_id: bo.id })
  await until('five looks', async () => (await tasks()).filter(t => t.title === 'Look after Bo' && t.status === 'done').length === 5, 90_000); check('work that only comes often is left alone', !(await loops()).length)
} finally { await s.stop() }
process.exit(failures ? 1 : 0)
