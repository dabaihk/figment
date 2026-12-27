// The ways to pay: the login or a key for each program. What a page may offer, what a run used, and the settings of all four.
import { useState } from 'react'
import * as L from 'lucide-react'
import { readiness } from './readiness.ts'
import { api, attempt, go, usd, useApi } from './store.ts'
import { Button, confirm, Select, Switch, useAppState, type AppState } from './ui.tsx'

export type Backend = { id: string; name: string; program: 'claude' | 'codex'; enabled: boolean; cap: number; fallback: string; standard: boolean }
type Way = Backend & { signIn: string; key: string | null; env: boolean; envUsed: boolean; spent: number; held: number; stop: { kind: string; why: string; until: number } | null; limits: string | null }
const NAMES: Record<string, string> = { claude: 'Claude login', codex: 'ChatGPT login', 'claude-api': 'Anthropic key', 'openai-api': 'OpenAI key' }
export const isPaid = (b?: string) => b === 'claude-api' || b === 'openai-api'
export const isCodex = (b?: string) => b === 'codex' || b === 'openai-api'
/** With a key in the environment and no login, sessions on the login are billed to that key. */
export const payName = (b: string, billed = false) => NAMES[billed && b === 'claude' ? 'claude-api' : b] ?? b
export const standardOf = (s?: AppState) => s?.backends.find(b => b.standard)?.id ?? 'claude'
/** What can be chosen for new work. One that is off is still shown where it was chosen before. */
export const choices = (s: AppState, now?: string): [string, string][] => s.backends.filter(b => (b.enabled && (b.program === 'claude' || s.codex)) || b.id === now)
  .map(b => [b.id, b.id === 'claude' ? 'Claude' : b.id === 'codex' ? 'Codex' : `${b.program === 'codex' ? 'Codex' : 'Claude'} with the ${b.name}, billed by token`])
/** Whether Claude can start at all, so that nobody is asked to sign in who works with a key. */
export const claudeReady = (s: AppState) => !!s.account?.signedIn || s.backends.some(b => b.id === 'claude-api' && b.enabled)
export function ProviderNotice({ agent }: { agent?: { name: string; backend: string } }) {
  const s = useAppState(), { data } = useApi<Way[]>('/api/backends', ['account', 'settings', 'runs'])
  if (!s || !data) return null
  const want = agent?.backend || standardOf(s)
  const { available, selected, fallback, checking } = readiness(s, data, want)
  if (selected && available.includes(selected)) return null
  const setup = (label: string) => <Button small onClick={() => go('/settings')}>{label}</Button>
  if (agent) {
    if (!available.length || (checking && want === 'codex')) return null
    const name = isCodex(want) ? 'Codex' : 'Claude'
    return <div className="row wrap muted">{agent.name} uses {payName(want)}. {selected?.stop?.why}
      {fallback ? `The ${payName(fallback.id)} takes over.` : setup(`Set up ${name}`)}</div>
  }
  const way = available[0]
  if (!way && checking) return <p role="status">Checking Codex…</p>
  if (!way) {
    const stop = selected?.stop ?? data.find(w => w.enabled && w.stop)?.stop
    return <div className="row wrap">{stop?.why}{setup(stop && ['cap', 'held', 'limit'].includes(stop.kind) ? 'Review limits' : 'Configure a provider')}</div>
  }
  const program = way.program === 'codex' ? 'Codex' : 'Claude'
  return <div className="row wrap"><b>{program} ready</b><Button small onClick={() => go(`/threads?backend=${way.id}`)}>Start a {program} session</Button></div>
}

/** Billed dollars and estimates are never one figure. */
export function dollars(cost: number, billed: number) {
  const rest = cost - billed
  return billed > 0 && rest > 0.00001 ? `${usd(billed)} billed, about ${usd(rest)} estimated` : billed > 0 ? `${usd(billed)} billed` : cost > 0 ? `about ${usd(cost)}` : usd(0)
}
export const Dollars = ({ cost, billed }: { cost: number; billed: number }) => <span className="num" title={billed > 0 ? 'Billed: by our own count, not the bill of the provider' : 'An estimate at API prices. A plan pays for it'}>{dollars(cost, billed)}</span>

