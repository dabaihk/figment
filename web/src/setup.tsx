// Setting up a project: Pip's questionnaire, and what a setup would change, for the captain to accept or not.
import { isPaid, payName } from './backends.tsx'
import { programName } from './codex.tsx'
import { useState } from 'react'
import * as L from 'lucide-react'
import { ago, api, attempt, go, plural, toast, usd, useApi } from './store.ts'
import { Avatar, Button, Empty, Head, Link, Loading, MODES, useAppState, useEveryone } from './ui.tsx'
import { Md } from './content.tsx'
import { Questions } from './questionnaire.tsx'
import { missing, type Answers, type Questionnaire } from '../../server/questionnaire.ts'
import type { Changes } from '../../server/setup.ts'
import { say } from './voice.ts'

const NAMES: Record<string, string> = { role: 'Role', goal: 'Goal', instructions: 'Instructions', reports_to: 'Reports to', review: 'Work checked by', surface: 'What reaches you', mode: 'May do without asking', backend: 'Program', model: 'Model', effort: 'Effort', context: 'Conversation', worktree: 'Own worktree', run_budget: 'Dollars per run', day_budget: 'Dollars per day', timeout_min: 'Minutes per run', max_parallel: 'Tasks at once', icon: 'Icon', color: 'Colour', face: 'Face', enabled: 'On duty' }
const REVIEW: Record<string, string> = { human: 'you', lead: 'their lead', none: 'nobody' }
const word = (k: string, v: any) => k === 'backend' ? `${programName(v)}${isPaid(v) ? `, ${payName(v)}, billed by token` : ''}` : k === 'mode' ? MODES[v]?.label ?? v : k === 'review' ? REVIEW[v] ?? v : k === 'reports_to' ? v || 'you' : k === 'surface' ? v === 'results' ? 'every result' : 'decisions only' : typeof v === 'boolean' ? v ? 'yes' : 'no' : ['run_budget', 'day_budget', 'timeout_min', 'max_parallel'].includes(k) && !v ? 'no limit' : v === '' || v == null ? 'not set' : String(v)
const money = (v: number, per: string) => v ? `${usd(v)} ${per}` : `no limit ${per}`

