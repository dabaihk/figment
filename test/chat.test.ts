import { existsSync, readFileSync } from 'node:fs'
import { boot, check, failures } from './harness.ts'
const s = await boot(18810), { api, until, watch, turn, work } = s
try {
  const { id } = await api('POST', '/api/threads', { prompt: 'Hello there', cwd: work })
  const w = await watch(id)
  await until('first turn', async () => w.view?.state === 'ready')
  const kinds = w.list().map(i => i.kind).join()
  check('a turn shows user, thinking, text and result once each', kinds === 'user,thinking,text,result', kinds)
  const cost1 = w.list().find(i => i.kind === 'result')?.meta.cost
  await api('POST', `/api/threads/${id}/send`, { text: 'Hello again' })
  await until('second turn', async () => w.list().filter(i => i.kind === 'result').length === 2)
  const costs = w.list().filter(i => i.kind === 'result').map(i => i.meta.cost)
  check('each turn has its own cost', cost1 > 0 && Math.abs(costs[1] - costs[0]) < costs[0] * 0.6, costs)
  check('text arrives as a stream', w.deltas > 10, w.deltas)

  await api('POST', `/api/threads/${id}/send`, { text: 'Write a file' })
  const ask: any = await until('permission request', async () => w.view.asks[0])
  check('writing a file asks first', ask.kind === 'permission' && ask.tool === 'Write' && !existsSync(`${work}/hello.txt`), ask)
  check('the request is in the inbox', (await api('GET', '/api/state')).asks.length === 1)
  await turn(w, () => api('POST', `/api/threads/${id}/asks/${ask.id}`, { decision: 'deny', message: 'declined for now' }))
  check('a refused file is not written', !existsSync(`${work}/hello.txt`))
  await api('POST', `/api/threads/${id}/send`, { text: 'Write a file please' })
  const ask2: any = await until('second request', async () => w.view.asks[0])
  await turn(w, () => api('POST', `/api/threads/${id}/asks/${ask2.id}`, { decision: 'allow' }))
  check('an allowed file is written', existsSync(`${work}/hello.txt`) && readFileSync(`${work}/hello.txt`, 'utf8').startsWith('export const title'))
  const tool = w.list().filter(i => i.kind === 'tool').at(-1)
  check('the tool card carries its input and result', tool?.tool.name === 'Write' && tool.tool.input.content && tool.tool.done && !tool.tool.error, tool)

  await api('POST', `/api/threads/${id}/send`, { text: 'Please ask me something' })
  const q: any = await until('question', async () => w.view.asks[0])
  check('a question reaches the page', q.kind === 'question' && q.input.questions[0].options.length === 2, q)
  await turn(w, () => api('POST', `/api/threads/${id}/asks/${q.id}`, { decision: 'allow', answers: { 'Which colour should the button be?': 'Green' } }))
  check('the answer reaches Claude', w.list().filter(i => i.kind === 'text').at(-1)?.text.includes('Green'), w.list().filter(i => i.kind === 'text').at(-1))
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
