// What the pages say about Codex: the sign-in, its limits, and what the modes mean there.
import { useEffect, useState } from 'react'
import * as L from 'lucide-react'
import { api, attempt, go, useApi } from './store.ts'
import { Button, confirm, Switch, useAppState } from './ui.tsx'
import { CopyButton } from './content.tsx'

export type Program = 'claude' | 'codex'
export const programName = (p?: string) => p === 'codex' || p === 'openai-api' ? 'Codex' : 'Claude'
/** Claude is what a session is unless something says otherwise. */
export const Mark = ({ of }: { of?: string }) => of === 'codex' ? <span className="chip prog" title="This session is driven by Codex">Codex</span> : null
export const CODEX_MODES: Record<string, string> = {
  default: 'Asks before changes, and before commands that are not known to be harmless.', acceptEdits: 'Changes and commands inside the folder run unasked, in the sandbox.', plan: 'Reads only.',
  auto: 'Runs unasked in the sandbox. A reviewer of Codex decides what may leave it.', dontAsk: 'Never asks, and stays in the sandbox.',
}
export const modeHint = (mode: string, full?: boolean) => full && mode !== 'plan' ? 'Full access: no sandbox, and nothing asks first. It can read and change everything on this server.' : `${CODEX_MODES[mode] ?? ''} ${mode === 'plan' ? 'There is no network.' : mode === 'acceptEdits' ? 'The sandbox has no network: a command that needs it asks for it.' : mode === 'default' ? 'A command you allow has the network and the services of the server.' : 'Commands have the network and the services of the server, such as systemd. Through those they can do anything on it.'}`

const span = (m: number) => m === 10080 ? 'week' : m === 1440 ? 'day' : m % 10080 === 0 ? `${m / 10080} weeks` : m % 1440 === 0 ? `${m / 1440} days` : m % 60 === 0 ? `${m / 60} hour window` : `${m} minute window`
type Window = { usedPercent: number; minutes: number | null; resetsAt: number | null; credits: { hasCredits: boolean; unlimited: boolean; balance: string | null } | null }
/** The windows that still run, as the meters show them, and what is there beyond the plan. */
export function codexLimits(limits: Record<string, Window> = {}) {
  const now = Object.values(limits).filter(l => !l.resetsAt || l.resetsAt * 1000 > Date.now()).sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0)), c = Object.values(limits).find(l => l.credits)?.credits
  return { windows: now.map(l => ({ key: String(l.minutes), label: `Codex, ${l.minutes ? span(l.minutes) : 'plan'}`, used: l.usedPercent / 100, resetsAt: l.resetsAt })), credits: c?.unlimited ? 'unlimited' : c?.hasCredits ? c.balance ?? 'some' : '', full: now.some(l => l.usedPercent >= 100) }
}