const orderWords = (o: Changes['orders'][number]['order']) => `${'event' in o.when ? `On ${o.when.event}${o.when.agent ? ` by ${o.when.agent}` : ''}${o.when.kind ? `, only of the kind ${o.when.kind}` : ''}` : 'cron' in o.when ? `On the schedule ${o.when.cron}` : `Every ${plural(o.when.minutes, 'minute')}`}: ${'workflow' in o.start ? `start the workflow “${o.start.workflow}”` : `give ${o.start.agent} the task “${o.start.title}”`}, at most ${o.max_per_hour} times an hour${o.enabled ? '' : ' (turned off)'}`
function ChangesView({ c }: { c: Changes }) {
  return <div className="setup">
    {c.mission && <section><h2>Mission</h2><p className="card pad">{c.mission.after || 'None'}{c.mission.before && <small className="muted" style={{ display: 'block', marginTop: 6 }}>Until now: {c.mission.before}</small>}</p></section>}
    {c.agents.length > 0 && <section><h2>{plural(c.agents.length, 'agent')}</h2><ul>{c.agents.map(({ name, isNew, agent: a, before }) => { const M = MODES[a.mode] ?? MODES.default, moved = Object.keys(before); return <li key={name} className="card pad"><header className="row"><Avatar agent={a as any} size={54} mood="calm" /><div className="grow"><b>{name}</b> <span className="muted">{a.role}</span><small className="muted" style={{ display: 'block' }}>{a.goal}</small></div><span className={`chip ${isNew ? 'good' : moved.length ? 'warn' : ''}`}>{isNew ? 'New' : moved.length ? 'Changes' : 'Stays'}</span></header>
      {isNew ? <><p className="facts"><span className={`chip ${['auto', 'acceptEdits'].includes(a.mode) ? 'warn' : ''}`} title={M.hint}><M.icon size={13} />{M.label}</span><span>Reports to {word('reports_to', a.reports_to)}</span><span>Work checked by {word('review', a.review)}</span><span>{money(a.run_budget, 'per run')}, {money(a.day_budget, 'per day')}</span></p>{a.instructions && <details><summary className="muted">Instructions</summary><Md text={a.instructions} /></details>}<Rest a={a} /></>
        : <dl className="dl">{moved.map(k => <div key={k} className={String(a[k]).length > 60 ? 'long' : ''}><dt>{NAMES[k] ?? k}</dt><dd><del className="muted">{word(k, before[k])}</del> <L.ArrowRight size={12} /> <ins>{word(k, a[k])}</ins></dd></div>)}</dl>}</li> })}</ul></section>}
    {c.workflows.map(w => <section key={w.name}><h2>Workflow: {w.name} <span className={`chip ${w.isNew ? 'good' : w.changed ? 'warn' : ''}`}>{w.isNew ? 'New' : w.changed ? 'Changes' : 'Stays'}</span></h2><div className="card pad"><p className="muted">{[w.about, w.crew_may_start ? 'Agents may start it by themselves' : 'Only you start it', `at most ${plural(w.max_rounds, 'round')} back`, w.budget ? `up to ${usd(w.budget)} for each run` : ''].filter(Boolean).join(' · ')}</p>
      <ol>{w.steps.map(s => <li key={s.name}><b>{s.name}</b> <span className="muted">{s.agent || s.type}</span>{s.ways.length > 0 && <small className="muted" style={{ display: 'block' }}>{s.ways.map(([p, to]) => p ? `${p}: ${to}` : `Then ${to}`).join(' · ')}</small>}{s.details.length > 0 && <details><summary className="muted">What it is told</summary>{s.details.map(([k, v]) => <p key={k} style={{ whiteSpace: 'pre-wrap' }}><b>{k}</b><br />{v}</p>)}</details>}</li>)}</ol></div></section>)}
    {c.orders?.length > 0 && <section><h2>{say.orders}</h2><ul>{c.orders.map(({ name, isNew, changed, order: o, before }) => { const more = 'workflow' in o.start ? o.start.text : [o.start.brief, o.start.acceptance && `Done when: ${o.start.acceptance}`].filter(Boolean).join('\n\n'); return <li key={name} className="card pad"><b>{name}</b> <span className={`chip ${isNew ? 'good' : changed ? 'warn' : ''}`}>{isNew ? 'New' : changed ? 'Changes' : 'Stays'}</span><p>{orderWords(o)}</p>{changed && before && <small className="muted">Until now: {orderWords(before)}</small>}{more && <details><summary className="muted">What it is told</summary><p style={{ whiteSpace: 'pre-wrap' }}>{more}</p></details>}</li> })}</ul></section>}
  </div>
}
/** What a new agent has that is not usual, so that nothing is accepted unseen. */
function Rest({ a }: { a: Record<string, any> }) {
  const odd = Object.entries({ surface: 'decisions', backend: '', model: '', effort: '', context: 'fresh', worktree: false, max_parallel: 0, enabled: true, timeout_min: 60 }).filter(([k, usual]) => a[k] !== usual)
  return odd.length ? <p className="facts">{odd.map(([k]) => <span key={k}>{NAMES[k]}: {word(k, a[k])}</span>)}</p> : null
}

