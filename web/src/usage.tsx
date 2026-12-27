import { useState } from 'react'
import { api, attempt, useApi } from './store.ts'
import { Button } from './ui.tsx'

export function Usage({ prompt = false }: { prompt?: boolean }) {
  const { data, reload, error } = useApi<{ enabled: boolean | null }>('/api/usage-sharing', ['usage'])
  const [busy, setBusy] = useState(false)
  if (!data) return !prompt && error ? <p>Usage settings unavailable. {error}</p> : null
  const { enabled } = data
  if (prompt && enabled !== null) return null
  async function choose(value: boolean) {
    setBusy(true)
    await attempt(() => api('PUT', '/api/usage-sharing', { enabled: value }))
    reload()
    setBusy(false)
  }
  return <section className="sec" aria-label="Usage data">
    <header><h2>{enabled === null ? 'Share anonymous usage data to help improve Figment?' : 'Usage data'}</h2></header>
    <div className="card pad">
      <b>Sharing is {enabled ? 'on' : 'off'} for all projects.</b>
      <p className="muted" style={{ margin: '6px 0 12px' }}>If you agree, this server sends three daily yes or no answers to usage.dabai.uk. Did you start a personal session? Did an agent run? Did a workflow start? Reports contain no content or identifiers. The service sees your server’s IP during delivery and keeps only daily totals. You can change this in Settings.</p>
      <div className="row wrap">
        {enabled !== true && <Button disabled={busy} onClick={() => choose(true)}>Share usage data</Button>}
        {enabled !== false && <Button disabled={busy} onClick={() => choose(false)}>{enabled ? 'Stop sharing' : 'No thanks'}</Button>}
      </div>
    </div>
  </section>
}
