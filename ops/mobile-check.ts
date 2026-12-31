// Disposable origin for ops/mobile.ts --check. No Figment imports, data or real credentials.
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket, WebSocketServer } from 'ws'

const origin = process.env.FIGMENT_MOBILE_ORIGIN!
const { host } = new URL(origin)
const challenge = randomUUID(), answer = randomUUID()
const headers = { authorization: `Bearer ${challenge}`, 'x-figment': '1' }
const valid = (req: IncomingMessage) => req.headers.host === host && req.headers.authorization === headers.authorization
const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST' || req.url !== '/probe' || !valid(req) || req.headers['x-figment'] !== '1') return res.writeHead(403).end()
  res.end(answer)
})
const ws = new WebSocketServer({ noServer: true, maxPayload: 1024 })
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws' || !valid(req)) return socket.destroy()
  ws.handleUpgrade(req, socket, head, peer => peer.once('message', data => {
    if (data.toString() === challenge) peer.send(answer)
    peer.close()
  }))
})

function checkSocket() {
  return new Promise<void>((resolve, reject) => {
    const peer = new WebSocket(`wss://${host}/ws`, { headers, handshakeTimeout: 5000 })
    const timer = setTimeout(() => peer.terminate(), 8000)
    peer.on('open', () => peer.send(challenge))
    peer.on('message', data => { if (data.toString() === answer) resolve() })
    peer.on('error', reject)
    peer.on('close', () => { clearTimeout(timer); reject(new Error('WSS closed without expected response')) })
  })
}

server.listen(0, '127.0.0.1', async () => {
  const address = server.address()
  if (!address || typeof address === 'string') process.exit(1)
  console.log(`Probe on 127.0.0.1:${address.port}`)
  // Newly assigned names can take a moment to resolve at the edge.
  const deadline = Date.now() + 60_000
  do {
    try {
      const res = await fetch(origin + '/probe', { method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (!res.ok || await res.text() !== answer) throw new Error(`Unexpected HTTPS response (${res.status})`)
      await checkSocket()
      console.error('PASS: HTTPS POST and WSS round trip, original Host and dummy bearer on both, x-figment on POST.')
      process.exit(0)
    } catch (e) {
      console.error('Probe failed, retrying:', e instanceof Error ? e.cause ?? e.message : e)
      await delay(3000)
    }
  } while (Date.now() < deadline)
  process.exit(1)
})
