import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(join(tmpdir(), 'figment-sharing-'))
process.env.FIGMENT_DATA = dir
const { insert } = await import('../server/db.ts')
const { usage, chooseUsage, reportUsage } = await import('../server/usage.ts')
const day = 86_400_000
let now = Date.now()
Date.now = () => now
const sent: Request[] = []
globalThis.fetch = async (url, options) => {
  sent.push(new Request(url, options))
  throw new Error('offline')
}
try {
  assert.equal(usage().enabled, null)
  await reportUsage()
  chooseUsage(false)
  now += day
  await reportUsage()
  assert.equal(sent.length, 0)
  assert.equal(usage().enabled, false)
  console.log('ok no request before consent or after declining')

  insert('runs', { task_id: 1, agent_id: 'private', started_at: now - 1 })
  chooseUsage(true)
  now += 10
  insert('threads', { id: 'private', cwd: '/private', mine: 1, created_at: now, active_at: now })
  insert('flows', { max_rounds: 1, project: 'main', workflow_id: 'private', name: 'private', graph: '{}', created_at: now })
  await reportUsage()
  assert.equal(sent.length, 0)
  now += day - 10
  await reportUsage()
  await reportUsage()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].url, 'https://usage.dabai.uk/v1/usage')
  assert.equal(sent[0].redirect, 'error')
  assert.deepEqual(await sent[0].json(), { sessions: true, runs: false, workflows: true })
  console.log('ok only three flags after a full day, excluding prior use, no retry on failure')

  chooseUsage(false)
  now += day
  await reportUsage()
  chooseUsage(true)
  await reportUsage()
  assert.equal(sent.length, 1)
  console.log('ok stopping and rejoining starts a fresh window')
} finally { rmSync(dir, { recursive: true, force: true }) }
