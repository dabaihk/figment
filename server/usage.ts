import { one, setting, setSetting } from './db.ts'
import { changed } from './bus.ts'

const day = 86_400_000
type Choice = { enabled: boolean; since: number }
const choice = () => setting<Choice | null>('usage_v1', null)
export const usage = () => ({ enabled: choice()?.enabled ?? null })

export function chooseUsage(enabled: boolean) {
  if (usage().enabled !== enabled) {
    setSetting('usage_v1', { enabled, since: Date.now() })
    changed('usage')
  }
  return usage()
}

export async function reportUsage() {
  try {
    const c = choice(), now = Date.now()
    if (c?.enabled !== true || !(c.since <= now - day)) return
    // Only the last day, even after downtime. Never backfill or retry a lost report.
    const since = now - day
    const flags = one(`select
      exists(select 1 from threads where mine=1 and agent_id is null and created_at>?) as sessions,
      exists(select 1 from runs where started_at>?) as runs,
      exists(select 1 from flows where created_at>?) as workflows`, since, since, since)!
    setSetting('usage_v1', { enabled: true, since: now })
    const response = await fetch('https://usage.dabai.uk/v1/usage', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessions: !!flags.sessions, runs: !!flags.runs, workflows: !!flags.workflows })
    })
    await response.body?.cancel()
  } catch { /* Optional reports must never interrupt work. */ }
}

export function startUsage() {
  void reportUsage()
  setInterval(reportUsage, 15 * 60_000).unref()
}
