// Standalone collector. Run behind a TLS proxy with request logging disabled.
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

export function collector(db: DatabaseSync) {
  db.exec('create table if not exists daily(day text primary key, reports integer, sessions integer, runs integer, workflows integer)')
  const add = db.prepare(`insert into daily values(date('now'),1,?,?,?)
    on conflict(day) do update set reports=reports+1, sessions=sessions+excluded.sessions,
    runs=runs+excluded.runs, workflows=workflows+excluded.workflows`)
  return createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    const end = (code: number) => { res.writeHead(code).end() }
    if (req.url !== '/v1/usage' || req.method !== 'POST') return end(404)
    if (req.headers['content-type'] !== 'application/json') return end(415)
    if (!(Number(req.headers['content-length']) <= 128)) return end(413)
    let data
    try {
      let body = ''
      for await (const chunk of req) body += chunk
      data = JSON.parse(body)
    } catch { return end(400) }
    if (!data || Object.keys(data).length !== 3 ||
        !['sessions', 'runs', 'workflows'].every(k => typeof data[k] === 'boolean')) return end(400)
    try { add.run(+data.sessions, +data.runs, +data.workflows) }
    catch { return end(503) }
    end(204)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  collector(new DatabaseSync('usage.db')).listen(Number(process.env.PORT || 8794), '127.0.0.1')
}
