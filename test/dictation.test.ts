// Dictation: what the browser misheard is put right, and nothing else happens to it.
import { boot, check, failures } from './harness.ts'
const s = await boot(18915), { api, mock } = s
const refused = (f: Promise<any>) => f.then(() => 0, e => e.status as number)
try {
  await api('POST', '/api/agents', { name: 'Yuna', role: 'Engineer', cwd: s.work, goal: 'x' })
  const before = (await api('GET', '/api/threads')).length
  check('a misheard term is corrected', (await api('POST', '/api/dictation', { text: 'ask cloud code about it' })).text === 'ask Claude Code about it')
  const sent = mock.seen.find(b => JSON.stringify(b.messages).includes('<dictated>')), text = JSON.stringify(sent?.messages)
  check('the model knows the crew and the branch', /Names in use: [^\\]*Yuna/.test(text) && /Names in use: [^\\]*main/.test(text), text)
  check('it takes one call, not another to name a session', mock.seen.length === 1, mock.seen.length)
  check('it is a small model without tools', /haiku/.test(sent.model) && !(sent.tools ?? []).length, [sent.model, sent.tools?.length])
  check('a reply that is no correction is thrown away', (await api('POST', '/api/dictation', { text: 'answer me this' })).text === 'answer me this')
  check('it leaves no session behind', (await api('GET', '/api/threads')).length === before)
  const n = mock.seen.length; check('silence costs nothing', (await api('POST', '/api/dictation', { text: '  ' })).text === '' && mock.seen.length === n)
  check('a folder outside the allowed ones is refused', await refused(api('POST', '/api/dictation', { text: 'x', cwd: '/etc' })) >= 400)
  check('a text that is too long is refused', await refused(api('POST', '/api/dictation', { text: 'x'.repeat(6001) })) === 400)
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
