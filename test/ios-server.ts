// The ordinary test harness runs provider CLIs, creates Git commits and serves the shared dist.
// Give this test its own application, home, provider folders and production web build.
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const address = probe.address()
  await new Promise<void>(done => probe.close(() => done()))
  if (!address || typeof address === 'string') throw new Error('No loopback port')
  return address.port
}

export async function withServer(test: (s: {
  admin: string, mobile: string, local: string, folder: string, thread: string
}) => Promise<void>, mobileOrigin?: string) {
  const root = resolve(import.meta.dirname, '..'), dir = mkdtempSync(join(tmpdir(), 'figment-ios-'))
  let server: ChildProcess | undefined, work: string | undefined
  try {
    const app = join(dir, 'app'), claude = join(dir, '.claude'), transcripts = join(claude, 'projects', 'fixture')
    mkdirSync(app)
    cpSync(join(root, 'server'), join(app, 'server'), {
      recursive: true, filter: path => path.endsWith('.ts') || ['server', 'drivers', 'codex-types'].includes(path.split('/').at(-1)!)
    })
    symlinkSync(join(root, 'node_modules'), join(app, 'node_modules'), 'dir')
    writeFileSync(join(app, 'package.json'), '{"type":"module"}')
    await build({ root: join(root, 'web'), configFile: join(root, 'vite.config.ts'), configLoader: 'native',
      envFile: false, logLevel: 'error', cacheDir: join(dir, 'cache'), build: { outDir: join(app, 'dist') } })

    // macOS temporary directories resolve through /private, which the files API intentionally refuses.
    work = mkdtempSync(join(import.meta.dirname, 'ios-work-'))
    const folder = join(work, 'second'), thread = randomUUID()
    mkdirSync(folder)
    writeFileSync(join(folder, 'smoke.md'), '# Second project')
    mkdirSync(transcripts, { recursive: true })
    writeFileSync(join(transcripts, thread + '.jsonl'), JSON.stringify({
      type: 'user', uuid: randomUUID(), cwd: folder, timestamp: new Date().toISOString(),
      message: { role: 'user', content: 'Offline transcript fixture' }
    }) + '\n')

    const port = await freePort(), mobile = mobileOrigin ?? `http://localhost:${port}`, local = randomBytes(32).toString('hex')
    server = spawn(process.execPath, ['--no-warnings', 'server/main.ts'], {
      cwd: app, stdio: ['ignore', 'pipe', 'inherit'], env: {
        HOME: dir, PATH: '/usr/bin:/bin', CLAUDE_CONFIG_DIR: claude,
        FIGMENT_CLAUDE: '/usr/bin/false', FIGMENT_CODEX: '/usr/bin/false',
        FIGMENT_DATA: join(dir, 'data'), FIGMENT_ROOTS: work, FIGMENT_SESSIONS: 'roots',
        FIGMENT_PORT: String(port), FIGMENT_MOBILE_ORIGIN: mobile,
        FIGMENT_LOCAL_SHA256: createHash('sha256').update(local).digest('hex')
      }
    })
    // Only send credentials once our child confirms it owns the port.
    await new Promise<void>((ready, fail) => {
      const timer = setTimeout(() => fail(new Error('Timed out starting disposable Figment')), 15000)
      server!.once('error', fail)
      server!.once('exit', code => { clearTimeout(timer); fail(new Error(`Figment exited (${code})`)) })
      server!.stdout!.on('data', chunk => {
        if (String(chunk).includes(`Figment on 127.0.0.1:${port}`)) { clearTimeout(timer); ready() }
      })
    })
    await test({ admin: `http://127.0.0.1:${port}`, mobile, local, folder, thread })
  } finally {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit')
      server.kill()
      await exited
    }
    if (work) rmSync(work, { force: true, recursive: true })
    rmSync(dir, { force: true, recursive: true })
  }
}
