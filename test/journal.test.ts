// The log: written by one agent, in order of time, on a schedule and on arrival, and only when there is news.
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { boot, check, failures } from './harness.ts'
const dir = mkdtempSync('/tmp/lonevoyager-journal-')
let s = await boot(18855, dir)
try {
  await s.stop()
  const db = new DatabaseSync(`${dir}/data/lonevoyager.db`); db.exec('alter table agents drop column duty; drop table journal; drop table recaps'); db.close()
  s = await boot(18855, dir)
  const { api, until, watch, work } = s, why = (p: Promise<any>) => p.then(() => '', (e: any) => e.message)
  check('a database from before the log still opens', (await api('GET', '/api/briefing')).keeper === null)
  check('without a keeper nothing is written', (await why(api('POST', '/api/journal/write'))).includes('Nobody'))
  const nora = await api('POST', '/api/agents', { name: 'Nora', role: 'Log keeper', duty: 'journal', mode: 'dontAsk', review: 'none', cwd: work })
  check('there is one keeper at most', (await why(api('POST', '/api/agents', { name: 'Two', duty: 'journal', cwd: work }))).includes('already keeps'))
  check('a quiet time wakes nobody', (await why(api('POST', '/api/journal/write'))).includes('Nothing new') && (await api('GET', '/api/runs')).length === 0)
  const { id } = await api('POST', '/api/threads', { prompt: 'Hello, please fix the header', cwd: work }), w = await watch(id); await until('turn', async () => w.view?.state === 'ready'); await api('POST', `/api/threads/${id}/close`); await until('rest', async () => w.view?.state === 'rest')
  const first = await api('POST', '/api/attend'), again = await api('POST', '/api/attend')
  check('coming to the bridge is an arrival, staying is not', first.arrived === true && again.arrived === false)
  const b: any = await until('the log', async () => { const x = await api('GET', '/api/briefing'); return x.recap && !x.writing && x })
  check('an arrival brings a fresh recap', b.recap.body.includes('header is in review') && b.keeper.name === 'Nora')
  check('an entry outside the time covered is refused, the right one is kept', b.entries.length === 1 && Date.now() - b.entries[0].at < 180_000, b.entries)
  check('the keeper saw what was said in the session', b.entries[0].text.includes('fix the header'), b.entries[0].text)
  const run = (await api('GET', `/api/runs?agent=${nora.id}`))[0], q = await api('GET', '/api/attention')
  check('writing the log is routine: no item, no count', run.outcome === 'done' && q.items.length === 0 && q.digest.runs === 0, [q.items, q.digest.runs])
  await new Promise(r => setTimeout(r, 2000))
  check('the log does not write about itself', (await why(api('POST', '/api/journal/write'))).includes('Nothing new'))
  const t = await api('POST', '/api/triggers', { name: 'Keep the log', kind: 'cron', spec: { cron: '30 8-23/3 * * *' }, agent_id: nora.id, action: { type: 'journal' } }); await api('POST', `/api/triggers/${t.id}/fire`)
  check('a scheduled turn without news says so', (await api('GET', '/api/triggers'))[0].last_error.includes('Nothing new') && (await api('GET', `/api/runs?agent=${nora.id}`)).length === 1)
  const pages = await api('GET', '/api/journal'), md = await fetch(`${s.base}/api/journal.md`, { headers: { authorization: 'Bearer local-token-for-tests' } }).then(r => r.text())
  check('the journal reads by day, and as a file', pages.length === 1 && pages[0].recap && pages[0].entries.length === 1 && md.startsWith("# Captain's log") && md.includes('fix the header'), md)
  check('other agents and sessions have no pen', !s.mock.seen.some((m: any) => m.tools?.some((x: any) => x.name === 'mcp__crew__write_journal') && !JSON.stringify(m.messages).includes('read_chronicle')))
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop(); rmSync(dir, { recursive: true, force: true }) }
// The ship's clock, also where it jumps.
process.env.LONEVOYAGER_DATA = mkdtempSync('/tmp/lonevoyager-clock-'); process.env.LONEVOYAGER_TZ = 'America/New_York'
const { instant } = await import('../server/journal.ts')
check('times are read on the ship\'s clock', instant('2026-01-15 09:30') === Date.UTC(2026, 0, 15, 14, 30) && instant('2026-07-15 09:30') === Date.UTC(2026, 6, 15, 13, 30) && instant('2026-03-08 03:30') === Date.UTC(2026, 2, 8, 7, 30))
rmSync(process.env.LONEVOYAGER_DATA, { recursive: true, force: true })
process.exit(failures ? 1 : 0)
