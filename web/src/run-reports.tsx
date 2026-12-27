import { useState } from 'react'
import { api, attempt, plural, useApi } from './store.ts'
import { Button, Link, Loading, Tiles } from './ui.tsx'
import { Md } from './content.tsx'

type Report = { id: number; title: string; kind: string; run_id: number | null; read_at: number | null }
type Evidence = { last_run: number | null; runList: { id: number }[]; reportList: Report[] }
const read = (reports: Report[]) => attempt(() => api('POST', '/api/attention/read', { keys: reports.map(r => `report:${r.id}`) }))

export function Preview({ id, mark }: { id: number; mark?: boolean }) {
  const { data, error, reload } = useApi(`/api/reports/${id}`, ['reports'])
  if (error) return <div role="alert">{error} <Button small onClick={reload}>Retry</Button></div>
  if (!data) return <Loading />
  return <div className="rbody">
    <small>{data.run_id ? `Run #${data.run_id}` : 'Unassigned'} · {data.kind}</small>
    <h2><Link to={`/reports/${id}`}>{data.title}</Link></h2>
    <Tiles metrics={data.metrics} /><Md text={data.body} />
    {mark && !data.read_at && <Button small onClick={() => read([data])}>Mark report read</Button>}
  </div>
}

export function RunReports({ task }: { task: Evidence }) {
  const [chosen, choose] = useState<number>()
  const runs = new Set(task.runList.map(r => r.id)), groups = new Map<number | null, Report[]>()
  for (const r of task.reportList) {
    const key = r.run_id && runs.has(r.run_id) ? r.run_id : null
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(r)
  }
  for (const group of groups.values()) group.sort((a, b) => Number(b.kind === 'incident') - Number(a.kind === 'incident') || b.id - a.id)
  const current = task.last_run ? groups.get(task.last_run) ?? [] : []
  const earlier = task.runList.filter(r => r.id !== task.last_run && groups.has(r.id))
  const unread = earlier.flatMap(r => groups.get(r.id)!).filter(r => !r.read_at)
  const incidents = unread.filter(r => r.kind === 'incident').length
  const selected = task.reportList.find(r => r.id === chosen) ?? current[0]
  function list(title: string, reports: Report[]) {
    const pending = reports.filter(r => !r.read_at)
    return <div className="report-group" key={title}><h3>{title} ({reports.length})</h3>
      {reports.map(r => <button key={r.id} type="button" aria-pressed={selected?.id === r.id} onClick={() => choose(r.id)}>
        <small>{r.kind}{!r.read_at && ' · unread'}</small> {r.title}
      </button>)}
      {pending.length > 0 && <Button small kind="quiet" onClick={() => read(pending)}>Mark {plural(pending.length, 'report')} read</Button>}
    </div>
  }
  return <>
    {current.length ? list('Reports from this run', current) : <p className="muted">No report from this run</p>}
    {!!earlier.length && <details><summary>Earlier runs ({unread.length} unread{incidents ? ` · ${plural(incidents, 'incident')}` : ''})</summary>
      {earlier.map(r => list(`Run #${r.id}`, groups.get(r.id)!))}
    </details>}
    {groups.has(null) && list('Unassigned', groups.get(null)!)}
    {selected && <Preview id={selected.id} mark />}
  </>
}
