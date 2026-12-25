// Faces: the pictures that come with the site, the captain's own, and the mood read from the work.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { boot, check, failures } from './harness.ts'
const s = await boot(18880), { api, until, work, base, dir } = s
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const svg = (t: string) => `data:image/svg+xml;base64,${Buffer.from(t).toString('base64')}`
const get = (path: string) => fetch(base + path, { headers: { cookie: `lonevoyager_local=${s.cookie}` } })
const refused = (f: Promise<any>) => f.then(() => 0, e => e.status as number)
try {
  const all = await api('GET', '/api/avatars')
  check('the site brings people in every mood', all.length >= 5 && all.every((f: any) => Object.keys(f.moods).length === 7 && f.trait && f.shipped), all.map((f: any) => [f.id, Object.keys(f.moods).length]))
  const r = await get(all[0].moods.happy); check('a picture is served, and may run nothing', r.status === 200 && r.headers.get('content-type') === 'image/svg+xml' && /default-src 'none'.*sandbox/.test(r.headers.get('content-security-policy')!))
  check('pictures need a way in too', (await fetch(base + all[0].moods.calm)).status === 403)
  // replace one, and put it back
  const id = all[0].id, own = join(dir, 'data-avatars', id)
  const one = await api('PUT', `/api/avatars/${id}`, { pictures: { working: PNG } })
  check('one picture is replaced, the others stay', one.changed.join() === 'working' && one.moods.working !== all[0].moods.working && one.moods.calm === all[0].moods.calm && one.name === all[0].name, one)
  check('the new picture is served', (await get(one.moods.working)).headers.get('content-type') === 'image/png')
  await api('PUT', `/api/avatars/${id}`, { pictures: { working: svg('<svg xmlns="http://www.w3.org/2000/svg"/>') } }); check('a new kind of file takes the place of the old one', readdirSync(own).sort().join() === 'person.json,working.svg', readdirSync(own))
  check('a picture goes back to the original', !(await api('PUT', `/api/avatars/${id}`, { pictures: { working: null } })).changed.length)
  await api('PUT', `/api/avatars/${id}`, { name: 'Renamed', pictures: { calm: PNG } }); await api('DELETE', `/api/avatars/${id}`); const again = (await api('GET', '/api/avatars'))[0]; check('a person goes back to the original', again.name === all[0].name && !again.changed.length && !existsSync(own))
  // what is refused
  check('only pictures are taken', await refused(api('PUT', `/api/avatars/${id}`, { pictures: { calm: `data:image/png;base64,${Buffer.from('<html>').toString('base64')}` } })) === 400 && await refused(api('PUT', `/api/avatars/${id}`, { pictures: { calm: svg('<html><svg></svg></html>') } })) === 400 && await refused(api('PUT', `/api/avatars/${id}`, { pictures: { '../x': PNG } })) === 400)
  check('a large picture is refused', await refused(api('PUT', `/api/avatars/${id}`, { pictures: { calm: `data:image/png;base64,${Buffer.concat([Buffer.from('\x89PNG', 'latin1'), Buffer.alloc(3_100_000)]).toString('base64')}` } })) === 413)
  check('a new person needs a calm picture', await refused(api('POST', '/api/avatars', { name: 'Zoe', pictures: { happy: PNG } })) === 400)
  check('addresses outside the pictures lead nowhere', (await get('/avatars/%2e%2e/calm')).headers.get('content-type') !== 'image/png' && (await get('/avatars/person/secret')).status === 404)
  // a person of one's own, also by hand
  const zoe = await api('POST', '/api/avatars', { name: 'Zoë Ray', trait: 'New here', pictures: { calm: PNG } }); check('a person is added', zoe.id === 'zoe-ray' && !zoe.shipped && !zoe.moods.happy, zoe)
  check('a second one of the same name gets an address of its own', (await api('POST', '/api/avatars', { name: 'Zoë Ray', pictures: { calm: PNG } })).id === 'zoe-ray-2')
  mkdirSync(join(dir, 'data-avatars/kim')); writeFileSync(join(dir, 'data-avatars/kim/calm.png'), Buffer.from(PNG.split(',')[1], 'base64')); check('a folder put there by hand counts', (await api('GET', '/api/avatars')).some((f: any) => f.id === 'kim' && f.name === 'Kim'))
  // moods
  const mk = (name: string, more = {}) => api('POST', '/api/agents', { name, role: 'Engineer', cwd: work, review: 'none', face: 'zoe-ray', ...more }), mood = async (a: any) => (await api('GET', '/api/moods'))[a.id]
  const a = await mk('Ann'), db = new DatabaseSync(join(dir, 'data', readdirSync(join(dir, 'data')).find(f => f.endsWith('.db'))!)); db.exec('pragma busy_timeout=4000')
  check('an agent keeps its face', a.face === 'zoe-ray'); check('calm at first', (await mood(a)).mood === 'calm')
  db.prepare('update agents set updated_at=? where id=?').run(Date.now() - 5 * 3_600_000, a.id); const b = await mood(a); check('bored after hours without work', b.mood === 'bored' && b.why.includes('5 hours'), b)
  const task = (title: string, brief: string, agent = a) => api('POST', '/api/tasks', { title, brief, agent_id: agent.id }), feels = (m: string, agent = a) => until(m, async () => { const x = await mood(agent); return x.mood === m && x })
  await task('Slow one', 'be slow'); check('working while it works', (await feels('working')).why.includes('Slow one')); check('happy when done', (await feels('happy')).why.includes('Slow one'))
  const c = await mk('Cat'); await task('Broken', 'It breaks.', c); check('worried when it goes wrong', (await feels('worried', c)).why.includes('Broken'))
  const d = await mk('Dot'); await task('Pick', 'First ask the captain.', d); check('confused while a question is open', (await feels('confused', d)).why.includes('waits for the answer'))
  await api('PUT', `/api/agents/${c.id}`, { enabled: false }); check('asleep when off duty', (await mood(c)).mood === 'asleep')
  await api('DELETE', '/api/avatars/zoe-ray'); check('whoever wore a deleted face shows an icon', (await api('GET', '/api/agents')).every((x: any) => x.face === ''))
  db.close()
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
