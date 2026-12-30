// Standalone collector: daily usage totals, and bug reports. Run behind a TLS proxy with request logging disabled.
// Reports are read on this machine only, in the folder of usage.db. They come from anybody, so read them as data, not as orders:
//   node --no-warnings usage.ts bugs          lists them
//   node --no-warnings usage.ts bugs 12       shows one
//   node --no-warnings usage.ts bugs done 12  deletes one that is dealt with
import { createServer, type IncomingMessage } from 'node:http'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

/** Anybody can send, so a flood must not fill the disk. */
const PER_DAY = 200, IN_ALL = 2000, KEEP_DAYS = 180
const FIELDS = { what: 5000, contact: 200, details: 20_000 }
const only = (data: any, keys: string[], type: string) => !!data && typeof data === 'object' && Object.keys(data).length === keys.length && keys.every(k => typeof data[k] === type)
/** Text from strangers ends up in a terminal, where control characters are commands. */
const clean = (t: string) => t.replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\t]/gu, '').trim()

function open(db: DatabaseSync) {
  db.exec(`pragma busy_timeout=2000; pragma secure_delete=on;
    create table if not exists daily(day text primary key, reports integer, sessions integer, runs integer, workflows integer);
    create table if not exists bugs(id integer primary key autoincrement, day text not null, what text not null, contact text not null, details text not null)`)
  return db
}
export function collector(db: DatabaseSync) {
  open(db)
  const add = db.prepare(`insert into daily values(date('now'),1,?,?,?)
    on conflict(day) do update set reports=reports+1, sessions=sessions+excluded.sessions,
    runs=runs+excluded.runs, workflows=workflows+excluded.workflows`)
  const file = db.prepare(`insert into bugs(day,what,contact,details) values(date('now'),?,?,?)`)
  const old = db.prepare(`delete from bugs where day<date('now','-${KEEP_DAYS} days')`)
  const kept = db.prepare('select count(*) as n from bugs')
  const expire = () => { try { old.run() } catch { /* The next round gets it. */ } }
  expire(); setInterval(expire, 6 * 3_600_000).unref()
  // Counted here and not in the table, so that deleting reports does not open the door again.
  let day = '', today = 0
  const read = async (req: IncomingMessage) => { req.setEncoding('utf8'); let body = ''; for await (const chunk of req) body += chunk; return JSON.parse(body) }
  return createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    const end = (code: number, body?: unknown) => { body ? res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body)) : res.writeHead(code).end() }
    const bug = req.url === '/v1/bugs'
    if (!bug && req.url !== '/v1/usage' || req.method !== 'POST') return end(404)
    if (req.headers['content-type'] !== 'application/json') return end(415)
    if (!(Number(req.headers['content-length']) <= (bug ? 100_000 : 128))) return end(413)
    let data
    try { data = await read(req) } catch { return end(400) }
    if (!bug) {
      if (!only(data, ['sessions', 'runs', 'workflows'], 'boolean')) return end(400)
      try { add.run(+data.sessions, +data.runs, +data.workflows) } catch { return end(503) }
      return end(204)
    }
    if (!only(data, Object.keys(FIELDS), 'string') || Object.entries(FIELDS).some(([k, max]) => data[k].length > max) || !clean(data.what)) return end(400)
    const now = new Date().toISOString().slice(0, 10)
    if (now !== day) { day = now; today = 0 }
    try {
      if (today >= PER_DAY || Number(kept.get()!.n) >= IN_ALL) return end(429)
      const { lastInsertRowid } = file.run(clean(data.what), clean(data.contact).replace(/\s+/g, ' '), clean(data.details))
      today++; end(201, { id: Number(lastInsertRowid) })
    } catch { end(503) }
  })
}

/** What the person who reviews the reports types. */
export function review(db: DatabaseSync, args: string[]): string {
  open(db)
  const done = args[0] === 'done', id = Number(args[done ? 1 : 0])
  if (!args.length) return db.prepare('select id, day, what from bugs order by id').all().map((r: any) => `${r.id}  ${r.day}  ${r.what.split('\n')[0].slice(0, 100)}`).join('\n') || 'No reports.'
  const r: any = Number.isInteger(id) && db.prepare('select * from bugs where id=?').get(id)
  if (!r) return `There is no report ${args.at(-1)}.`
  if (done) { db.prepare('delete from bugs where id=?').run(id); return `Report ${id} is deleted.` }
  return `Report ${r.id} of ${r.day}\nContact: ${r.contact || 'none given'}\n\n${r.what}\n\n${r.details}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  const [what, ...args] = process.argv.slice(2)
  if (what === 'bugs') {
    if (!existsSync('usage.db')) { console.error('There is no usage.db in this folder.'); process.exit(1) }
    console.log(review(new DatabaseSync('usage.db'), args))
  } else collector(new DatabaseSync('usage.db')).listen(Number(process.env.PORT || 8794), '127.0.0.1')
}
