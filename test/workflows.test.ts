// Workflows: rounds, ways that part and meet, approval, limits, restarts.
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { boot, check, failures } from './harness.ts'
const dir = mkdtempSync('/tmp/figment-flows-')
let s = await boot(18895, dir)
try {
  let { api } = s; const { until, work } = s, why = (p: Promise<any>) => p.then(() => '', (e: any) => e.message as string)
  const agent = (name: string, more = {}) => api('POST', '/api/agents', { name, role: 'Crew', cwd: work, review: 'none', mode: 'acceptEdits', ...more })
  const ada = await agent('Ada'), bo = await agent('Bo')

  const [general] = await api('GET', '/api/channels'), read = (c: number) => api('GET', `/api/channels/${c}/messages`)
  // ---- workflows
  const types = await api('GET', '/api/node-types'), tpl = await api('GET', '/api/templates')
  check('the page learns the kinds of step from the server', types.length >= 10 && types.every((t: any) => t.ports.length && Array.isArray(t.fields)))
  const g = tpl.find((t: any) => t.key === 'build').graph, wf = await api('POST', '/api/workflows', { name: 'Ship a page', graph: g })
  check('an unfinished one can be saved, and says what is missing', wf.problems.length === 2 && (await why(api('POST', `/api/workflows/${wf.id}/start`, {}))).includes('no agent'), wf.problems)
  for (const n of wf.graph.nodes) { if (n.id === 'build') Object.assign(n.data, { agent: ada.id, brief: 'This step builds a page.' }); if (n.id === 'check') n.data.agent = bo.id }
  const ready = await api('PUT', `/api/workflows/${wf.id}`, { graph: wf.graph, updated_at: wf.updated_at }); check('then it is ready', !ready.problems.length, ready.problems)
  check('two pages do not overwrite each other', (await why(api('PUT', `/api/workflows/${wf.id}`, { graph: wf.graph, updated_at: wf.updated_at }))).includes('somewhere else'))
  const { id: f1 } = await api('POST', `/api/workflows/${wf.id}/start`, { text: 'A page about cats' }), flow = (id: number) => api('GET', `/api/flows/${id}`)
  const asking = await until('approval', async () => (await flow(f1)).steps.find((x: any) => x.status === 'asking')), mid = await flow(f1)
  check('work is sent back once and then goes on', mid.steps.filter((x: any) => x.node === 'build').length === 2 && mid.steps.filter((x: any) => x.node === 'build')[1].output === 'second version' && mid.steps.filter((x: any) => x.node === 'check').length === 2, mid.steps)
  const item = (await api('GET', '/api/attention')).items.find((i: any) => i.kind === 'approval'); check('the approval is on the bridge, with the work', item?.body.includes('second version') && item.step === asking.id && item.level === 'decide')
  await s.stop(); s = await boot(18895, dir); api = s.api
  check('a restart keeps it waiting', (await flow(f1)).steps.at(-1).status === 'asking')
  await api('POST', `/api/steps/${asking.id}/answer`, { yes: true, note: 'Lovely' })
  const end = await until('flow done', async () => { const f = await flow(f1); return f.status === 'done' && f }); check('approved, it ends and tells the crew', end.result.includes('Lovely') && (await read(general.id)).some((m: any) => m.author === 'Ship a page' && m.body.includes('A page about cats')), end)
  check('an answer counts once', (await why(api('POST', `/api/steps/${asking.id}/answer`, { yes: false }))).includes('not waiting'))

  const N = (id: string, type: string, data = {}) => ({ id, type, name: id, x: 0, y: 0, data }), E = (from: string, port: string, to: string) => ({ from, port, to })
  const make = (name: string, nodes: any[], edges: any[], more = {}) => api('POST', '/api/workflows', { name, graph: { nodes: [N('start', 'start', { asks: 'Colour' }), ...nodes], edges }, ...more })
  const quick = async (w: any, input: any) => { const { id } = await api('POST', `/api/workflows/${w.id}/start`, input); return until('quick flow', async () => { const f = await flow(id); return f.status !== 'running' && f }) }
  const fork = await make('Fork', [N('is', 'if', { text: '{{start.colour}}', op: 'is', value: 'red' }), N('warm', 'text', { text: 'warm' }), N('cold', 'text', { text: 'cold {{start.Colour}}' }), N('after', 'text', { text: 'only cold' }), N('join', 'text', { text: '{{input}}!' })], [E('start', 'out', 'is'), E('is', 'yes', 'warm'), E('is', 'no', 'cold'), E('cold', 'out', 'after'), E('warm', 'out', 'join'), E('after', 'out', 'join')], { crew_may_start: true })
  const red = await quick(fork, { Colour: 'Red' }); check('a condition passes over the other way, and what follows both still runs', red.result === 'warm!' && red.steps.filter((x: any) => x.status === 'skipped').length === 2, red)
  const all = await make('All', [N('a', 'text', { text: 'A {{input}}' }), N('b', 'text', { text: '{{start}} {{steps.start}}' }), N('j', 'text', { text: '{{input}}' })], [E('start', 'out', 'a'), E('start', 'out', 'b'), E('a', 'out', 'j'), E('b', 'out', 'j')])
  const both = await quick(all, { text: '{{input}}' }); check('ways that meet wait for each other, and filled-in text is not filled in again', both.result === '## a\nA {{input}}\n\n## b\n{{input}} {{input}}', both.result)
  const loop = await make('Loop', [N('w', 'text', { text: 'x' }), N('q', 'if', { text: 'a', op: 'is', value: 'b' })], [E('start', 'out', 'w'), E('w', 'out', 'q'), E('q', 'no', 'w')], { max_rounds: 2 })
  const round = await quick(loop, {}); check('a way back ends at its limit', round.status === 'failed' && round.error.includes('sent back 2 times') && round.steps.filter((x: any) => x.node === 'w').length === 3, round.error)
  await api('POST', `/api/flows/${round.id}/resume`); check('going on gives it new rounds', (await until('again', async () => { const f = await flow(round.id); return f.status === 'failed' && f })).steps.length > round.steps.length)
  const outer = await make('Outer', [N('sub', 'workflow', { workflow: fork.id })], [E('start', 'out', 'sub')]); check('a workflow can be a step', (await quick(outer, { text: 'x' })).result === 'only cold!')
  const self = await api('PUT', `/api/workflows/${outer.id}`, { graph: { ...outer.graph, nodes: outer.graph.nodes.map((n: any) => n.id === 'sub' ? { ...n, data: { workflow: outer.id } } : n) } }); const deep = await quick(self, {}); check('one that starts itself runs into the limit', deep.status === 'failed' && deep.error.includes('too long'), deep.error)
  const bad = await make('Bad', [N('w', 'agent', { agent: ada.id, brief: 'this breaks' }), N('r', 'report', { title: 'Went wrong', text: '{{input}}' })], [E('start', 'out', 'w'), E('w', 'failed', 'r')])
  const { id: f2 } = await api('POST', `/api/workflows/${bad.id}/start`, {}), stuck = await until('blocked', async () => (await flow(f2)).steps.find((x: any) => x.task_status === 'blocked')); check('a blocked step waits for the captain', (await flow(f2)).status === 'running')
  await api('PUT', `/api/tasks/${stuck.task_id}`, { status: 'canceled' }); check('given up, it takes the way for failures', (await until('failed way', async () => { const f = await flow(f2); return f.status === 'done' && f })).steps.at(-1).node === 'r' && (await api('GET', '/api/reports')).some((r: any) => r.title === 'Went wrong'))
  const { id: f3 } = await api('POST', `/api/workflows/${wf.id}/start`, { text: 'x' }); await api('POST', `/api/flows/${f3}/stop`); check('stopping one cancels its work', (await until('canceled', async () => { const x = (await flow(f3)).steps.find((x: any) => x.task_id); return x?.task_status === 'canceled' && x })).status === 'stopped')
  check('nonsense is refused', (await why(api('POST', '/api/workflows', { name: 'x', graph: { nodes: [], edges: [] } }))).includes('one start') && (await why(api('POST', '/api/workflows', { name: 'x', graph: { nodes: [N('start', 'start')], edges: [E('start', 'out', 'gone')] } }))).includes('not there'))
  const order = await api('POST', '/api/triggers', { name: 'Order', kind: 'webhook', action: { type: 'workflow', workflow: fork.id, brief: 'From outside' } }); await api('POST', `/api/triggers/${order.id}/fire`); check('a standing order starts one', !!(await until('ordered', async () => (await api('GET', `/api/flows?workflow=${fork.id}`)).find((f: any) => f.started_by === 'Order'))))

} finally { await s.stop(); execFileSync('rm', ['-rf', dir]) }
process.exit(failures ? 1 : 0)
