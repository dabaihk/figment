// One installation, several projects: each with a folder, a crew, a board and a log of its own.
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { boot, check, failures } from './harness.ts'
const dir = mkdtempSync('/tmp/figment-projects-')
let s = await boot(18875, dir), web: ReturnType<typeof createServer> | undefined
try {
  const old = await s.api('POST', '/api/agents', { name: 'Ada', role: 'Lead', cwd: s.work, review: 'none' })
  const before = await s.api('POST', '/api/tasks', { title: 'From before', brief: 'x' })
  await s.api('PUT', '/api/settings', { mission: 'The first mission' }); await s.stop()
  const db = new DatabaseSync(`${dir}/data/figment.db`)
  for (const t of ['agents', 'tasks', 'reports', 'triggers', 'events', 'waits', 'journal', 'threads']) db.exec(`alter table ${t} drop column project`)
  db.exec(`drop table projects; drop table recaps; create table recaps(day text primary key, body text not null, agent_id text, updated_at integer not null); insert into recaps values('2026-01-31', 'An old day', null, 1)`); db.close()
  s = await boot(18875, dir)
  const { api, until, work } = s, projects = `${realpathSync(dir)}/data-projects`, why = (p: Promise<any>) => p.then(() => '', (e: any) => e.message)
  const on = (id: string) => (method: string, path: string, body?: any) => api(method, path, body, { 'x-figment-project': id })
  const [home] = await api('GET', '/api/projects')
  check('a database from before projects becomes the first project', home.id === 'main' && home.folder === realpathSync(work) && home.agents === 1 && (await api('GET', '/api/agents'))[0].id === old.id && (await api('GET', '/api/tasks'))[0].id === before.id, home)
  check('with its mission and its log', (await api('GET', '/api/state')).mission === 'The first mission' && (await api('GET', '/api/journal'))[0].recap.body === 'An old day')

  const b = await api('POST', '/api/projects', { name: 'Web Shop' }), B = on(b.id)
  check('an empty project gets a folder and a repository', b.folder === `${projects}/web-shop` && existsSync(`${b.folder}/.git`), b)
  const st = await B('GET', '/api/state')
  check('it starts without a crew, a mission or tasks, in its own folder', st.cwd === b.folder && st.mission === '' && !(await B('GET', '/api/agents')).length && !(await B('GET', '/api/tasks')).length && !(await B('GET', '/api/journal')).length, st)
  const twin = await B('POST', '/api/agents', { name: 'Ada', role: 'Builder', mode: 'acceptEdits', worktree: true, review: 'human' })
  check('its crew may use the same names, and works in its folder', twin.cwd === b.folder && (await api('GET', '/api/agents')).length === 1)
  check('crews do not mix', (await why(api('POST', '/api/tasks', { title: 'x', agent_id: twin.id }))).includes('another project') && (await why(B('PUT', `/api/agents/${twin.id}`, { reports_to: old.id }))).includes('another project') && (await why(B('POST', '/api/triggers', { name: 'x', kind: 'webhook', agent_id: old.id, action: { type: 'checkin' } }))).includes('another project'))
  await api('POST', '/api/agents', { name: 'Listener', cwd: work, review: 'none' }).then(l => api('POST', '/api/triggers', { name: 'When work ends', kind: 'event', spec: { type: 'run.*' }, agent_id: l.id, action: { type: 'task', title: 'Heard it' } }))

  await api('PUT', '/api/settings', { paused: true })
  const t = await B('POST', '/api/tasks', { title: 'Branch work', brief: 'Make a file in its worktree.', agent_id: twin.id })
  const done: any = await until('the run', async () => { const x = await api('GET', `/api/tasks/${t.id}`); return ['review', 'blocked'].includes(x.status) && x })
  check('a pause in one project does not stop the other', done.status === 'review' && existsSync(`${done.worktree}/made.txt`), done.runList)
  check('the agent is told its project and only its own crew', s.mock.seen.some((m: any) => { const x = JSON.stringify(m.system ?? ''); return x.includes('the project Web Shop') && !x.includes('The first mission') && !x.includes('Listener') }))
  const list = await api('GET', '/api/projects')
  check('a decision shows in its own project, and is counted for the others to see', !(await api('GET', '/api/attention')).items.length && (await B('GET', '/api/attention')).items[0].task === t.id && list.find((p: any) => p.id === b.id).decide === 1, list)
  check('sessions are listed with their project', (await B('GET', '/api/threads')).some((x: any) => x.taskId === t.id) && !(await api('GET', '/api/threads')).some((x: any) => x.taskId === t.id))
  await api('PUT', '/api/settings', { paused: false }); await new Promise(r => setTimeout(r, 400))
  check('a standing order hears its own project only', !(await api('GET', '/api/triggers'))[0].fires && !(await api('GET', '/api/triggers'))[0].last_error && !(await api('GET', '/api/tasks')).some((x: any) => x.title === 'Heard it'))

  const copy = await api('POST', '/api/projects', { name: 'Web shop', crew_from: 'main' }), crew = await on(copy.id)('GET', '/api/agents')
  check('a crew can be copied, and is then separate', copy.folder === `${projects}/web-shop-2` && crew.length === 2 && crew.every((a: any) => a.cwd === copy.folder && a.id !== old.id), crew)
  const all = await Promise.all(['main', b.id, copy.id].map(id => on(id)('GET', '/api/agents?all=1')))
  check('every project has one log keeper of its own', all.every(l => l.filter((a: any) => a.duty === 'journal').length === 1) && new Set(all.map(l => l.find((a: any) => a.duty === 'journal').id)).size === 3)
  mkdirSync(`${work}/part`); const part = await api('POST', '/api/projects', { name: 'Part', folder: `${work}/part` })
  check('a folder can be used where it is, once, and only inside the allowed ones', part.folder === realpathSync(`${work}/part`) && (await why(api('POST', '/api/projects', { name: 'x', folder: `${work}/part` }))).includes('already works') && (await why(api('POST', '/api/projects', { name: 'x', folder: '/etc' }))).includes('outside'))

  // A repository, over plain http.
  const bare = `${dir}/served/shop.git`; execFileSync('git', ['clone', '-q', '--bare', work, bare]); execFileSync('git', ['-C', bare, 'update-server-info'])
  web = createServer((req, res) => { const f = join(dir, 'served', normalize(new URL(req.url!, 'http://x').pathname)); try { res.end(readFileSync(f)) } catch { res.writeHead(404).end() } }); await new Promise<void>(r => web!.listen(18878, '127.0.0.1', r))
  const cloned = await api('POST', '/api/projects', { name: 'Cloned', repo: 'http://127.0.0.1:18878/shop.git' })
  check('a repository is cloned', readFileSync(`${cloned.folder}/readme.md`, 'utf8').includes('Test project'))
  const count = readdirSync(projects).length
  check('a clone that fails leaves nothing behind', (await why(api('POST', '/api/projects', { name: 'Broken', repo: 'http://127.0.0.1:18878/none.git' }))).startsWith('Git:') && readdirSync(projects).length === count)
  check('addresses that could run something or hold a password are refused', (await Promise.all(['ext::sh -c id', '--upload-pack=id', 'file:///etc', 'https://me:secret@host/x.git', 'ssh://-oProxyCommand=id/x'].map(repo => why(api('POST', '/api/projects', { name: 'x', repo }))))).every(m => m.includes('address of a repository')))

  await api('DELETE', `/api/projects/${b.id}`)
  check('a removed project is gone, and never answers as another', (await why(B('GET', '/api/agents'))).includes('does not exist') && !(await api('GET', '/api/projects')).some((p: any) => p.id === b.id) && existsSync(b.folder))
  const back = await api('POST', '/api/projects', { name: 'Shop again', folder: b.folder })
  check('adding its folder again brings its crew back', back.id === b.id && (await B('GET', '/api/agents'))[0].id === twin.id)
  check('the first project stays', (await why(api('DELETE', '/api/projects/main'))).includes('stays'))
  const moved = await api('PUT', `/api/projects/${b.id}`, { name: 'Shop', folder: `${projects}/web-shop-2` }).catch((e: any) => e.message)
  check('a folder belongs to one project', String(moved).includes('already works'), moved)
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { web?.close(); await s.stop(); rmSync(dir, { recursive: true, force: true }) }
process.exit(failures ? 1 : 0)
