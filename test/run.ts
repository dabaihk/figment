// Runs the test files side by side: node test/run.ts [name...]. Each starts real Claude processes of about 200 MB.
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
const BROWSER = ['pages', 'walk', 'canvas', 'onboard', 'codexpages', 'updatespage', 'bridgepage', 'bugpage', 'markdown'], all = readdirSync(import.meta.dirname).filter(f => f.endsWith('.test.ts')).map(f => f.slice(0, -8))
const names = process.argv.slice(2).length ? process.argv.slice(2) : all.filter(n => !BROWSER.includes(n)), waiting = [...names]
let bad = 0
const worker = async () => {
  for (let n = waiting.shift(); n; n = waiting.shift()) {
    const at = Date.now(), { code, out } = await new Promise<{ code: number | null; out: string }>(done => {
      const p = spawn(process.execPath, ['--no-warnings', `${import.meta.dirname}/${n}.test.ts`]); let out = ''
      p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d)
      const timer = setTimeout(() => p.kill('SIGKILL'), 170_000)
      p.on('close', code => { clearTimeout(timer); done({ code, out }) })
    })
    console.log(`${code ? 'FAIL' : 'ok  '} ${n}: ${(out.match(/^ok /gm) ?? []).length} checks, ${Math.round((Date.now() - at) / 1000)} s`)
    if (code) { bad++; console.log(out.split('\n').filter(l => !l.startsWith('ok ')).slice(-40).join('\n')) }
  }
}
await Promise.all(Array.from({ length: Number(process.env.JOBS ?? 3) }, worker))
process.exit(bad ? 1 : 0)
