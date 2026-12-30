// Bug reports: what is collected, what is taken out, and what the collector lets in.
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { collector, review } from '../ops/usage.ts'
import { boot, check, failures } from './harness.ts'

const db = new DatabaseSync(':memory:'), service = collector(db)
service.listen(19010, '127.0.0.1'); await once(service, 'listening')
const at = 'http://127.0.0.1:19010/v1/bugs', rows = () => db.prepare('select * from bugs').all() as any[]
const post = async (body: unknown, type = 'application/json') => (await fetch(at, { method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) })).status
const s = await boot(19000, undefined, false, { FIGMENT_TEST_BUGS: at })
try {
  const good = { what: 'It broke', contact: '', details: '' }
  check('the collector takes only the three texts', (await Promise.all([post({ ...good, more: 'x' }), post({ what: 'x' }), post({ ...good, what: 5 }), post({ ...good, what: ' ' }), post('null'), post('{'), post({ ...good, what: 'x'.repeat(5001) })])).every(c => c === 400))
  check('nor anything else in type, size or method', await post(good, 'text/plain') === 415 && await post({ ...good, details: 'x'.repeat(100_001) }) === 413 && (await fetch(at)).status === 404 && !rows().length)

  const errors = [
    { at: Date.UTC(2026, 0, 2), method: 'GET', path: '/api/tasks/4711', text: `500 ENOENT: no such file, open '/home/alice/secret plans/a.txt' at /srv/alice/b.txt:12` },
    { at: 'x', text: 'TypeError: x\n    at f (https://ship.example/assets/index-abc.js:1:2)\n    at https://ship.example/private?q=1 alice@example.org 192.0.2.7 sk-ant-abc123' },
    { at: 1, method: 'GET', path: '/api/alice', text: '404' },
  ]
  const { details } = await s.api('POST', '/api/bugs/details', { page: '/tasks/:id', browser: 'Test/1.0', screen: '1 x 1', errors })
  check('the details say which program, server, browser and page', /^Figment: /.test(details) && details.includes(`Node ${process.version}`) && /Claude Agent SDK \d/.test(details) && details.includes('Browser: Test/1.0, 1 x 1') && details.includes('Page: /tasks/:id'), details)
  check('errors keep what happened and where in Figment', details.includes('2026-01-02T00:00:00Z GET /api/tasks/:n 500 ENOENT') && details.includes('assets/index-abc.js:1:2'), details)
  check('paths, addresses, keys and names in addresses are out', !/alice|secret|ship\.example|192\.0|sk-ant|4711/.test(details), details)
  check('collecting sends nothing', !rows().length)
  check('nonsense from the page does no harm', /Errors on the page:\n- none/.test((await s.api('POST', '/api/bugs/details', { errors: 'x' })).details) && (await s.api('POST', '/api/bugs/details', { errors: [null] })).details)

  const crash = await s.api('PUT', '/api/agents/none', null).then(() => '', e => e.message)
  const after = (await s.api('POST', '/api/bugs/details', {})).details.split('Errors on the server:')[1]
  check('an error inside the server is in the details', !/^Something went wrong/.test(crash) || /PUT \/api\/agents\/:id: \w*Error/.test(after) && after.includes('figment/server/') && !after.includes(s.dir), { crash, after }); check('the server did crash on it', /^Something went wrong/.test(crash), crash)

  const sent = await s.api('POST', '/api/bugs', { what: ' Ünïcode \u001b[31m broke\nsecond line ', contact: 'a\nb', details: 'as shown', extra: 'no' })
  const row = rows()[0]
  check('a report arrives as it was shown, without control characters', sent.id === row?.id && row.what === 'Ünïcode [31m broke\nsecond line' && row.contact === 'a b' && row.details === 'as shown', row)
  check('one without a description stays here', await s.api('POST', '/api/bugs', { what: ' ' }).then(() => false, e => e.status === 400) && rows().length === 1)
  check('reports can be listed, read and deleted', review(db, []).includes('Ünïcode') && review(db, ['1']).includes('as shown') && /no report 9/.test(review(db, ['done', '9'])) && /deleted/.test(review(db, ['done', '1'])) && !rows().length)

  db.prepare(`insert into bugs(day,what,contact,details) values(date('now','-181 days'),'old','',''),(date('now','-179 days'),'kept','','')`).run(); collector(db)
  check('old ones go by themselves', rows().map(r => r.what).join() === 'kept')
  let codes: number[] = []; for (let i = 0; i < 200; i++) codes.push(await post(good))
  check('a flood is stopped', codes.filter(c => c === 201).length === 199 && codes.at(-1) === 429, codes.slice(-3))
  check('and the person is told', /Too many reports/.test(await s.api('POST', '/api/bugs', good).then(() => '', e => e.message)))
  service.closeAllConnections(); service.close(); await once(service, 'close')
  check('so is one whose report cannot be delivered', /could not be delivered/.test(await s.api('POST', '/api/bugs', good).then(() => '', e => e.message)))
} catch (e: any) { check(`the test ran to its end (${e.stack})`, false) } finally { await s.stop(); service.close() }
process.exit(failures ? 1 : 0)
