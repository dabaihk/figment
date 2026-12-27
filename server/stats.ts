// How each agent is doing. Every figure comes from runs; the grade is a plain weighted mean of parts the page shows.
import { all, one } from './db.ts'
import { agents } from './team.ts'

const DAY = 86_400_000
const mean = (v: number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
const median = (v: number[]) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
export const WEIGHTS = { accepted: 40, reliable: 25, quality: 25, budget: 10 }
const MIN_RUNS = 3

export function performance(project: string, days = 30) {
  const since = Date.now() - days * DAY
  const runs = all(`select r.*, t.kind, t.trigger_id from runs r join tasks t on t.id=r.task_id where r.started_at>=? order by r.id`, since)
  const day = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime() }
  const today = day(Date.now()), daysList = Array.from({ length: days }, (_, i) => day(today - (days - 1 - i) * DAY + DAY / 2))
  const people = agents(project).map(a => {
    const mine = runs.filter(r => r.agent_id === a.id), ended = mine.filter(r => r.ended_at && !['stopped', 'waiting'].includes(r.outcome)), work = ended.filter(r => r.kind === 'task')
    const judged = work.filter(r => r.verdict), rated = work.map(r => r.rating != null ? r.rating * 20 : r.score).filter((v): v is number => v != null)
    const accepted = judged.length ? judged.filter(r => r.verdict === 'accepted').length / judged.length : null
    const reliable = ended.length ? ended.filter(r => r.status === 'succeeded' && r.outcome !== 'blocked').length / ended.length : null
    const quality = rated.length ? mean(rated)! / 100 : null
    const budget = a.run_budget > 0 && ended.length ? ended.filter(r => r.cost <= a.run_budget * 0.8).length / ended.length : null
    const parts = { accepted, reliable, quality, budget }
    const used = (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]).filter(k => parts[k] != null)
    const weight = used.reduce((s, k) => s + WEIGHTS[k], 0)
    const grade = ended.length >= MIN_RUNS && weight ? Math.round(100 * used.reduce((s, k) => s + parts[k]! * WEIGHTS[k], 0) / weight) : null
    return {
      id: a.id, name: a.name, role: a.role, icon: a.icon, color: a.color, face: a.face, runs: ended.length, judged: judged.length, rated: rated.length, parts, grade,
      billed: one<{ c: number }>(`select coalesce(sum(u.cost),0) c from usage u join runs r on r.id=u.run_id where r.agent_id=? and u.kind='billed' and r.started_at>=?`, a.id, since)!.c, cost: mine.reduce((s, r) => s + r.cost, 0), costPerRun: mean(ended.map(r => r.cost)), minutes: median(ended.map(r => (r.ended_at - r.started_at) / 60_000)),
      reports: one<{ n: number }>('select count(*) n from reports where agent_id=? and created_at>=?', a.id, since)!.n,
      daily: daysList.map(d => { const x = ended.filter(r => day(r.started_at) === d); return { day: d, good: x.filter(r => r.status === 'succeeded' && r.outcome !== 'blocked' && r.verdict !== 'rejected').length, bad: x.filter(r => r.status !== 'succeeded' || r.outcome === 'blocked' || r.verdict === 'rejected').length, cost: x.reduce((s, r) => s + r.cost, 0) } }),
      metrics: metricsOf(a.id, since),
    }
  })
  return { days, weights: WEIGHTS, minRuns: MIN_RUNS, agents: people }
}
function metricsOf(agent: string, since: number) {
  const by = new Map<string, { name: string; unit: string; points: { at: number; value: number }[] }>()
  for (const m of all('select * from metrics where agent_id=? and at>=? order by at', agent, since)) {
    if (!by.has(m.name)) by.set(m.name, { name: m.name, unit: m.unit, points: [] })
    by.get(m.name)!.points.push({ at: m.at, value: m.value })
  }
  return [...by.values()]
}
/** One day as lanes: who ran when, and what is due. */
export function timeline(project: string, from: number, to: number) {
  return {
    from, to,
    runs: all('select r.id, r.task_id, r.agent_id, r.thread_id, r.status, r.outcome, r.verdict, r.started_at, r.ended_at, r.cost, (select coalesce(sum(u.cost),0) from usage u where u.run_id=r.id and u.kind=\'billed\') billed, t.title, t.kind from runs r join tasks t on t.id=r.task_id where t.project=? and r.started_at<? and coalesce(r.ended_at, ?)>? order by r.id', project, to, Date.now(), from),
    due: all('select id, name, agent_id, kind, next_at from triggers where project=? and enabled=1 and next_at is not null and next_at<? and next_at>=?', project, to, Date.now() - 60_000),
  }
}
export function spend() {
  const d = new Date(); d.setHours(0, 0, 0, 0)
  const sum = (q: string, ...a: any[]) => one<{ c: number }>(q, ...a)!.c
  return { teamToday: sum('select coalesce(sum(cost),0) c from runs where started_at>=?', d.getTime()), team7: sum('select coalesce(sum(cost),0) c from runs where started_at>=?', d.getTime() - 6 * DAY), estimatedToday: sum(`select coalesce(sum(cost),0) c from usage where kind='estimate' and run_id is not null and at>=?`, d.getTime()), estimated7: sum(`select coalesce(sum(cost),0) c from usage where kind='estimate' and run_id is not null and at>=?`, d.getTime() - 6 * DAY), billedMonth: sum(`select coalesce(sum(cost),0) c from usage where kind='billed' and at>=?`, new Date(d.getFullYear(), d.getMonth(), 1).getTime()), crewBilledToday: sum(`select coalesce(sum(cost),0) c from usage where kind='billed' and run_id is not null and at>=?`, d.getTime()), crewBilled7: sum(`select coalesce(sum(cost),0) c from usage where kind='billed' and run_id is not null and at>=?`, d.getTime() - 6 * DAY), runsToday: sum('select count(*) c from runs where started_at>=?', d.getTime()) }
}
/** What turns used, by program, model, and whether the dollars were billed or are an estimate. */
export const usage = (project: string, from: number) => all(`select case when u.backend='claude' and u.kind='billed' then 'claude-api' else u.backend end backend, u.model, u.kind, max(u.guessed) guessed, count(*) turns, sum(u.tokens_in) tokens_in, sum(u.cached) cached, sum(u.tokens_out) tokens_out, sum(u.cost) cost from usage u left join agents a on a.id=u.agent_id left join threads t on t.id=u.thread_id where u.at>=? and coalesce(a.project, nullif(t.project,''), 'main')=? group by 1,2,3 order by cost desc`, from, project)
