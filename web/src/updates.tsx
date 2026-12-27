// New releases: a line at the top when one waits for the captain, and the section in the settings.
import * as L from 'lucide-react'
import { ago, api, attempt, go, plural, useApi, useLocal } from './store.ts'
import { Button, confirm, Switch } from './ui.tsx'
import { say } from './voice.ts'

type Updates = {
  possible: boolean; version: { commit: string; date: string; changed: boolean } | null; automatic: boolean; /** Sessions and terminals a restart would interrupt. */ busy: number; asked: boolean; working: boolean
  state: 'current' | 'newer' | 'own' | 'none' | 'off' | 'unknown'; checkedAt: number; error?: string
  available?: { commit: string; date: string; since: number; changes: string[] }
  last?: { at: number; to: string; date: string; ok: boolean; back?: boolean; error?: string; changes: string[] }
}
const useUpdates = () => useApi<Updates>('/api/updates', ['updates']).data
const day = (d: string) => new Date(d).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })
const since = (at: number) => { const a = ago(at); return a === 'now' ? 'just now' : /^\d+ (min|h|d)$/.test(a) ? `${a} ago` : `on ${a}` }
/** The new release could not be installed. */
const failed = (u: Updates) => !!u.last && !u.last.ok && u.last.to === u.available?.commit
async function install(u: Updates) {
  const now = await attempt(() => api<Updates>('GET', '/api/updates')) ?? u
  if (await confirm('Update Figment now?', `It builds for a few minutes, then restarts. ${now.busy ? `${plural(now.busy, 'session or terminal', 'sessions or terminals')} would be interrupted: tasks go on by themselves, a command under way is cut off, terminals close.` : 'Nothing is under way that it would interrupt.'}`, 'Update')) await attempt(() => api('POST', '/api/updates/install'), 'Updating')
}
const Changes = ({ of }: { of: string[] }) => of.length ? <details><summary>What is new</summary><ul>{of.map((c, i) => <li key={i}>{c}</li>)}</ul></details> : null

/** Only where the captain has something to do: with automatic updates, nothing. */
export function UpdateBanner() {
  const u = useUpdates(), [later, setLater] = useLocal('update-later', '')
  if (!u?.available || u.working || u.asked || later === u.available.commit || (u.automatic && !(failed(u) && u.last!.back))) return null
  return <div className="banner"><L.PackageOpen size={16} /><span className="grow">{failed(u) ? 'The new release could not be installed.' : `${say.release} Figment of ${day(u.available.date)} is out.`}</span><Button small onClick={() => { go('/settings'); setTimeout(() => document.getElementById('updates')?.scrollIntoView({ block: 'center' }), 400) }}>Look at it</Button><Button small kind="quiet" onClick={() => setLater(u.available!.commit)}>Later</Button></div>
}
export function UpdateSettings() {
  const u = useUpdates(); if (!u) return null
  const title = !u.possible ? 'This copy cannot update itself' : u.working ? 'Installing the new release' : { current: 'Figment is up to date', newer: `Figment of ${u.available ? day(u.available.date) : 'today'} is out`, own: 'This copy is not a release', none: 'Nothing has been released yet', off: 'Updates are turned off', unknown: 'Not looked yet' }[u.state]
  const more = !u.possible ? 'Only one that was installed with ops/install.sh can.' : u.working ? 'The page loses contact for a few seconds and comes back by itself.' : u.state === 'own' ? 'It has changes of its own, or is ahead of the releases, so it is left as it is.' : u.state === 'off' ? 'In the settings file of the server.' : u.state === 'newer' && u.automatic && !failed(u) ? 'It installs itself as soon as nobody is at work, or after a day at the latest.' : ''
  return <section className="sec" id="updates"><header><h2>Updates</h2></header><div className="card">
    <div className="pad row wrap">{u.working ? <L.LoaderCircle size={20} className="spin" /> : u.state === 'newer' ? <L.PackageOpen size={20} /> : <L.Package size={20} />}<div className="grow"><b>{title}</b>{more && <p className="muted">{more}</p>}
      <p className="muted" style={{ fontSize: 13 }}>{[u.version?.commit && `This is ${u.version.commit.slice(0, 7)} of ${day(u.version.date)}`, u.checkedAt > 0 && `looked ${since(u.checkedAt)}`].filter(Boolean).join(', ')}</p>
      {u.error && <p role="alert" style={{ color: 'var(--bad)' }}>The last look failed. {u.error}</p>}{failed(u) && !u.working && <p role="alert" style={{ color: 'var(--bad)', overflowWrap: 'anywhere' }}>{u.last!.error}</p>}
      {u.available ? <Changes of={u.available.changes} /> : u.last?.ok && <><p className="muted" style={{ fontSize: 13 }}>Updated {since(u.last.at)}.</p><Changes of={u.last.changes} /></>}</div>
      {u.possible && u.state !== 'off' && !u.working && <>{u.state === 'newer' && <Button kind="main" busy={u.asked} onClick={() => void install(u)}>{failed(u) ? 'Try again' : 'Update now'}</Button>}<Button busy={u.asked} onClick={() => void attempt(() => api('POST', '/api/updates/check'), 'Looking')}>Check</Button></>}</div>
    {u.possible && u.state !== 'off' && <div className="pad row" style={{ borderTop: '1px solid var(--line)' }}><span className="grow"><b>Install new releases by itself</b><p className="muted" style={{ fontSize: 13 }}>Off, a line at the top of the page says when one is out.</p></span><Switch label="Install new releases by itself" on={u.automatic} onChange={v => void attempt(() => api('PUT', '/api/updates', { automatic: v }), 'Saved')} /></div>}
  </div></section>
}
