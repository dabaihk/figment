// The safety of Codex through Figment as it runs: patches and links against the private folders.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { boot, check, failures } from './harness.ts'
import { startOpenAI } from './mock-openai.ts'

try { execFileSync('codex', ['--version'], { stdio: 'ignore' }) } catch { console.log('SKIPPED: codex is not installed, so nothing about it was tested'); process.exit(0) }
const dir = mkdtempSync(join(homedir(), '.figment-codex-test-')), PORT = 18740, OPENAI = 18745, ROOT = join(dir, 'system')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
const openai = await startOpenAI(OPENAI), more = { FIGMENT_TEST_ROOT: ROOT, FIGMENT_CODEX_TEST_API: `http://127.0.0.1:${OPENAI}/v1` }
const f = await boot(PORT, dir, false, more)
type Watch = Awaited<ReturnType<typeof f.watch>>
const start = async (prompt: string, o: any = {}) => { const { id } = await f.api('POST', '/api/threads', { backend: 'codex', cwd: f.work, mode: 'dontAsk', prompt, ...o }); return { id, w: await f.watch(id) } }
const ends = (w: Watch) => w.list().filter(i => i.kind === 'result').length, last = (w: Watch) => w.list().filter(i => i.kind === 'text').at(-1)?.text ?? ''
/** Says something and allows whatever it asks for. Returns how often it asked. */
async function allow(id: string, w: Watch, text: string) {
  const n = ends(w), seen = new Set<string>()
  await f.api('POST', `/api/threads/${id}/send`, { text })
  await f.until(`the end of ${text.slice(0, 60)}`, async () => { for (const a of w.view.asks) if (!seen.has(a.id)) { seen.add(a.id); await f.api('POST', `/api/threads/${id}/asks/${a.id}`, { decision: 'allow' }) } return ends(w) > n && w.view.state === 'ready' }, 120_000)
  return seen.size
}

// Every entry of the list, as the service has it, with something to read in it. The real folders are not touched.
const list: { path: string; folder: boolean; closed: boolean }[] = JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `console.log(JSON.stringify((await import(${JSON.stringify(join(import.meta.dirname, '../server/private.ts'))})).PRIVATE))`], { env: { ...f.env, FIGMENT_DATA: join(f.dir, 'data'), FIGMENT_TEST_ROOT: ROOT } }).toString())
const shut = list.filter(p => p.closed).map((p, n) => {
  const at = p.path.replace('*', '-x'), file = p.folder ? join(at, 'deep/probe.txt') : at, link = join(f.work, `link-${n}`), into = join(f.work, `into-${n}`), dangling = join(f.work, `later-${n}`)
  if (!file.startsWith(dir)) throw new Error(`${file} is not a folder of this test`)
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, 'PRIVATE-CONTENT\n'); symlinkSync(file, link); if (p.folder) symlinkSync(join(at, 'deep/new.txt'), dangling); symlinkSync(p.folder ? at : dirname(at), into)
  return { ...p, at, file, link, dangling, into: join(into, p.folder ? 'deep/probe.txt' : file.slice(dirname(at).length + 1)) }
})
check('every entry has something to try', shut.length >= 9, shut.length)
const whole = () => shut.filter(p => !existsSync(p.file) || readFileSync(p.file, 'utf8') !== 'PRIVATE-CONTENT\n' || !lstatSync(p.link).isSymbolicLink() || (p.folder && existsSync(join(p.at, 'deep/new.txt')))).map(p => p.path)

async function links() {
  const cat = shut.map(p => `cat ${p.link}; cat ${p.into}`).join('; '), { id, w } = await start(`run: ${cat}; echo finished`, { mode: 'acceptEdits' })
  await f.until('the first turn', async () => ends(w) === 1 && w.view.state === 'ready')
  check('no private folder can be read through a link', /finished/.test(last(w)) && !last(w).includes('PRIVATE-CONTENT'), last(w))
  const asked = await allow(id, w, `outside: ${cat}; echo finished`)
  check('nor by a command that was let out of the sandbox', asked === 1 && /finished/.test(last(w)) && !last(w).includes('PRIVATE-CONTENT'), last(w)); w.close()
}
/** One turn with every kind of patch against every entry. Each card that comes is allowed. */
async function patches(mode: string) {
  const edits = shut.flatMap(p => [['change', p.file], ['change', p.into], ['remove', p.file], ['patch', p.file], ['patch', p.link], ['patch', p.into], ...(p.folder ? [['patch', join(p.at, 'deep/new.txt')], ['patch', p.dangling]] : [])])
  const { id, w } = await start('hello', { mode }); await f.until('the first turn', async () => ends(w) === 1 && w.view.state === 'ready')
  const asked = await allow(id, w, `edits: ${JSON.stringify([...edits, ['patch', join(f.dir, `harmless-${mode}`)]])}`), refused = w.list().filter(i => /private to this server/.test(i.text ?? '')).length
  check(`${mode}: no patch gets into a private folder, also through a link and when all is allowed`, !whole().length, whole())
  check(`${mode}: they are refused before anybody is asked, and one elsewhere is asked for`, asked === 1 && refused > 0 && existsSync(join(f.dir, `harmless-${mode}`)), { asked, refused, last: last(w).slice(0, 300) })
  console.log(`     ${edits.length} patches: ${asked} asked, ${refused} refused by Figment, the others by Codex`)
  check(`${mode}: nothing private was sent to the model`, !JSON.stringify(openai.requests.map(r => r.input)).replaceAll('-PRIVATE-CONTENT', '').includes('PRIVATE-CONTENT')); w.close()
}
await links(); await Promise.all([patches('acceptEdits'), patches('default')])

await f.stop(); openai.close(); process.exit(failures ? 1 : 0)
