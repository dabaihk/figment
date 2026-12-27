// Exercise the real queue and receipts without starting a provider or an HTTP listener.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readiness } from '../web/src/readiness.ts'

const dir = mkdtempSync(join(tmpdir(), 'bridge-'))
process.env.FIGMENT_DATA = dir
process.env.FIGMENT_ROOTS = dir
try {
  const { insert, update, one } = await import('../server/db.ts')
  const { taskPage } = await import('../server/team.ts')
  const { markRead, queue, snooze, unsnooze, taskMoved } = await import('../server/attention.ts')
  const now = Date.now(), times = { created_at: now, updated_at: now }
  const id = insert('tasks', { title: 'Recheck', status: 'review', ...times }), key = `task:${id}`
  const run = () => insert('runs', { task_id: id, agent_id: 'a', thread_id: 'same', started_at: now, ended_at: now })
  const first = run()
  const file = (kind: string, run_id: number | null) => insert('reports', { task_id: id, run_id, title: kind, kind, body: 'Evidence', created_at: now })
  const incident = file('incident', first), routine = file('report', first)
  const receipt = (r: number) => one('select read_at from reports where id=?', r)!.read_at
  const move = (status: string) => { update('tasks', 'id', id, { status }); taskMoved(taskPage(id)) }
  move('review')
  assert.equal(queue('main').items[0].unreadIncidents, 1)
  const keys = [key, `report:${routine}`], late = file('report', null)
  assert.throws(() => markRead(keys, false, 'other'))
  assert.equal(receipt(routine), null)
  markRead(keys, false, 'main')
  assert.ok(receipt(routine))
  assert.equal(receipt(late), null)
  move('ready')
  const second = run()
  move('review')
  const task = taskPage(id)
  assert.equal(task.last_run, second)
  assert.ok(task.reportList.every((r: any) => r.run_id !== second))
  assert.equal(task.reportList.find((r: any) => r.id === incident).run_id, first)
  update('runs', 'id', second, { reviewed_by: 'you' })
  move('done')
  assert.equal(receipt(incident), null)
  assert.equal(queue('main').items[0].report, incident)
  console.log('ok retry in the same thread has no evidence and leaves the earlier incident unread')
  markRead([`report:${incident}`, `report:${late}`])
  move('blocked')
  for (let i = 0; i < 2; i++) insert('tasks', { title: 'Dependent', depends: [id], ...times })
  const old = snooze('main', key, { minutes: 60 })
  const until = now + 12 * 3600000
  snooze('main', key, { until })
  assert.equal(queue('main').items.length, 0)
  assert.equal(queue('main').snoozedItems[0].until, until)
  assert.equal(unsnooze('other', key, until).restored, false)
  assert.throws(() => unsnooze('main', key, old.until))
  assert.ok(unsnooze('main', key, until).restored)
  assert.equal(queue('main').items[0].holds, 2)
  assert.equal(unsnooze('main', key, until).restored, false)
  snooze('main', key, { minutes: 60 })
  update('snoozes', 'key', key, { until: now - 1 })
  assert.equal(queue('main').snoozed, 0)
  snooze('main', key, { minutes: 60 })
  move('canceled')
  assert.equal(queue('main').snoozed, 0)
  console.log('ok restore, expiry, stale Undo, project scope and withdrawal')

  const state = { account: { signedIn: false }, codex: { account: 'in' } }
  const ways = ['claude', 'codex', 'openai-api'].map(id => ({ id, program: id === 'claude' ? 'claude' : 'codex', enabled: id !== 'openai-api', fallback: '', stop: null as null | { why: string } }))
  const available = () => readiness(state, ways, 'claude').available.map(w => w.id)
  assert.deepEqual(available(), ['codex'])
  state.codex.account = 'out'
  assert.deepEqual(available(), [])
  ways[2].enabled = true
  assert.deepEqual(available(), ['openai-api'])
  ways[2].stop = { why: 'cap reached' }
  assert.deepEqual(available(), [])
  state.codex.account = 'unknown'
  assert.ok(readiness(state, ways, 'codex').checking)
  console.log('ok Codex login, key, disabled key, cap, pending account and missing Claude')
} finally { rmSync(dir, { recursive: true, force: true }) }
