// How long Codex waits for an answer. Too slow for npm test: node test/codex-wait.ts [minutes]
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { boot, check, failures } from './harness.ts'
import { startOpenAI } from './mock-openai.ts'
const minutes = Number(process.argv[2] ?? 11), dir = mkdtempSync(join(homedir(), '.figment-codex-wait-')), OPENAI = 18775; process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
const openai = await startOpenAI(OPENAI), f = await boot(18770, dir, false, { FIGMENT_TEST_ROOT: join(dir, 'system'), FIGMENT_CODEX_TEST_API: `http://127.0.0.1:${OPENAI}/v1` })
const start = async (prompt: string) => { const { id } = await f.api('POST', '/api/threads', { backend: 'codex', cwd: f.work, mode: 'default', prompt }), w = await f.watch(id); return { id, w, card: await f.until('a card', async () => w.view?.asks[0]) } }
const both = [['a command', await start('run: echo late > late.txt')], ['ask_for_help', await start('crew: ask_for_help {"need":"Plug it in","why":"It has no power."}')], ['a question', await start('crew: ask_question {"question":"Which?","options":[{"label":"A"},{"label":"B"}]}')]] as const
const at = Date.now(); console.log(`waiting ${minutes} minutes`); await new Promise(r => setTimeout(r, minutes * 60_000))
for (const [name, { id, w, card }] of both) {
  check(`${name}: the card is still open after ${Math.round((Date.now() - at) / 60_000)} minutes`, w.view.asks[0]?.id === card.id, w.view)
  await f.api('POST', `/api/threads/${id}/asks/${card.id}`, card.kind === 'question' ? { decision: 'allow', answers: { 'Which?': 'B' } } : { decision: 'allow', message: 'It is in.' })
  await f.until('the end of the turn', async () => w.view.state === 'ready' && w.list().some(i => i.kind === 'result')); const said = w.list().filter(i => i.kind === 'text').at(-1)?.text ?? ''
  check(`${name}: the turn goes on with the answer`, /^Result/.test(said) && !w.list().some(i => i.tone === 'error') && (name !== 'a command' || existsSync(join(f.work, 'late.txt'))) && (name !== 'a question' || /answered: B/.test(said)), said); console.log(`     ${said.slice(0, 160).replaceAll('\n', ' ')}`)
}
await f.stop(); openai.close(); process.exit(failures ? 1 : 0)
