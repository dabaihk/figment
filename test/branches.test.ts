// Side chats and forks: split off, keep to themselves, and come back only as a note.
import { boot, check, failures } from './harness.ts'
const s = await boot(18865), { api, until, watch, turn, work } = s, texts = (w: any) => w.list().filter((i: any) => i.kind === 'text').map((i: any) => i.text), why = (p: Promise<any>) => p.then(() => '', (e: any) => e.message)
const seen = (word: string) => s.mock.seen.filter((b: any) => b.tools?.length && JSON.stringify(b.messages).includes(word))
try {
  const { id } = await api('POST', '/api/threads', { prompt: 'Hello main', cwd: work }), w = await watch(id); await until('turn', async () => w.view?.state === 'ready')
  await api('POST', `/api/threads/${id}/send`, { text: 'be slow' }); await until('working', async () => w.view.state === 'running' && w.list().some((i: any) => i.live && i.text?.includes('word2')))
  const { id: a } = await api('POST', `/api/threads/${id}/side`, { text: 'Which port do we use?' }), wa = await watch(a)
  await until('the side answers', async () => wa.view?.state === 'ready' && texts(wa).at(-1)?.includes('Which port'))
  check('a side chat answers while the main chat works', w.view.state === 'running' || w.list().filter((i: any) => i.kind === 'result').length === 2)
  await until('main done', async () => w.view.state === 'ready')
  check('it knows the main chat, which never sees it', wa.list().some((i: any) => i.text === 'Hello main') && !w.list().some((i: any) => i.text?.includes('Which port')))
  check('the instructions for the side are not shown', !wa.list().some((i: any) => i.text?.includes('This is a side chat')) && JSON.stringify(seen('Which port')[0].messages).includes('This is a side chat'))
  const m0 = seen('be slow')[0], a0 = seen('Which port')[0]
  check('it uses what is cached of the main chat', JSON.stringify(m0.tools) === JSON.stringify(a0.tools) && JSON.stringify(m0.system) === JSON.stringify(a0.system), [m0.tools.length, a0.tools.length])
  check('the main chat marks where it left', w.view.branches.length === 1 && w.view.branches[0].id === a && w.list().some((i: any) => i.id === w.view.branches[0].at), w.view.branches)
  const calls = s.mock.seen.length; await api('POST', `/api/threads/${a}/back`, { how: 'answer' })
  await until('the note', async () => w.list().some((i: any) => i.tone === 'back')); await new Promise(r => setTimeout(r, 500))
  check('bringing back adds a note and wakes nobody', w.view.state === 'ready' && w.list().at(-1).meta.from === a && w.list().at(-1).text.includes('Which port') && !s.mock.seen.slice(calls).some((b: any) => JSON.stringify(b.messages).includes('<side-chat')), w.list().at(-1))
  check('a side chat that came back is put away', (await api('GET', '/api/threads')).find((t: any) => t.id === a).archived && w.view.branches[0].merged)
  // The note must outlive the process.
  await api('POST', `/api/threads/${id}/close`); await until('rest', async () => w.view.state === 'rest')
  await turn(w, () => api('POST', `/api/threads/${id}/send`, { text: 'Tell me what came back' }))
  check('Claude reads the note with the next message, also after a restart', texts(w).at(-1).includes('Which port'), texts(w).at(-1))
  const again = await api('POST', `/api/threads/${id}/side`, { text: 'Sum this up' }), wb = await watch(again.id); await until('b', async () => wb.view?.state === 'ready' && texts(wb).at(-1)?.includes('Sum this'))
  await api('POST', `/api/threads/${again.id}/back`, { how: 'summary' }); await until('summary', async () => w.list().some((i: any) => i.tone === 'back' && i.text === 'Summary: use port 8080.')); check('a summary can come back instead', true)
  const c = await api('POST', `/api/threads/${id}/side`, { text: 'Throw me away' }); await api('POST', `/api/threads/${c.id}/discard`); await until('gone', async () => w.view.branches.find((b: any) => b.id === c.id)?.archived)
  check('a discarded side chat leaves no trace in the main chat', !w.list().some((i: any) => i.text?.includes('Throw me')) && !w.view.branches.find((b: any) => b.id === c.id).merged)
  const first = w.list().find((i: any) => i.kind === 'text').id, f = await api('POST', `/api/threads/${id}/fork`, { upTo: first }), wf = await watch(f.id); await until('fork', async () => wf.items.size > 0)
  check('a fork from an earlier point leaves out what came later', wf.list().some((i: any) => i.text === 'Hello main') && !wf.list().some((i: any) => i.text === 'be slow'))
  check('only a branch can be brought back', (await why(api('POST', `/api/threads/${id}/back`, { how: 'answer' }))).includes('not a branch'))
  // Claude's own detours
  await turn(w, () => api('POST', `/api/threads/${id}/send`, { text: 'Please make a detour' })); const d = w.view.branches.at(-1)
  check('Claude can take a detour and gets only its result', texts(w).at(-1).includes('The detour said') && texts(w).at(-1).includes('Look up the port') && d.title === 'Look up the port' && d.merged, texts(w).at(-1))
  check('the steps stay out of the main conversation', !JSON.stringify(s.mock.seen.at(-1).messages).includes('This is a side chat'))
  await turn(w, () => api('POST', `/api/threads/${id}/send`, { text: 'Please make a detour, disposable' })); check('a disposable detour says only that it worked', /Done\. /.test(texts(w).at(-1)), texts(w).at(-1))
  for (let i = 0; i < 3; i++) { const f = await api('POST', '/api/threads', { prompt: 'Please make a detour', cwd: work }), wn = await watch(f.id); await until('a first detour', async () => wn.view?.state === 'ready' && wn.list().some((x: any) => x.kind === 'result')); check(`a detour works in the first moment of a session (${i + 1})`, texts(wn).at(-1)?.includes('Look up the port'), texts(wn).at(-1)); wn.close() }
  const agent = await api('POST', '/api/agents', { name: 'Bo', cwd: work, review: 'none', mode: 'default' }), t = await api('POST', '/api/tasks', { title: 'Look around', brief: 'Say hello, then make a detour.', agent_id: agent.id })
  const done: any = await until('agent', async () => { const x = await api('GET', `/api/tasks/${t.id}`); return x.status === 'done' && x }); check('agents have it too, and still hand in their task', done.runList.length === 1 && done.runList[0].summary.includes('Look up the port'), done.runList)
  const own = (await api('GET', '/api/threads')).filter((x: any) => x.parentId === done.runList[0].thread_id)
  check('what a detour costs counts for the run', own.length === 1 && own[0].agentId === agent.id && done.runList[0].cost > own[0].cost && own[0].cost > 0, [done.runList[0].cost, own.map((x: any) => x.cost)])
  await api('POST', `/api/threads/${id}/send`, { text: 'Please make a detour for long' }); await until('long detour', async () => w.view.branches.at(-1).title === 'Be extremely slow' && w.view.branches.at(-1).state === 'running')
  if (process.env.LONG) { const at = Date.now(); await until('its end', async () => w.view.state === 'ready' && texts(w).at(-1).includes('The detour said'), 110_000); check(`a detour of ${Math.round((Date.now() - at) / 1000)} s comes back`, texts(w).at(-1).includes('word'), texts(w).at(-1)) }
  else { await api('POST', `/api/threads/${id}/stop`); await until('both stop', async () => w.view.state === 'ready' && w.view.branches.at(-1).state === 'rest'); check('stopping the main chat stops its detour', true) }
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
