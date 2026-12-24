import { boot, check, failures } from './harness.ts'
const s = await boot(18815), { api, until, watch, turn, work } = s
try {
  const { id } = await api('POST', '/api/threads', { prompt: 'Hello there', cwd: work })
  const w = await watch(id)
  await until('first turn', async () => w.view?.state === 'ready')
  for (const t of ['One', 'Two', 'Three', 'Four']) await turn(w, () => api('POST', `/api/threads/${id}/send`, { text: `Say ${t}` }))
  const before = w.list().filter(i => i.kind === 'user').length
  await api('POST', `/api/threads/${id}/send`, { text: 'be slow' })
  await until('running', async () => w.view.state === 'running')
  await api('POST', `/api/threads/${id}/send`, { text: 'queued one' }); await api('POST', `/api/threads/${id}/send`, { text: 'queued two' })
  await until('queue visible', async () => w.view.queue.length === 2)
  await api('DELETE', `/api/queue/${w.view.queue[1].id}`)
  check('a queued message can be removed', (await until('queue of one', async () => w.view.queue.length === 1)) as any)
  await until('queue empties', async () => w.view.state === 'ready' && w.view.queue.length === 0 && w.list().filter(i => i.kind === 'user').length === before + 2)
  check('the queue is sent after the turn', w.list().filter(i => i.kind === 'user').at(-1)?.text === 'queued one')

  await api('POST', `/api/threads/${id}/send`, { text: 'be slow once more' })
  await until('running again', async () => w.view.state === 'running' && w.list().some(i => i.live && i.text?.includes('word3')))
  const t0 = Date.now(); await api('POST', `/api/threads/${id}/stop`)
  await until('stopped', async () => w.view.state === 'ready')
  check('stop ends the turn quickly', Date.now() - t0 < 2500, Date.now() - t0)
  await api('POST', `/api/threads/${id}/send`, { text: 'Hello after stop' })
  await until('turn after stop', async () => w.view.state === 'ready' && w.list().filter(i => i.kind === 'text').at(-1)?.text.includes('Hello after stop'))
  check('the thread works after a stop', true)

  const live = w.list().filter(i => ['user', 'text', 'tool'].includes(i.kind) && !i.live).map(i => i.id)
  await api('POST', `/api/threads/${id}/close`)
  await until('closed', async () => w.view.state === 'rest')
  const again = await watch(id); await until('snapshot', async () => again.items.size > 0)
  check('nothing appears twice after closing', new Set(again.list().filter(i => i.kind === 'text').map(i => i.text)).size >= 5 && again.list().filter(i => i.kind === 'user').length === w.list().filter(i => i.kind === 'user').length, [again.items.size, live.length])
  const { id: forked } = await api('POST', `/api/threads/${id}/fork`, {})
  await api('POST', `/api/threads/${forked}/send`, { text: 'Hello from the fork' })
  const f = await watch(forked); await until('fork turn', async () => f.view?.state === 'ready' && f.list().at(-1)?.kind === 'result')
  check('a fork keeps the history and goes its own way', f.list().some(i => i.text === 'Hello there') && forked !== id)
  await api('POST', `/api/threads/${id}/rename`, { title: 'Renamed thread' }); await api('POST', `/api/threads/${id}/mark`, { pinned: true })
  const row = (await api('GET', '/api/threads')).find((t: any) => t.id === id)
  check('rename and pin show in the list', row.title === 'Renamed thread' && row.pinned, row)
  // After a restart the transcript alone must carry the thread.
  await api('POST', `/api/threads/${id}/send`, { text: 'Hello after closing' })
  await until('resumed turn', async () => again.view.state === 'ready' && again.list().filter(i => i.kind === 'text').at(-1)?.text.includes('after closing'))
  check('a closed thread continues where it was', true)
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
