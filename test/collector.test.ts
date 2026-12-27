import assert from 'node:assert/strict'
import { Duplex } from 'node:stream'
import { DatabaseSync } from 'node:sqlite'
import { collector } from '../ops/usage.ts'

const db = new DatabaseSync(':memory:'), server = collector(db)
// Feed HTTP through Node's parser without opening a port.
function request(body: string, method = 'POST', type = 'application/json') {
  return new Promise<number>((resolve, reject) => {
    let response = ''
    const stream = new Duplex({
      read() {},
      write(chunk, _, done) { response += chunk; done() }
    })
    stream.on('error', reject)
    stream.on('finish', () => resolve(Number(response.split(' ')[1])))
    server.emit('connection', stream)
    stream.push(`${method} /v1/usage HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Type: ${type}\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
  })
}

try {
  const post = (data: unknown) => request(JSON.stringify(data))
  const report = { sessions: true, runs: false, workflows: true }
  assert.equal(await request('', 'GET'), 404)
  assert.equal(await request('{}', 'POST', 'text/plain'), 415)
  assert.equal(await request('{'), 400)
  assert.equal(await post({ ...report, id: 'private' }), 400)
  assert.equal(await post({ ...report, runs: 1 }), 400)
  assert.equal(await post('x'.repeat(129)), 413)
  assert.equal(await post(report), 204)
  assert.equal(await post({ ...report, workflows: false }), 204)
  assert.deepEqual(db.prepare('select * from daily').all().map(r => ({ ...r, day: undefined })), [
    { day: undefined, reports: 2, sessions: 2, runs: 0, workflows: 1 }
  ])
  console.log('ok only fixed flags count toward daily totals')
} finally { server.close(); db.close() }