export function Backends() {
  const s = useAppState(), { data } = useApi<Way[]>('/api/backends', ['account', 'settings', 'runs']); if (!s || !data) return null
  const list = data.filter(w => w.program === 'claude' || s.codex)
  return <section className="sec" id="pay"><header><h2>What pays for the work</h2></header>
    <p className="muted" style={{ marginBottom: 10, fontSize: 13 }}>Work never goes from a plan to a key by itself. When a plan has run out, it waits, unless you let a key take over here.</p>
    <div className="card">{list.map((w, i) => <WayRow key={w.id} w={w} all={list} first={!i} />)}</div>
    <p className="muted" style={{ marginTop: 8, fontSize: 13 }}><b>A key is never quite safe on this server.</b> It is kept in a file that the file tools of the sessions cannot open, but a session that may run any command can get at it. The month cap counts what Figment knows of, by its own sum. What holds in any case is a spending limit at the provider{list.filter(w => w.limits).map((w, i) => <span key={w.id}>{i ? ' and ' : ': '}<a href={w.limits!} target="_blank" rel="noreferrer">{w.program === 'codex' ? 'OpenAI' : 'Anthropic'}</a></span>)}.</p></section>
}
function WayRow({ w, all, first }: { w: Way; all: Way[]; first: boolean }) {
  const paid = isPaid(w.id), [typing, setTyping] = useState(false), [key, setKey] = useState(''), [cap, setCap] = useState(String(w.cap || '')), other = all.find(o => o.program === w.program && o.id !== w.id)
  const put = (p: any, said = 'Saved') => attempt(async () => { await api('PUT', `/api/backends/${w.id}`, p); return true }, said)
  const enter = async () => { if (await attempt(async () => { await api('PUT', `/api/backends/${w.id}/key`, { key }); return true }, 'Key saved')) { setKey(''); setTyping(false) } }
  const takeOver = async (on: boolean) => {
    if (!on) return put({ fallback: '' })
    const text = isPaid(other!.id) ? `Whenever the ${w.name} cannot go on, sessions and agents that use it continue with the ${other!.name}, without asking again. That is billed by token, up to the cap of ${usd(other!.cap)} a month. ${usd(other!.spent)} of it is spent this month.` : `Whenever the ${w.name} cannot go on, sessions and agents that use it continue with the ${other!.name}. Your plan pays for that.`
    if (await confirm(`Let the ${other!.name} take over?`, text, 'Let it take over')) void put({ fallback: other!.id })
  }
  const has = !!w.key || w.env
  return <div className="pad" role="group" aria-label={w.name} style={{ display: 'grid', gap: 10, ...(first ? {} : { borderTop: '1px solid var(--line)' }) }}>
    <div className="row wrap"><span className="grow"><b>{w.name}</b>{paid && <span className="chip" style={{ marginLeft: 8 }}>billed by token</span>}{w.key && <span className="muted mono" style={{ marginLeft: 8, fontSize: 13 }}>ends in {w.key}</span>}
      <p className="muted" style={{ fontSize: 13 }}>{!paid ? `Runs ${w.program === 'codex' ? 'Codex' : 'Claude'} with the login above.` : w.env ? `The key comes from the environment of the service.${w.envUsed ? ' Nobody is signed in to Claude, so sessions use it now.' : ''}${w.cap ? '' : ' Enter a month cap to limit it.'}` : has ? `Runs ${w.program === 'codex' ? 'Codex. The dollars are our own sum of its tokens, not the bill' : 'Claude'}.` : 'No key yet.'}</p>
      {w.stop && w.stop.kind !== 'key' && <p role="alert" style={{ color: 'var(--warn)', fontSize: 13 }}>{w.stop.why}</p>}</span>
      <Switch label={`Use the ${w.name}`} on={w.enabled} onChange={v => { if (v && paid && !w.cap && Number(cap) > 0) void put({ enabled: true, cap: Number(cap) }); else void put({ enabled: v }) }} /></div>
    {paid && <div className="row wrap">{typing || !has ? <form className="row grow" onSubmit={e => { e.preventDefault(); void enter() }}><input type="password" autoComplete="off" aria-label={`Key for the ${w.name}`} className="mono grow" value={key} onChange={e => setKey(e.target.value)} placeholder={w.id === 'claude-api' ? 'sk-ant-…' : 'sk-…'} /><Button disabled={!key.trim()} onClick={enter}>Save the key</Button>{typing && <Button kind="quiet" onClick={() => { setTyping(false); setKey('') }}>Cancel</Button>}</form>
      : <><Button small onClick={() => setTyping(true)}>{w.env ? 'Enter a key here' : 'Replace the key'}</Button>{w.key && <Button small kind="quiet" onClick={async () => { if (await confirm(`Delete the ${w.name}?`, 'Work that uses it stops until there is another one. The key itself stays valid at the provider: withdraw it there.', 'Delete')) void attempt(() => api('DELETE', `/api/backends/${w.id}/key`), 'Deleted') }}>Delete</Button>}</>}
      <span className="row">Month cap $<input type="number" min={0} step={5} style={{ width: 96 }} aria-label={`Month cap for the ${w.name}`} value={cap} onChange={e => setCap(e.target.value)} onBlur={() => { if ((Number(cap) || 0) !== w.cap) void put({ cap: Number(cap) || 0 }).then(ok => { if (!ok) setCap(String(w.cap || '')) }) }} /></span>
      <span className="muted" style={{ fontSize: 13 }}>{usd(w.spent)} billed this month{w.held > 0 ? `, up to ${usd(w.held)} held for what runs` : ''}</span></div>}
    {(w.fallback || (w.enabled && other?.enabled)) && other && <div className="row"><span className="grow" style={{ fontSize: 13 }}>When it cannot go on, the {other.name} takes over{isPaid(other.id) ? `, up to ${usd(other.cap)} a month` : ''}</span><Switch label={`The ${other.name} takes over from the ${w.name}`} on={!!w.fallback} onChange={v => void takeOver(v)} /></div>}
    {w.id === 'claude-api' && w.enabled && <div className="row"><span className="grow" style={{ fontSize: 13 }}>Use it wherever nothing else is chosen: agents left on Claude, what is built in, dictation</span><Switch label="Use the Anthropic key by default" on={w.standard} onChange={v => void put({ standard: v })} /></div>}
  </div>
}
/** What pays for a new session, where there is more than one way. */
export function PayPicker({ program, value, onChange }: { program: string; value: string; onChange: (v: string) => void }) {
  const s = useAppState(), list = s?.backends.filter(b => b.enabled && b.program === program) ?? []
  return list.length > 1 || isPaid(list[0]?.id) ? <Select title="What pays for it" value={value} onChange={onChange} options={list.map(b => [b.id, isPaid(b.id) ? `${b.name}, billed by token` : b.name])} /> : null
}