type Page = { installed: false } | { installed: true; state: 'in' | 'out' | 'key' | 'unknown'; email: string | null; plan: string | null; login: { url: string; code: string } | null; failure: string }
/** Signed in or not, and the way there. `quiet` shows nothing once somebody is signed in. */
export function CodexAccount({ quiet }: { quiet?: boolean }) {
  const p = useApi<Page>('/api/codex', ['account']).data, [busy, setBusy] = useState(false), [shown, show] = useState<Page>()
  useEffect(() => show(undefined), [p])
  const now = shown ?? p, act = async (what: string, said?: string) => { setBusy(true); const r = await attempt(() => api<Page>('POST', `/api/codex/${what}`), said); if (r) show(r); setBusy(false) }
  if (!now?.installed || (quiet && now.state === 'in')) return null
  if (now.login) return <section className="ask" aria-label="Sign in to Codex"><header><L.KeyRound size={18} /><div className="grow"><h3>Sign in to Codex with ChatGPT</h3><p className="muted">Open the address, sign in there and type in this code. This page notices when you are done.</p></div></header>
    <div className="device"><a href={now.login.url} target="_blank" rel="noreferrer">{now.login.url}</a><div className="row"><b className="mono" aria-label="Code">{now.login.code}</b><CopyButton text={() => (now.login?.code ?? '')} /></div></div>
    <p className="muted" style={{ fontSize: 13 }}>Type the code only at this address, and give it to nobody.</p>
    <footer><span className="row muted"><L.LoaderCircle size={14} className="spin" />Waiting for you</span><span className="grow" /><Button kind="quiet" busy={busy} onClick={() => act('cancel')}>Cancel</Button></footer></section>
  if (now.state === 'in') return <div className="card pad row wrap"><L.CircleCheck size={20} style={{ color: 'var(--good)' }} /><div className="grow"><b>Signed in with ChatGPT</b><p className="muted">{[now.email, now.plan && `${now.plan} plan`].filter(Boolean).join(' · ')}</p></div><Button busy={busy} onClick={() => act('check', 'Checked')}>Check</Button><Button kind="quiet" onClick={async () => { if (await confirm('Sign out of Codex?', 'Codex sessions stay here, and cannot go on until somebody signs in again.', 'Sign out')) void act('signout', 'Signed out') }}>Sign out</Button></div>
  return <section className="ask" aria-label="Sign in to Codex"><header><L.KeyRound size={18} /><div className="grow"><h3>{now.state === 'key' ? 'There is an API key in the Codex folder' : now.state === 'unknown' ? 'Codex did not say whether it is signed in' : 'Sign in to Codex'}</h3>
    <p className="muted">{now.state === 'key' ? 'The Codex folder of Figment holds an API key, which Figment did not put there. Nothing starts with it. Sign out, and sign in with ChatGPT, or enter a key below under What pays for the work.' : 'With your ChatGPT account. Figment keeps this login apart from the one you use in Codex yourself, so it is needed once more here.'}</p>{now.failure && <p role="alert" style={{ color: 'var(--bad)' }}>{now.failure}</p>}</div></header>
    <footer>{now.state === 'key' ? <Button kind="main" busy={busy} onClick={() => act('signout', 'Signed out')}>Sign out</Button> : <Button kind="main" icon={L.LogIn} busy={busy} onClick={() => act('signin')}>Sign in with ChatGPT</Button>}<Button disabled={busy} onClick={() => act('check')}>Check again</Button></footer></section>
}
/** Once for each program: its plan has run out, until when, and what waits for it. */
export function PlansOut() {
  const s = useAppState(), [busy, setBusy] = useState(false)
  return <>{s?.plans.map(p => p.kind !== 'limit' || p.backend.endsWith('-api') || p.next ? <section key={p.backend} className="card pad row wrap" style={{ marginBottom: 14 }} aria-label={`The ${p.name} cannot go on`}><L.Hourglass size={20} style={{ color: 'var(--warn)' }} /><div className="grow"><b>{p.why}</b><p className="muted">{p.next ? `Work goes on with the ${p.next}, as you allowed.` : p.kind === 'cap' ? `Nothing new starts with it until ${new Date(p.until).toLocaleDateString([], { day: 'numeric', month: 'long' })}, or until you raise the cap.` : 'Nothing starts with it.'}{!p.next && p.tasks > 0 ? p.tasks === 1 ? ' One task waits.' : ` ${p.tasks} tasks wait.` : ''}</p></div>{p.kind === 'limit' && <Button busy={busy} onClick={async () => { setBusy(true); await attempt(() => api('POST', `/api/plans/${p.backend}/try`), 'Trying'); setBusy(false) }}>Try now</Button>}<Button kind="quiet" onClick={() => go('/settings')}>Settings</Button></section> : <section key={p.backend} className="card pad row wrap" style={{ marginBottom: 14 }} aria-label={`The ${programName(p.backend)} plan has run out`}><L.Hourglass size={20} style={{ color: 'var(--warn)' }} /><div className="grow"><b>The {programName(p.backend)} plan has run out</b><p className="muted">Until {new Date(p.until).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}. {p.tasks === 0 ? 'No task waits for it.' : p.tasks === 1 ? 'One task waits and goes on by itself.' : `${p.tasks} tasks wait and go on by themselves.`}</p></div>
    <Button busy={busy} onClick={async () => { setBusy(true); await attempt(() => api('POST', `/api/plans/${p.backend}/try`), 'Trying'); setBusy(false) }}>Try now</Button></section>)}</>
}
/** Under the box where a message to Codex is written. */
export const ModeHint = ({ mode }: { mode: string }) => <p className="mode-hint muted">{modeHint(mode, useAppState()?.codex?.full)}</p>
export function CodexSettings() {
  const s = useAppState(), c = s?.codex; if (!c) return null
  const { credits, full } = codexLimits(c.limits)
  return <section className="sec" id="codex"><header><h2>Codex on this server</h2></header><CodexAccount /><div className="card pad row" style={{ marginTop: 10 }}><span className="grow"><b>Codex works with full access</b><p className="muted" style={{ fontSize: 13 }}>No sandbox and no permission questions, for your sessions and the crew, in every mode but Plan. Codex can then read and change everything the account {s.host.user} can on this server, keys and private folders included.</p></span><Switch label="Codex works with full access" on={c.full} onChange={async v => { if (!v || await confirm('Give Codex full access?', `Every Codex session and agent, except in Plan, then does anything the account ${s.host.user} can on this server, and nothing asks you first.`, 'Give full access')) void attempt(() => api('PUT', '/api/settings', { codex_full_access: v }), 'Saved') }} /></div><div className="card pad row" style={{ marginTop: 10 }}><span className="grow"><b>The crew may use ChatGPT credits</b><p className="muted" style={{ fontSize: 13 }}>Off, the crew waits once the plan is used up. Your own sessions are not held back.</p></span><Switch label="The crew may use ChatGPT credits" on={s.credits} onChange={v => void attempt(() => api('PUT', '/api/settings', { codex_credits: v }), 'Saved')} /></div><p className="muted" style={{ marginTop: 8, fontSize: 13 }}>Dollars of Codex are counted from its tokens: an estimate with the login, our own sum of what is billed with a key. They are taken at the <a href={s.prices.source} target="_blank" rel="noreferrer">API prices of OpenAI</a> of {s.prices.date}. A model without a price there counts as the dearest one, and cannot be used with a key.</p>{credits && <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>This account has bought credits ({credits}). {full ? 'The plan is used up, so Codex is using them now.' : 'Codex goes on with them once the plan is used up.'}</p>}</section>
}
