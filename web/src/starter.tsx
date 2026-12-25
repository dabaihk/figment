// The first thing a new project needs: somebody to give work to.
import { useState } from 'react'
import * as L from 'lucide-react'
import { api, attempt, go } from './store.ts'
import { Avatar, Button, useAppState, type Agent } from './ui.tsx'
import { LEAD, posts, say } from './voice.ts'

const crew = posts.filter(p => p.starter)
/** Signs on the starter crew. It has no standing orders: it works when it is given something to do. */
async function signOn(cwd: string) {
  let lead = ''
  for (const { blurb, schedule, starter, ...post } of crew) {
    const a = await api<Agent>('POST', '/api/agents', { cwd, surface: 'decisions', run_budget: 5, day_budget: 25, timeout_min: 60, context: 'fresh', ...post, reports_to: lead, review: post.review ?? 'human' })
    if (post.role === LEAD) lead = a.id
  }
}
export function Starter() {
  const s = useAppState(), [busy, setBusy] = useState(false)
  if (!s) return null
  return <section className="card pad starter" aria-label="Your first crew"><div><h1>{say.starter}</h1><p className="muted">{say.starterMore}</p></div>
    <ul>{crew.map(p => <li key={p.role}><Avatar agent={p} size={54} mood="calm" /><span><b>{p.name}</b> <span className="muted">{p.role}</span><small className="muted">{p.blurb}</small></span></li>)}</ul>
    <footer className="row wrap"><Button kind="main" icon={L.UsersRound} busy={busy} onClick={async () => { setBusy(true); await attempt(() => signOn(s.cwd), say.starterDone); setBusy(false) }}>Start with this crew</Button><Button icon={L.ListChecks} onClick={() => go('/setup')}>Answer a few questions</Button><Button kind="quiet" onClick={() => go('/team/new')}>Choose my own</Button></footer></section>
}
