// Setting up a project: the document, the questionnaire, Pip, and that no agent changes the crew by itself.
import { boot, check, failures } from './harness.ts'
import { answerTo, asked, missing, settle, type Question } from '../server/questionnaire.ts'

// The questionnaire by itself.
const qs: Question[] = [
  { key: 'kind', ask: 'Kind?', kind: 'one', needed: true, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
  { key: 'parts', ask: 'Parts?', kind: 'many', initial: { from: 'kind', by: { a: ['x'], b: ['y'] } }, other: 'Another', options: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }] },
  { key: 'why', ask: 'Why X?', kind: 'text', needed: true, when: { key: 'parts', is: ['x'] } },
]
check('what a question begins with follows an earlier answer, until it is answered itself', String(answerTo(qs, 'parts', { kind: 'b' })) === 'y' && String(answerTo(qs, 'parts', { kind: 'b', parts: [] })) === '')
check('a question that depends on an answer comes and goes with it', asked(qs, { kind: 'a' }).length === 3 && asked(qs, { kind: 'b' }).length === 2 && missing(qs, { kind: 'a' })[0].key === 'why' && !missing(qs, { kind: 'b' }).length)
check('answers are checked: a choice that is not there, one of your own where it is allowed, one that is missing', !!settle(qs, { kind: 'c' }).problem && !settle(qs, { kind: 'b', parts: ['mine'] }).problem && !!settle(qs, {}).problem && !!settle(qs, 'x').problem && !!settle(qs, { kind: 'a' }).problem)

