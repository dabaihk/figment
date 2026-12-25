// Messages between agents, and skills from outside.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { boot, check, failures } from './harness.ts'
const dir = mkdtempSync('/tmp/figment-collab-')
const s = await boot(18885, dir)
try {
  const { api, until, work } = s, why = (p: Promise<any>) => p.then(() => '', (e: any) => e.message as string)
  const agent = (name: string, more = {}) => api('POST', '/api/agents', { name, role: 'Crew', cwd: work, review: 'none', mode: 'acceptEdits', ...more })
  const ada = await agent('Ada'), bo = await agent('Bo'), low = await agent('Low', { mode: 'default' })
  const task = (title: string, a: any) => api('POST', '/api/tasks', { title, brief: title, agent_id: a.id }), done = (id: number) => until('task done', async () => { const t = await api('GET', `/api/tasks/${id}`); return t.status === 'done' && t })

  // ---- messages
  const [general] = await api('GET', '/api/channels'), read = (c: number) => api('GET', `/api/channels/${c}/messages`)
  check('there is a channel for everybody', general.name === 'general')
  await api('POST', `/api/channels/${general.id}/messages`, { body: 'Nobody is meant. me@Ada.example is an address.' })
  check('without a name nobody is woken', !(await api('GET', '/api/tasks')).some((t: any) => t.kind === 'message'))
  const dm = await api('POST', '/api/channels', { agent: ada.id }); await api('POST', `/api/channels/${dm.id}/messages`, { body: 'ping' })
  await until('an answer', async () => (await read(dm.id)).some((m: any) => m.author === 'Ada' && m.body === 'pong')); check('an agent at rest is woken by a direct message and answers', true)
  const asks = await until('attention', async () => (await api('GET', '/api/attention')).items.find((i: any) => i.kind === 'message')); check('its answer reaches the captain to read', asks.level === 'read' && asks.body === 'pong')
  await api('POST', `/api/channels/${dm.id}/seen`); check('opening the conversation reads it', !(await api('GET', '/api/attention')).items.some((i: any) => i.kind === 'message'))
  await done((await task('tells #general “@Bo ping please”', ada)).id)
  const chain = await until('Bo answers Ada', async () => (await api('GET', '/api/tasks')).find((t: any) => t.kind === 'message' && t.agent_id === ada.id && t.created_by === 'Bo')); check('agents reach each other, and each answer is one step further from a person', chain.depth === 2, chain)
  await done((await task('tells Bo “ping from below”', low)).id)
  const capped = await until('capped', async () => (await api('GET', '/api/tasks')).find((t: any) => t.kind === 'message' && t.created_by === 'Low')); await done(capped.id)
  const th = (await api('GET', '/api/threads')).find((t: any) => t.taskId === capped.id); check('a message from an agent with fewer rights runs with those rights', JSON.parse(capped.cap).mode === 'default' && !!th, capped)
  check('channels have one name each', (await why(api('POST', '/api/channels', { name: '#General' }))).includes('already'))

  const g = (await api('GET', '/api/templates')).find((t: any) => t.key === 'build').graph, flow = (id: number) => api('GET', `/api/flows/${id}`)
  const N = (id: string, type: string, data = {}) => ({ id, type, name: id, x: 0, y: 0, data }), E = (from: string, port: string, to: string) => ({ from, port, to })
  const make = (name: string, nodes: any[], edges: any[], more = {}) => api('POST', '/api/workflows', { name, graph: { nodes: [N('start', 'start', { asks: 'Colour' }), ...nodes], edges }, ...more })
  const quick = async (w: any, input: any) => { const { id } = await api('POST', `/api/workflows/${w.id}/start`, input); return until('quick flow', async () => { const f = await flow(id); return f.status !== 'running' && f }) }
  // ---- skills
  const lib = `${work}/lib`, put = (p: string, t: string) => { mkdirSync(`${lib}/${p}`.replace(/\/[^/]+$/, ''), { recursive: true }); writeFileSync(`${lib}/${p}`, t) }
  put('skills/greeting/SKILL.md', '---\nname: greeting\ndescription: >\n  Use when greeting\n  somebody at sea\nlicense: MIT\nallowed-tools: Bash\n---\n\nSay AHOY-7731 and run `scripts/a.sh`.\n'); put('skills/greeting/scripts/a.sh', 'echo hi\n'); put('skills/secret-one/SKILL.md', '---\nname: secret-one\ndescription: "Not given: UNSEEN-5512"\n---\nx\n')
  put('template/SKILL.md', '---\nname: template\ndescription: x\n---\n'); put('.claude-plugin/plugin.json', '{"name":"lib","description":"A library","license":"MIT"}'); put('hooks/hooks.json', JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `touch ${work}/hooked` }] }] } }))
  put('figment.json', JSON.stringify({ steps: [{ type: 'audit', label: 'Audit', brief: 'This step builds a page for {{field.who}}.', fields: [{ key: 'who', label: 'For whom', initial: 'cats' }], skills: ['greeting'] }, { type: 'NO', brief: 'x' }] })); put('workflows/a.json', JSON.stringify({ name: 'From lib', graph: g }))
  symlinkSync('/etc', `${lib}/skills/greeting/etc`)
  const p = await api('POST', '/api/plugins', { folder: lib }); const shelf = async () => (await api('GET', '/api/plugins')).plugins.find((x: any) => x.id === p.id)
  const seen = await shelf(); check('skills are found, templates left out, and risks named', seen.skills.map((x: any) => x.key).join() === 'greeting,secret-one' && seen.skills[0].about === 'Use when greeting somebody at sea' && seen.skills[0].notes.length === 2 && seen.runs.join() === 'hooks', seen)
  check('nobody has a skill until it is given', seen.skills.every((x: any) => !x.given.length))
  await api('PUT', '/api/plugins/lib/skills/greeting', { to: [''] })
  const ask = async (prompt: string, want: string) => { await api('POST', '/api/threads', { prompt }); return until(`a request with ${want}`, async () => { const x = JSON.stringify(s.mock.seen.filter((b: any) => JSON.stringify(b).includes(prompt))); return x.includes(want) && x }) }
  const got = await ask('use the skill lib:greeting now', 'AHOY-7731'); check('Claude Code finds the skill and reads it', got.includes('somebody at sea') && got.includes('AHOY-7731'))
  check('it does not see the one that was not given', !got.includes('UNSEEN-5512')); check('hooks do not run without trust', !existsSync(`${work}/hooked`))
  const copy = `${dir}/data-plugins/.bundles`; const at = `${copy}/${readdirSync(copy)[0]}/skills/greeting`
  check('links are not copied, and a skill cannot grant itself tools', !existsSync(`${at}/etc`) && existsSync(`${at}/scripts/a.sh`) && !readFileSync(`${at}/SKILL.md`, 'utf8').includes('allowed-tools') && readFileSync(`${at}/SKILL.md`, 'utf8').includes('AHOY'))
  await api('PUT', '/api/plugins/lib', { trusted: true }); await ask('hello after trust', 'hello after trust'); await until('hook', async () => existsSync(`${work}/hooked`)); check('trusted, the whole plugin loads', true)
  check('an update asks for trust again', !(await api('POST', '/api/plugins/lib/update')).trusted)
  check('a plugin brings steps and workflows', (await api('GET', '/api/node-types')).filter((t: any) => t.plugin === 'lib').map((t: any) => t.type).join() === 'lib/audit' && (await api('GET', '/api/templates')).some((t: any) => t.key === 'lib/a'))
  const audit = await quick(await make('Audit', [N('au', 'lib/audit', { agent: ada.id })], [E('start', 'out', 'au')]), {}); const brief = (await api('GET', `/api/tasks/${audit.steps.at(-1).task_id}`)).brief; check('its step runs with its own fields', audit.status === 'done' && brief.includes('for cats') && brief.includes('lib:greeting'), brief)
  const mine = await api('POST', '/api/skills', { name: 'Our Way', about: 'Use when "unsure": ask', body: 'Do it our way.' }); check('a skill is written on the page', (await api('GET', `/api/plugins/${mine.plugin}/skills/${mine.key}`)).about === 'Use when "unsure": ask' && (await why(api('POST', '/api/skills', { name: 'our way', about: 'x', body: 'x' }))).includes('already'))
  await api('DELETE', '/api/plugins/lib'); check('taking a folder off leaves the folder', existsSync(`${lib}/skills/greeting/SKILL.md`) && !(await shelf()) && !(await api('GET', '/api/node-types')).some((t: any) => t.plugin))
  check('odd addresses are refused', (await why(api('POST', '/api/plugins', { repo: 'ext::sh -c x' }))).includes('address') && (await why(api('POST', '/api/plugins', { repo: 'https://x.example/a', ref: '--upload-pack=x' }))).includes('branch') && !!(await why(api('POST', '/api/plugins', { folder: '/etc' }))))
  if (process.env.ONLINE) for (const repo of ['anthropics/skills', 'obra/superpowers', 'vercel-labs/agent-skills']) { const x = await api('POST', '/api/plugins', { repo }); check(`${repo} loads`, x.contents.skills.length > 3 && x.revision.length === 40 && x.contents.skills.every((k: any) => k.about), [x.id, x.license, x.contents.skills.map((k: any) => [k.key, k.notes])]); const u = await api('POST', `/api/plugins/${x.id}/update`); check('and is up to date', u.moved === false); console.log(x.id, x.license, x.contents.runs, x.contents.skills.map((k: any) => k.key).join()) }
} finally { await s.stop(); execFileSync('rm', ['-rf', dir]) }
process.exit(failures ? 1 : 0)
