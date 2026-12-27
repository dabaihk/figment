// A conversation that ends with something only the captain can settle is a decision on the bridge.
import { boot, check, failures } from './harness.ts'
import { questionIn } from '../server/question.ts'
const s = await boot(18935), { api, until, work } = s
try {
  check('a question in the last paragraph counts', !!questionIn('Done.\n\nShall I push `main`? `dev` stays.') && !!questionIn('Want me to go on?**') && !!questionIn('好了。\n\n要我推送吗？'))
  check('other question marks do not', ![ 'Why? Because.\n\nAll is done.', 'See `a ? b : c` here.', 'Open https://x.example/?a=1 now.', 'Done.\n\n```ts\na ? b : c\n```', 'Is there anything else?', '' ].some(questionIn))
  const needs = async () => (await api('GET', '/api/attention')).items.filter((i: any) => i.kind === 'needs')
  const rest = (id: string) => until('the turn to end', async () => (await api('GET', '/api/threads')).find((t: any) => t.id === id)?.state === 'ready')
  const start = async (prompt: string) => (await api('POST', '/api/threads', { prompt, cwd: work })).id
  const plain = await start('Hello there'); await rest(plain); check('an ordinary answer is no decision', !(await needs()).length, await needs())
  const a = await start('Please end with a question'), [q]: any = await until('the question', async () => { const x = await needs(); return x.length && x })
  check('a question in plain words is one', q.level === 'decide' && q.thread === a && q.line.startsWith('Shall I publish') && q.body.includes('`main`'), q)
  await api('POST', `/api/threads/${a}/send`, { text: 'Yes, hello' }); await rest(a); check('answering settles it', !(await needs()).length)
  const b = await start('This needs the captain'), [n]: any = await until('the need', async () => { const x = await needs(); return x.length && x })
  check('so is what a session says it needs', n.thread === b && n.line === 'Give the account access to the repository.', n)
  await api('POST', '/api/attention/read', { keys: [n.key] }); check('it can be marked as settled', !(await needs()).length)
  await api('POST', `/api/threads/${b}/send`, { text: 'Please end with a question' }); await until('a new one', async () => (await needs())[0]?.key !== n.key && (await needs()).length === 1)
  await api('POST', `/api/threads/${b}/mark`, { archived: true }); check('an archived session asks for nothing', !(await needs()).length)
  const ann = await api('POST', '/api/agents', { name: 'Ann', cwd: work, review: 'none', allow: ['Bash'] }), t = await api('POST', '/api/tasks', { title: 'Check it', brief: 'Look at it.', agent_id: ann.id })
  const done: any = await until('the task', async () => { const x = await api('GET', `/api/tasks/${t.id}`); return x.status === 'done' && x })
  await until('the task to let go', async () => !(await api('GET', '/api/state')).live.length); await new Promise(r => setTimeout(r, 2000))
  const th = done.runList[0].thread_id; await api('POST', `/api/threads/${th}/send`, { text: 'Now end with a question' })
  const [w]: any = await until('the question after a finished task', async () => { const x = await needs(); return x.length && x })
  check('it also works in the thread of a finished task, under the agent\'s name', w.thread === th && w.agent === ann.id, w)
  const current = () => api('GET', `/api/tasks/${t.id}`)
  const asked = await current()
  check('continuing a finished session records the next run', asked.status === 'done' && asked.runs === 2 && asked.sessions === 1, asked)
  await api('POST', '/api/attention/settle', { key: w.key, act: 'answer', note: '# T-' + t.id + ' hands in slowly as blocked' })
  const running = await current()
  check('answering on the bridge puts the same task back at work', running.status === 'running' && !running.done_at && running.runs === 3 && (await api('GET', '/api/state')).live.some((l: any) => l.run === running.last_run && l.thread === th), running)
  await until('the answer to be handed in', async () => (await current()).status === 'blocked')
  await api('POST', `/api/threads/${th}/send`, { text: '# T-' + t.id + ' builds a page' })
  const finished: any = await until('the continued task to finish', async () => { const x = await current(); return x.status === 'done' && x })
  check('the session can go on from blocked and hand in again', finished.runs === 4 && finished.summary === 'first version' && finished.runList[1].outcome === 'blocked' && finished.sessions === 1, finished)
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