const s = await boot(18890)
try {
  const { until, work } = s, why = (p: Promise<any>) => p.then(() => '', (e: any) => e.message as string)
  const p = await s.api('POST', '/api/projects', { name: 'Tides' }), api = (m: string, path: string, body?: any) => s.api(m, path, body, { 'x-figment-project': p.id })
  const crew = () => api('GET', '/api/agents'), state = async () => JSON.stringify([await crew(), await api('GET', '/api/workflows'), (await api('GET', '/api/state')).mission])
  const pips = (await api('GET', '/api/agents?all=1')).filter((a: any) => a.duty === 'setup')
  check('a new project has Pip, who is not one of the crew', pips.length === 1 && pips[0].name === 'Pip' && !(await crew()).length)
  check('there is one quartermaster, who cannot be retired', (await why(api('POST', '/api/agents', { name: 'Two', duty: 'setup' }))).includes('already has') && (await why(api('PUT', `/api/agents/${pips[0].id}`, { archived: 1 }))).includes('built in'))

  // From answers to a crew.
  const empty = await state(), answers = { kind: 'ios', aim: 'An app that shows the tides.' }
  const plan = await api('POST', '/api/onboarding/plan', { answers }), roles = plan.setup.agents.map((a: any) => a.role)
  check('an iOS app gets a lead, front end, back end, UX and QA, and business development', ['First officer', 'Front-end developer, iOS', 'Back-end developer', 'UX and QA', 'Business development'].every(r => roles.includes(r)) && roles.length === 5, roles)
  check('a plan changes nothing', await state() === empty && plan.changes.agents.every((a: any) => a.isNew) && plan.changes.workflows[0].steps.length === 6, plan.changes.workflows)
  check('answers that do not hold are refused', (await why(api('POST', '/api/onboarding/plan', { answers: { kind: 'boat', aim: 'x' } }))).includes('not an answer') && (await why(api('POST', '/api/onboarding/plan', {}))).includes('needs an answer'))
  const shapes: string[] = []
  for (const kind of ['ios', 'web', 'service', 'words', 'other']) for (const lead of ['agent', 'me']) for (const r of [undefined, ['fe'], ['be', 'fe'], ['research'], ['research', 'writer', 'ux'], ['be', 'writer', 'bd', 'research'], ['constructor', 'Data analyst'], []]) {
    const e = await why(api('POST', '/api/onboarding/plan', { answers: { kind, aim: 'x', lead, flows: ['feature', 'market'], ...(r ? { roles: r } : {}) } })); if (e && !e.includes('Which roles')) shapes.push(`${kind} ${lead} ${r}: ${e}`)
  }
  check('every combination of kind, lead and roles gives a setup that holds together', !shapes.length, shapes)
  await api('POST', '/api/setup', plan.setup)
  const now = await crew(), lead = now.find((a: any) => a.role === 'First officer'), fe = now.find((a: any) => a.role.startsWith('Front-end')), flow = (await api('GET', '/api/workflows'))[0]
  check('the crew is there, with a lead, limits and different faces', now.length === 5 && fe.reports_to === lead.id && fe.review === 'lead' && fe.mode === 'acceptEdits' && lead.mode === 'default' && fe.day_budget === 25 && now.every((a: any) => a.cwd === p.folder && a.face && a.face !== 'pip') && new Set(now.map((a: any) => a.face)).size === 5, now)
  check('the mission is set, and the workflow can start', (await api('GET', '/api/state')).mission === answers.aim && !flow.problems.length && flow.graph.nodes.some((n: any) => n.data.agent === fe.id), flow)
  const twice = await api('POST', '/api/onboarding/plan', { answers })
  check('a second time it leaves everybody as they are', !twice.setup.agents.length && !twice.setup.workflows.length && twice.notes.length === 6, twice)

  // The document.
  const doc = await api('GET', '/api/setup'), same = await api('POST', '/api/setup/check', doc)
  check('what is read can be written back, and changes nothing', !same.mission && same.agents.length === 5 && same.agents.every((a: any) => !a.isNew && !Object.keys(a.before).length) && same.workflows.every((w: any) => !w.changed), same)
  const before = await state(), bad = async (b: any, word: string) => { const e = await why(api('POST', '/api/setup', b)); return e.includes(word) || `${word}: ${e}` }
  const said = await Promise.all([
    bad({ agents: [{ name: 'New', goal: 'x' }, { name: 'Lost', reports_to: 'Nobody' }] }, 'not in the crew'), bad({ agents: [{ name: lead.name, reports_to: fe.name }] }, 'report to itself'), bad({ agents: [{ name: 'New', allow: ['Bash'] }] }, 'allow'), bad({ agents: [{ name: 'New', cwd: '/etc' }] }, 'cwd'), bad({ agents: [{ name: 'New', duty: 'journal' }] }, 'duty'),
    bad({ agents: [{ name: 'New', mode: 'bypassPermissions' }] }, 'mode'), bad({ agents: [{ name: 'New' }, { name: 'new' }] }, 'twice'), bad({ agents: [{ name: 'New', review: 'lead' }] }, 'reports to nobody'), bad({}, 'empty'), bad({ mission: 'Other', workflows: [{ name: 'W', nodes: [{ id: 's', type: 'start' }, { id: 'a', type: 'agent', data: { agent: 'Nobody', brief: 'x' } }], edges: [] }] }, 'not in the crew'),
    bad({ mission: 'Other', agents: [{ name: 'New' }], workflows: [{ name: 'W', nodes: [{ id: 's', type: 'start' }, { id: 'a', type: 'agent', data: { agent: 'New', brief: 'x' } }], edges: [] }] }, 'would not run'),
  ])
  check('a setup with a fault is refused by name', said.every(x => x === true), said.filter(x => x !== true))
  check('and leaves nothing behind', await state() === before)
  await api('POST', '/api/setup', { agents: [{ name: lead.name, reports_to: '' }, { name: fe.name.toUpperCase(), goal: 'Another goal' }] })
  const fe2 = (await crew()).find((a: any) => a.id === fe.id); check('only the fields that are named change', fe2.goal === 'Another goal' && fe2.name === fe.name && fe2.instructions === fe.instructions && fe2.reports_to === lead.id && (await crew()).length === 5)
  check('the guide names every kind of step', await api('GET', '/api/setup/guide').then(async g => (await api('GET', '/api/node-types')).every((t: any) => g.text.includes(`**${t.type}**`))))

  // Agents only propose.
  const queue = async () => (await api('GET', '/api/attention')).items.filter((i: any) => i.kind === 'setup')
  const t = await api('POST', '/api/tasks', { title: 'Grow', agent_id: fe.id, brief: `proposes ${JSON.stringify({ agents: [{ name: fe.name, mode: 'auto', day_budget: 0 }] })}` })
  const [ask] = await until('the proposal', async () => { const q = await queue(); return q.length && q })
  const held = (await crew()).find((a: any) => a.id === fe.id), id = Number(ask.link.split('/').pop()), open = await api('GET', `/api/proposals/${id}`)
  check('an agent that wants more rights gets none by asking', held.mode === 'acceptEdits' && held.day_budget === 25)
  check('the captain sees what would change, on the bridge and in full', ask.level === 'decide' && open.author === fe.name && open.changes.agents[0].before.mode === 'acceptEdits' && open.changes.agents[0].agent.mode === 'auto', open)
  await until('the task to end', async () => ['done', 'review'].includes((await api('GET', `/api/tasks/${t.id}`)).status))
  await api('POST', `/api/proposals/${id}/answer`, { yes: false, note: 'Not yet.' })
  check('declined: nothing changes, and the task keeps the answer', (await crew()).find((a: any) => a.id === fe.id).mode === 'acceptEdits' && !(await queue()).length && (await api('GET', `/api/tasks/${t.id}`)).commentList.some((c: any) => c.body.includes('Not yet.')))
  check('a proposal is answered once', (await why(api('POST', `/api/proposals/${id}/answer`, { yes: true }))).includes('not open'))
  const smug = await api('POST', '/api/threads', { prompt: `proposes ${JSON.stringify({ agents: [{ name: 'New', allow: ['Bash'] }] })}`, cwd: p.folder }), w0 = await s.watch(smug.id)
  await until('the refusal', async () => w0.view?.state === 'ready' && w0.list().some(i => i.kind === 'result')); check('a proposal cannot carry tools that run without asking', !(await queue()).length && !(await crew()).some((a: any) => a.name === 'New'), [await queue(), (await crew()).map((a: any) => a.name)]); w0.close()

  // Standing orders.
  const order = { name: 'After work', when: { event: 'task.done', agent: lead.name, kind: 'task' }, start: { workflow: 'Note it', text: 'Look.' }, max_per_hour: 4 }, note = { name: 'Note it', nodes: [{ id: 's', type: 'start' }, { id: 't', type: 'text', data: { text: 'Heard: {{input}}' } }], edges: [{ from: 's', port: 'out', to: 't' }] }
  const tick = { name: 'Each second', when: { cron: '* * * * * *' }, start: { agent: lead.name, title: 'Tick' } }
  const tried = await api('POST', '/api/setup/check', { workflows: [note], orders: [order, tick] }); await new Promise(r => setTimeout(r, 2200))
  check('a standing order that is only tried out starts nothing', tried.orders.length === 2 && (await api('GET', '/api/triggers')).length === 1 && !(await api('GET', '/api/tasks')).some((x: any) => x.title === 'Tick'))
  await api('POST', '/api/setup', { workflows: [note], orders: [order, { name: 'Weekly', when: { cron: '0 9 * * 1' }, start: { agent: lead.name, title: 'Look around' } }] })
  const again = await api('POST', '/api/setup/check', await api('GET', '/api/setup')); check('orders are read and written back the same, and a schedule is running', again.orders.length === 2 && again.orders.every((o: any) => !o.changed) && (await api('GET', '/api/triggers')).find((x: any) => x.name === 'Weekly').next_at > Date.now(), again.orders)
  check('orders that lead nowhere, and the one that keeps the log, are refused', (await why(api('POST', '/api/setup', { orders: [{ ...order, start: { workflow: 'None' } }] }))).includes('no workflow') && (await why(api('POST', '/api/setup', { orders: [{ ...tick, when: { cron: 'x' } }] }))).includes('schedule') && (await why(api('POST', '/api/setup', { orders: [{ ...order, name: 'Keep the log' }] }))).includes('only the person'))
  const own = await api('POST', '/api/tasks', { title: 'Small thing', agent_id: lead.id, brief: 'x' }); await until('the review', async () => (await api('GET', `/api/tasks/${own.id}`)).status === 'review')
  check('work that is handed in does not start it yet', !(await api('GET', '/api/flows')).length); await api('POST', `/api/tasks/${own.id}/review`, { verdict: 'accept' })
  check('work that is accepted does', !!await until('the workflow', async () => (await api('GET', '/api/flows')).some((f: any) => f.started_by === 'After work' && f.status === 'done' && f.result.includes('Heard: Look.'))))

  // Pip.
  const q = await s.api('POST', '/api/projects', { name: 'Tide app' }), Q = (m: string, path: string, body?: any) => s.api(m, path, body, { 'x-figment-project': q.id })
  const chat = await Q('POST', '/api/onboarding/talk', { answers: { kind: 'ios' } }), w = await s.watch(chat.id)
  const [offer] = await until('Pip\'s proposal', async () => { const x = (await Q('GET', '/api/attention')).items.filter((i: any) => i.kind === 'setup'); return x.length && w.view.state === 'ready' && x })
  const sys = s.mock.seen.map((m: any) => JSON.stringify(m.system ?? '')).find(x => x.includes('quartermaster of Figment'))
  check('Pip is told who they are, and what was filled in', !!sys?.includes('Tide app') && s.mock.seen.some((m: any) => JSON.stringify(m.messages).includes('An iOS app')))
  check('Pip drafts from the templates, and nobody is signed on yet', offer.agent_name === 'Pip' && !(await Q('GET', '/api/agents')).length)
  check('another project does not see it', !(await queue()).length)
  const turns = w.list().filter(i => i.kind === 'result').length
  await Q('POST', `/api/proposals/${offer.link.split('/').pop()}/answer`, { yes: true })
  check('accepted: the crew is there', (await Q('GET', '/api/agents')).length === 5 && (await Q('GET', '/api/workflows')).length === 1)
  await until('Pip to hear of it', async () => w.list().filter(i => i.kind === 'result').length > turns); check('and Pip hears of it', w.list().some(i => i.kind === 'user' && i.text?.includes('I accepted your proposal'))); w.close()
  check('what is built in stays out of the crew of a copy', (await s.api('POST', '/api/projects', { name: 'Copy', crew_from: q.id }).then((c: any) => s.api('GET', '/api/agents?all=1', undefined, { 'x-figment-project': c.id }))).filter((a: any) => a.duty === 'setup').length === 1)
  const named = await s.api('POST', '/api/agents', { name: 'Pip', cwd: work }); check('somebody else may be called Pip', named.name === 'Pip')
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
