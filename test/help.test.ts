// An agent that needs the captain to do something asks, waits with its work in hand, and goes on with the answer.
import { WebSocket } from 'ws'
import { boot, check, failures } from './harness.ts'
const s = await boot(18965), { api, until, work } = s
const queue = async () => (await api('GET', '/api/attention')).items as any[], task = (id: number) => api('GET', `/api/tasks/${id}`)
const status = (id: number, want: string) => until(`T-${id} to be ${want}`, async () => { const t = await task(id); return t.status === want && t }) as Promise<any>
const why = (p: Promise<any>) => p.then(() => '', e => e.message as string), wait = (ms: number) => new Promise(r => setTimeout(r, ms))
try {
  const kim = await api('POST', '/api/agents', { name: 'Kim', cwd: work, review: 'none', mode: 'dontAsk' })
  const ask = async (brief: string, agent = kim.id) => { const t = await api('POST', '/api/tasks', { title: brief.slice(0, 60), brief, agent_id: agent }); const c: any = await until('the card', async () => (await queue()).find(i => i.kind === 'help' && i.task === t.id)); return [t, c, `/api/threads/${c.thread}/asks/${c.ask.id}`] as const }
  const [[a, ca], [b, cb], [c, cc, at]] = await Promise.all([ask('It needs a hand.'), ask('This needs a hand as well.'), ask('It needs a hand with “echo made-$((40+2)) | tee made.txt”.')])
  check('a request for help is a decision, with what to do and why', ca.level === 'decide' && ca.line === 'Restart the web server' && ca.ask.input.why.includes('settings') && ca.acts.map((x: any) => x.id).join() === 'done,wont', ca)
  check('the run waits, it is not over', (await task(a.id)).status === 'running')
  await api('POST', '/api/attention/settle', { key: ca.key, act: 'done', note: 'It took two tries.' }); const da = await status(a.id, 'done'); check('done: the agent goes on in the same run, with the note', da.runList.length === 1 && da.runList[0].summary.includes('It took two tries.'), da.runList)
  await api('POST', '/api/attention/settle', { key: cb.key, act: 'wont', note: 'Not today.' }); const db = await status(b.id, 'blocked'); check('refused: it hears why, and hands in as blocked', db.runList[0].summary.includes('Not today.') && db.runList[0].summary.includes('Do not ask for the same again'), db.runList[0].summary)

  // a command, in a terminal of the captain's
  const [t1, t2] = [await api('POST', `${at}/terminal`), await api('POST', `${at}/terminal`)]; check('there is one terminal for it', t1.id === t2.id && (await api('GET', '/api/terms')).length === 1 && (await queue()).find(i => i.key === cc.key).ask.term === t1.id)
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws`, { headers: { cookie: `figment_local=${s.cookie}`, origin: s.base } }); let seen = ''; ws.on('message', d => { const m = JSON.parse(String(d)); if (m.t === 'term') seen += m.d }); await new Promise(r => ws.on('open', r)); ws.send(JSON.stringify({ t: 'term', id: t1.id }))
  await until('the command to be typed', async () => seen.includes('tee made.txt')); await wait(1000); check('it is typed in, not run', !seen.includes('made-42'), seen)
  ws.send(JSON.stringify({ t: 'type', id: t1.id, d: '\r' })); await until('it to run', async () => seen.includes('made-42')); ws.close()
  await api('POST', at, { decision: 'allow', terminal: true }); const dc = await status(c.id, 'done'); check('the agent sees what the terminal shows, as plain text', dc.runList[0].summary.includes('made-42') && !dc.runList[0].summary.includes('\x1b'), dc.runList[0].summary)
  check('it is answered once', (await why(api('POST', `${at}/terminal`))).includes('not waiting') && !(await queue()).some(i => i.key === cc.key))
  const bad = await api('POST', '/api/tasks', { title: 'Two lines', brief: 'It needs a hand with “echo one⏎echo two”.', agent_id: kim.id }), dd = await status(bad.id, 'blocked'); check('a command that would start by itself is refused', dd.runList[0].summary.includes('on one line'), dd.runList[0].summary)

  // time, and stopping
  const ann = await api('POST', '/api/agents', { name: 'Ann', cwd: work, review: 'none', timeout_min: 0.15 }), [e, ce] = await ask('It needs a hand, slowly.', ann.id)
  await wait(11_000); check('waiting for the captain does not use up the time limit', (await task(e.id)).status === 'running' && (await queue()).some(i => i.key === ce.key)); await api('POST', '/api/attention/settle', { key: ce.key, act: 'done' }); await status(e.id, 'done')
  const [f, cf] = await ask('It needs a hand, and is stopped.'); await api('PUT', `/api/tasks/${f.id}`, { status: 'canceled' }); await until('the card to go', async () => !(await queue()).some(i => i.key === cf.key)); check('a stopped run takes its request back', true)
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
