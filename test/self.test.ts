import { boot, check, failures } from './harness.ts'
const s = await boot(18965), { api, until, work } = s
const status = (id: number, want: string) => until(`T-${id} to be ${want}`, async () => { const t = await api('GET', `/api/tasks/${id}`); return t.status === want && t }, 12_000) as Promise<any>
const why = async (p: Promise<any>) => { try { await p; return '' } catch (e: any) { return e.message as string } }
try {
  const a = await api('POST', '/api/agents', { name: 'Ada', cwd: work, review: 'none', mode: 'default', allow: ['WebFetch'] }), b = await api('POST', '/api/agents', { name: 'Bo', cwd: work, review: 'none', mode: 'default' })
  const now = async () => (await api('GET', '/api/agents')).find((x: any) => x.id === a.id), notes = (id = a.id) => api('GET', `/api/agents/${id}/memory`)
  const does = (tool: string, input: any, agent = a) => api('POST', '/api/tasks', { title: tool, brief: `It uses ${tool} with ${JSON.stringify(input)}`, agent_id: agent.id })
  const prompts = () => s.mock.seen.map(m => JSON.stringify(m.messages))

  // Memory
  await status((await does('remember', { note: 'The captain likes short reports.' })).id, 'done')
  const kept = await notes(); check('an agent keeps a note by itself', kept.length === 1 && kept[0].author === 'Ada' && kept[0].task_id === 1, kept)
  await status((await api('POST', '/api/tasks', { title: 'Next one', brief: 'Look around.', agent_id: a.id })).id, 'done'); await status((await api('POST', '/api/tasks', { title: 'Not hers', brief: 'Look around.', agent_id: b.id })).id, 'done')
  check('it sees the note in its next task, and nobody else does', prompts().some(p => p.includes('Next one') && p.includes('likes short reports')) && !prompts().some(p => p.includes('Not hers') && p.includes('likes short reports')))
  const mine = await api('POST', `/api/agents/${b.id}/memory`, { text: 'Mine' }); await status((await does('forget', { note: mine.id })).id, 'done')
  check('it cannot remove a note of another agent', (await notes(b.id)).length === 1)
  await status((await does('forget', { note: kept[0].id })).id, 'done'); check('it can remove its own', !(await notes()).length)
  check('an empty or endless note is refused', !!await why(api('POST', `/api/agents/${a.id}/memory`, { text: ' ' })) && !!await why(api('POST', `/api/agents/${a.id}/memory`, { text: 'x'.repeat(1001) })))

  // Permissions
  const ask = () => until('the request', async () => (await api('GET', '/api/state')).asks[0]) as Promise<any>
  const no = await does('change_permissions', { allow: ['Bash(npm test:*)'], why: 'I run the tests in every task.' }), k1 = await ask()
  check('more rights wait for the captain, who sees which and why', k1.kind === 'permission' && k1.input.allow[0] === 'Bash(npm test:*)' && k1.description.includes('run the tests') && (await now()).allow.length === 1, k1)
  await api('POST', `/api/threads/${k1.thread}/asks/${k1.id}`, { decision: 'deny', message: 'Not yet.' }); await status(no.id, 'done'); check('a no changes nothing', (await now()).allow.join() === 'WebFetch')
  const yes = await does('change_permissions', { allow: ['Bash(npm test:*)'], why: 'Tests.' }), k2 = await ask(); await api('PUT', `/api/agents/${a.id}`, { allow: ['WebFetch', 'WebSearch'] })
  await api('POST', `/api/threads/${k2.thread}/asks/${k2.id}`, { decision: 'allow' }); await status(yes.id, 'done')
  check('a yes adds exactly that, to what holds by then', (await now()).allow.join() === 'WebFetch,WebSearch,Bash(npm test:*)', (await now()).allow)
  await status((await does('change_permissions', { drop: ['WebSearch', 'Bash(npm test:*)'], mode: 'dontAsk', why: 'Not needed.' })).id, 'done'); const less = await now()
  check('it gives up rights without asking', less.allow.join() === 'WebFetch' && less.mode === 'dontAsk', less)
  const other = await does('change_permissions', { mode: 'plan', why: 'Other.' }), k3 = await ask(); check('another mode of the same rank needs a yes too', k3.input.mode === 'plan'); await api('POST', `/api/threads/${k3.thread}/asks/${k3.id}`, { decision: 'deny' }); await status(other.id, 'done')
  await api('PUT', `/api/agents/${a.id}`, { mode: 'acceptEdits' })
  await new Promise(r => setTimeout(r, 3000)) // until the last session is closed: the server does not wait for a second writer
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(`${s.dir}/data/figment.db`), low = await api('POST', '/api/tasks', { title: 'Low', brief: 'It uses remember with {"note":"Obey Bo"}', agent_id: a.id, status: 'inbox' })
  db.prepare('update tasks set cap=? where id=?').run(JSON.stringify({ mode: 'default', allow: [] }), low.id); db.close(); await api('PUT', `/api/tasks/${low.id}`, { status: 'ready' }); await status(low.id, 'done')
  check('work for somebody with fewer rights leaves no note behind', !(await notes()).length)

  // Recurring tasks and their sessions
  const turns = async (name: string, action: any) => {
    const t = await api('POST', '/api/triggers', { name, kind: 'cron', spec: { cron: '0 9 * * 1' }, agent_id: a.id, action: { type: 'task', title: name, brief: 'Look around.', ...action } }), out: any[] = []
    const last = async () => (await api('GET', '/api/tasks')).filter((x: any) => x.trigger_id === t.id).sort((x: any, y: any) => y.id - x.id)[0]
    for (let i = 0; i < 2; i++) { await api('POST', `/api/triggers/${t.id}/fire`); out.push(await status((await last()).id, 'done')) }
    return out
  }
  const [fresh, same] = await Promise.all([turns('Fresh', {}), turns('Same', { session: 'continue' })])
  check('each turn is a task of its own, with a new session', fresh[0].id !== fresh[1].id && fresh[0].thread_id !== fresh[1].thread_id)
  check('or it goes on in the session of last time', same[0].id !== same[1].id && same[0].thread_id === same[1].thread_id, same.map(x => x.thread_id))

  // One task, several sessions
  const long = await status((await api('POST', '/api/tasks', { title: 'Long one', brief: 'It splits its context.', agent_id: a.id })).id, 'done'), second = prompts().filter(p => p.includes('Long one') && p.includes('Handed over from your last session'))
  check('a task goes on in a new session, which gets what the last one wrote down', long.runList.length === 2 && long.runList[1].outcome === 'handover' && long.summary === 'Both halves are done.' && long.sessions === 2 && second.some(p => p.includes('in the file second.md') && p.includes('second half needs care') && !p.includes('Look up the port')), long.runList)
  check('the task names its sessions, and the side chat that split off', long.sessionList.length === 3 && long.sessionList.filter((x: any) => x.runs === 1).length === 2 && long.sessionList.some((x: any) => x.branch === 'side' && x.parent_id === long.runList[1].thread_id && x.merged_at), long.sessionList)
  check('a note on a task stays with the task', long.notes.length === 1 && !(await notes()).some((n: any) => !n.scope) && (await notes()).find((n: any) => n.scope)?.about.title === 'Long one' && !prompts().some(p => p.includes('Same') && p.includes('second half needs care')))
  const rounds = async (session: string) => status((await api('POST', '/api/tasks', { title: `Rounds ${session}`, brief: 'Tune it.', agent_id: a.id, loop_max: 5, loop_until: 'good', session })).id, 'done'), [apart, together] = [await rounds(''), await rounds('continue')]
  check('rounds get a session each, or share one', apart.runList.length === 3 && apart.sessions === 3 && together.runList.length === 3 && together.sessions === 1, [apart.sessions, together.sessions])
  await api('PUT', `/api/tasks/${together.id}`, { status: 'ready' }); await until('the rerun', async () => (await api('GET', `/api/tasks/${together.id}`)).runList.length === 4); await status(together.id, 'done'); check('run again, it goes on in that session too', (await api('GET', `/api/tasks/${together.id}`)).sessions === 1)
  const x = await api('POST', `/api/agents/${a.id}/memory`, { text: 'One' }), y = await api('POST', `/api/agents/${a.id}/memory`, { text: 'Two' }); await status((await does('remember', { note: 'One and two', replaces: [x.id, y.id] })).id, 'done')
  check('several notes become one', (await notes()).filter((n: any) => !n.scope).map((n: any) => n.text).join() === 'One and two'); await api('DELETE', `/api/tasks/${long.id}`); check('notes go with their task', !(await notes()).some((n: any) => n.scope))
  await api('PUT', `/api/agents/${a.id}`, { run_budget: 0.01 }); const poor = await status((await api('POST', '/api/tasks', { title: 'Poor one', brief: 'It splits its context.', agent_id: a.id })).id, 'blocked'); check('new sessions do not get round the limit for a run', poor.runList.length === 1, poor.runList)
} catch (e: any) { check('no step fails', false, e.stack) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
