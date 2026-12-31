#!/usr/bin/env node
// Run from a checkout with node >=22.18. See docs/mobile-tunnel.md.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const check = args[0] === '--check'
if (check) args.shift()
if (args.length && (args.length !== 3 || args[0] !== '--named' || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(args[1]))) {
  console.error('Usage: ops/mobile.ts [--check] [--named hostname credentials.json]')
  process.exit(2)
}
const named = args[1]
const credentials = named && resolve(args[2])
let tunnelID = ''
if (named) {
  try {
    if ((statSync(credentials).mode & 0o077) !== 0) throw new Error()
    tunnelID = JSON.parse(readFileSync(credentials, 'utf8')).TunnelID
    if (!/^[0-9a-f-]{36}$/.test(tunnelID)) throw new Error()
  } catch {
    console.error('Provide a private (0600) local tunnel credential file with TunnelID.')
    process.exit(2)
  }
}
delete process.env.CLOUDFLARE_KEY
const host = '127.0.0.1'
const port = check ? 0 : Number(process.env.FIGMENT_PORT ?? 8790)
if (!check && (!Number.isInteger(port) || port < 1 || port > 65535)) {
  console.error('FIGMENT_PORT must be a port between 1 and 65535.')
  process.exit(2)
}

// Never point a public tunnel straight at a possibly occupied port. Keep the relay closed
// until our own child confirms its bind. TCP forwarding preserves Host and WS upgrades.
let target = 0
const sockets = new Set<Socket>()
const relay = createServer(client => {
  if (!target) return client.destroy()
  const server = connect(target, host)
  for (const socket of [client, server]) {
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => { sockets.delete(socket); client.destroy(); server.destroy() })
  }
  client.pipe(server).pipe(client)
})

let tunnel: ChildProcess | undefined, app: ChildProcess | undefined, home: string | undefined
let stopping = false
const timeout = setTimeout(() => stop(1, 'Timed out waiting for a connected tunnel and local server.'), 90_000)
function stop(code: number, reason?: string) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  if (reason) console.error(reason)
  clearTimeout(timeout)
  target = 0
  relay.close()
  for (const socket of sockets) socket.destroy()
  for (const child of [tunnel, app]) {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) continue
    child.kill('SIGTERM')
    const force = setTimeout(() => child.kill('SIGKILL'), child === tunnel ? 5000 : 15_000)
    child.once('exit', () => clearTimeout(force))
  }
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => stop(check ? 1 : 0))
process.stdout.on('error', () => stop(1))
process.stderr.on('error', () => stop(1))
process.on('uncaughtException', e => stop(1, e.message))
process.on('exit', () => { if (home) rmSync(home, { recursive: true, force: true }) })

let origin = named ? 'https://' + named : '', connected = false
function launch() {
  if (!origin || !connected || app || stopping) return
  const script = check ? 'ops/mobile-check.ts' : 'server/main.ts'
  console.error('Tunnel connected. Starting ' + (check ? 'disposable probe…' : 'Figment…'))
  process.env.FIGMENT_MOBILE_ORIGIN = origin
  app = spawn(process.execPath, ['--no-warnings', script], {
    cwd: join(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'inherit'],
    env: check ? { FIGMENT_MOBILE_ORIGIN: origin } : process.env,
  })
  app.on('error', e => stop(1, e.message))
  app.on('exit', (code, signal) => {
    if (check && code === 0 && target) stop(0)
    else stop(1, `${script} stopped (${signal ?? code}). Closing tunnel.`)
  })
  forLines(app.stdout!, line => {
    if (!check) console.log(line)
    const match = /^(Figment|Probe) on 127\.0\.0\.1:(\d+)\b/.exec(line)
    if (!match || target || stopping) return
    const bound = Number(match[2])
    if (check ? match[1] !== 'Probe' : match[1] !== 'Figment' || bound !== port) return
    target = bound
    clearTimeout(timeout)
    if (!check) console.log(`Mobile origin: ${origin}\nUse the trusted admin page to pair. Ctrl-C stops both processes.`)
  })
}

function forLines(stream: NodeJS.ReadableStream, read: (line: string) => void) {
  createInterface({ input: stream }).on('line', read)
}
function startTunnel() {
  const address = relay.address()
  if (!address || typeof address === 'string' || stopping) return
  // Ignore named-tunnel config, credentials, and TUNNEL_* overrides (including Host).
  home = mkdtempSync(join(tmpdir(), 'figment-mobile-'))
  const config = join(home, 'tunnel.yml')
  const service = `http://${host}:${address.port}`
  writeFileSync(config, named ? JSON.stringify({
    tunnel: tunnelID, 'credentials-file': credentials,
    ingress: [{ hostname: named, service }, { service: 'http_status:404' }],
  }) : '{}\n', { mode: 0o600 })
  console.error(named ? 'Connecting the named tunnel…' : 'Requesting a temporary Cloudflare tunnel…')
  const command = named ? ['run', tunnelID] : ['--url', service]
  tunnel = spawn('cloudflared', ['tunnel', '--config', config, '--no-autoupdate', '--grace-period', '1s', ...command], {
    cwd: home, env: { HOME: home, PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  tunnel.on('error', e => stop(1, `Cannot start cloudflared. Check installation and PATH. ${e.message}`))
  tunnel.on('exit', (code, signal) => stop(1, `cloudflared stopped (${signal ?? code}).`))
  for (const stream of [tunnel.stdout!, tunnel.stderr!]) forLines(stream, line => {
    if (stopping || app) return
    const match = /(?:^|\s)(https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)(?=\s|$)/.exec(line)
    if (match && !named) origin = match[1]
    if (line.includes('Registered tunnel connection')) connected = true
    if (/failed|error| ERR /i.test(line)) console.error(line)
    if (line.includes('status 429')) console.error('Quick Tunnel provisioning rate limited. Wait before trying again.')
    launch()
  })
}
relay.on('error', e => stop(1, e.message))
relay.listen(0, host, () => {
  if (check) return startTunnel()
  // Detect an existing installation before launching anything (Figment opens its DB before listen).
  const probe = createServer()
  probe.on('error', e => stop(1, `Cannot use ${host}:${port}. ${e.message}`))
  probe.listen(port, host, () => probe.close(startTunnel))
})