export function SetupPage() {
  const s = useAppState(), form = useApi<Questionnaire>('/api/onboarding').data, pip = useEveryone()?.find(a => a.duty === 'setup'), [answers, setAnswers] = useState<Answers>({}), [plan, setPlan] = useState<{ setup: any; notes: string[]; changes: Changes }>(), [busy, setBusy] = useState('')
  if (!s || !form) return <Loading />
  const open = missing(form.questions, answers), act = async (what: string, f: () => Promise<unknown>) => { setBusy(what); await attempt(f); setBusy('') }
  const show = () => act('plan', async () => { setPlan(await api('POST', '/api/onboarding/plan', { answers })); document.querySelector('main')?.scrollTo(0, 0) })
  const sign = () => act('sign', async () => { const c = await api<Changes>('POST', '/api/setup', plan!.setup); toast(c.agents.length ? say.starterDone : 'Saved'); go('/team') })
  const talk = pip?.enabled && <Button icon={L.MessagesSquare} busy={busy === 'talk'} disabled={!!busy} onClick={() => act('talk', async () => { const t = await api('POST', '/api/onboarding/talk', { answers }); go(`/threads/${t.id}`) })}>Talk it over with {pip.name}</Button>
  const nothing = plan && !plan.changes.mission && !plan.changes.agents.length && !plan.changes.workflows.length && !plan.changes.orders.length
  return <div className="page" style={{ maxWidth: 760 }}><Head back={['/team', say.team]} title={<span className="row" style={{ gap: 16 }}>{pip && <Avatar agent={pip} size={84} mood={plan ? 'happy' : 'calm'} />}<span>{plan ? say.pipPlan : say.pip(s.project.name)}</span></span>} sub={plan ? say.pipPlanMore : say.pipMore} />
    {plan ? <>{plan.notes.length > 0 && <ul className="card pad notes">{plan.notes.map(n => <li key={n}>{n}</li>)}</ul>}{nothing ? <Empty icon={L.CircleCheckBig} title="There is nothing to add">Everybody you asked for is here already.</Empty> : <ChangesView c={plan.changes} />}
      <footer className="row wrap setup-end">{!nothing && <Button kind="main" icon={L.UsersRound} busy={busy === 'sign'} disabled={!!busy} onClick={sign}>{plan.changes.agents.length ? 'Sign them on' : 'Save this'}</Button>}<Button icon={L.ChevronLeft} disabled={!!busy} onClick={() => setPlan(undefined)}>Change my answers</Button>{talk}</footer></>
      : <form className="setup" onSubmit={e => { e.preventDefault(); if (!open.length) void show() }}><Questions questions={form.questions} value={answers} onChange={setAnswers} />
        <footer className="row wrap setup-end"><Button kind="main" type="submit" icon={L.Eye} busy={busy === 'plan'} disabled={!!busy || open.length > 0} title={open[0] && `Still open: ${open[0].ask}`}>Show me the crew</Button>{talk}<Button kind="quiet" onClick={() => go('/team')}>Not now</Button></footer></form>}</div>
}

type Proposal = { id: number; title: string; why: string; author: string; status: string; note: string; thread_id: string; created_at: number; changes: Changes | null; problem: string }
const ENDED: Record<string, string> = { accepted: 'You accepted this.', declined: 'You declined this. Nothing was changed.', replaced: 'A later proposal from the same conversation took its place.' }
/** What a proposal would change, on its card on the bridge. */
export function Proposed({ id }: { id: number }) {
  const r = useApi<Proposal>(`/api/proposals/${id}`, ['proposals', 'agents', 'workflows', 'settings']), p = r.data
  return !p ? r.error ? <p className="m-note error"><L.OctagonAlert size={15} />{r.error}</p> : <Loading /> : <>{p.problem && <p className="m-note error"><L.OctagonAlert size={15} />It no longer fits, so it can only be declined: {p.problem}</p>}{p.changes && <ChangesView c={p.changes} />}</>
}
export function ProposalPage({ id }: { id: number }) {
  const r = useApi<Proposal>(`/api/proposals/${id}`, ['proposals', 'agents', 'workflows', 'settings']), p = r.data, [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  if (!p) return r.error ? <div className="page"><Empty icon={L.UserRoundCog} title="That proposal does not exist" action={<Button onClick={() => go('/')}>Back to the {say.home.toLowerCase()}</Button>} /></div> : <Loading />
  const answer = async (yes: boolean) => { setBusy(true); const ok = await attempt(() => api('POST', `/api/proposals/${id}/answer`, { yes, note }), yes ? 'Accepted. It is in place.' : 'Declined. Nothing was changed.'); setBusy(false); if (ok) go(yes ? '/team' : '/') }
  return <div className="page" style={{ maxWidth: 760 }}><Head back={['/', say.home]} title={p.title} sub={<>{p.author === 'a session' ? 'A session' : p.author} proposes this · {ago(p.created_at)} · <Link to={`/threads/${p.thread_id}`}>Conversation</Link></>} />
    <div className="said" style={{ marginBottom: 22 }}><Md text={p.why} /></div>{p.status !== 'open' && <p className="m-note">{ENDED[p.status]}{p.note && ` ${p.note}`}</p>}{p.problem && <p className="m-note error"><L.OctagonAlert size={15} />It no longer fits: {p.problem}</p>}
    {p.changes && <ChangesView c={p.changes} />}
    {p.status === 'open' && <footer className="setup-end" style={{ display: 'grid', gap: 10 }}><textarea rows={2} value={note} onChange={e => setNote(e.target.value)} aria-label="Note" placeholder="A note, such as what you would rather have" /><div className="row wrap"><Button kind="main" icon={L.Check} busy={busy} disabled={!!p.problem} onClick={() => answer(true)}>Accept</Button><Button icon={L.X} busy={busy} onClick={() => answer(false)}>Decline</Button></div></footer>}</div>
}
