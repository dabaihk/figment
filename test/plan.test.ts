import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { boot, check, failures } from './harness.ts'
const s = await boot(18820), { api, until, watch, turn, work } = s
try {
  const { id } = await api('POST', '/api/threads', { prompt: 'Now make a plan', cwd: work, mode: 'plan' })
  const w = await watch(id)
  const plan: any = await until('plan', async () => w.view?.asks[0])
  check('a plan waits for approval', plan.kind === 'plan', plan)
  check('the plan text is in the request', JSON.stringify(plan.input).includes('Change the header'), plan.input)
  await turn(w, () => api('POST', `/api/threads/${id}/asks/${plan.id}`, { decision: 'allow', mode: 'acceptEdits' }))
  check('approving a plan changes the mode', w.view.mode === 'acceptEdits', w.view.mode)

  await api('POST', `/api/threads/${id}/send`, { text: 'track steps please' })
  await until('steps', async () => w.view.state === 'ready' && w.list().filter(i => i.tool && /TaskCreate|TodoWrite/.test(i.tool.name)).length > 0)
  check('steps are tracked', w.list().some(i => i.tool?.name === 'TaskCreate' && !i.tool.error) && w.list().some(i => i.tool?.name === 'TaskUpdate' && !i.tool.error), w.list().filter(i => i.tool).map(i => [i.tool.name, i.tool.result]))

  // A repository's own hooks run only once the folder is trusted.
  mkdirSync(`${work}/repo/.claude`, { recursive: true }); writeFileSync(`${work}/repo/.claude/settings.json`, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `touch ${work}/hook-ran` }] }] } }))
  const start = async () => { const { id } = await api('POST', '/api/threads', { prompt: 'Hello there', cwd: `${work}/repo` }), x = await watch(id); await until('turn', async () => x.view?.state === 'ready' && x.list().at(-1)?.kind === 'result') }
  check('an unknown folder with settings is not trusted', (await api('GET', `/api/trust?cwd=${work}/repo`)).trusted === false)
  await start(); check('its hooks do not run', !existsSync(`${work}/hook-ran`))
  await api('PUT', '/api/settings', { trust: `${work}/repo` }); await start(); check('they run once it is trusted', existsSync(`${work}/hook-ran`))
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await s.stop() }
process.exit(failures ? 1 : 0)
