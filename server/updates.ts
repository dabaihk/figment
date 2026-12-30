// New releases, as the page sees them. ops/updater.ts, which belongs to root, finds and installs them; this only reads what
// it wrote down, and asks it to look or to go ahead by putting an empty file into the data folder.
import { existsSync, readFileSync, watchFile, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Status } from '../ops/updater.ts'
import { config } from './config.ts'
import { setSetting, setting } from './db.ts'
import { changed, emit } from './bus.ts'
import { liveThreads, Problem } from './threads.ts'
import { liveRuns } from './team.ts'
import * as term from './term.ts'

const HOUR = 3_600_000, file = join(config.updates, 'status.json')
const parse = (f: string) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return undefined } }
export const version = parse(join(config.appDir, 'version.json')) as { commit: string; date: string; changed: boolean } | undefined
const status = () => parse(file) as Status | undefined
const automatic = () => setting('updates_automatic', true)
/** An updater that was cut off, by a restart of the machine, does not work for ever. */
const working = (s?: Status) => !!s?.working && Date.now() - s.working < HOUR
/** What a restart would interrupt. */
const busy = () => new Set([...liveRuns().map(r => r.thread), ...liveThreads().filter(t => t.state !== 'ready').map(t => t.id)]).size + term.list().length

export function updates() {
  const s = status()
  return { possible: existsSync(config.updates), version: version ?? null, automatic: automatic(), busy: busy(), asked: ['update-now', 'update-check'].some(f => existsSync(join(config.dataDir, f))), ...(s ?? { state: 'unknown' as const, checkedAt: 0 }), working: working(s) }
}
const ask = (what: 'now' | 'check') => {
  if (!existsSync(config.updates)) throw new Problem('This Figment was not installed with ops/install.sh, so it cannot update itself.', 409)
  writeFileSync(join(config.dataDir, `update-${what}`), ''); changed('updates'); return updates()
}
export const check = () => ask('check')
export function install() { const s = status(); if (working(s)) throw new Problem('An update is under way.', 409); if (s?.state !== 'newer') throw new Problem('There is no newer release.', 409); return ask('now') }
export function setAutomatic(on: boolean) { setSetting('updates_automatic', on); changed('updates'); return updates() }

/** Installs by itself what is new, when a restart interrupts nobody, or after a day at the latest. */
function consider() {
  const s = status(), r = s?.available
  if (!automatic() || s?.state !== 'newer' || !r || working(s) || existsSync(join(config.dataDir, 'update-now'))) return
  // One that did not run is not tried again by itself. One that could not be fetched or built is, a day later.
  if (s.last && !s.last.ok && s.last.to === r.commit && (s.last.back || Date.now() - s.last.at < 24 * HOUR)) return
  if (busy() && Date.now() - r.since < 24 * HOUR) return
  ask('now')
}
export function startUpdates() {
  if (!existsSync(config.updates)) return
  const before = setting('version', ''); if (version?.commit && version.commit !== before) { setSetting('version', version.commit); if (before) emit('figment.updated', `Figment was updated to ${version.commit.slice(0, 7)}`, version) }
  watchFile(file, { interval: 3000 }, () => changed('updates')).unref()
  setInterval(consider, config.updatesEvery).unref()
}
