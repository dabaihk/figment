import { useState } from 'react'
import * as L from 'lucide-react'
import { api, attempt, useApi, type Ask } from './store.ts'
import { Button, MODES } from './ui.tsx'
import { CopyButton, Md } from './content.tsx'
import { Term } from './panels.tsx'
import { say } from './voice.ts'
import { FollowUp } from './followup.tsx'
import { describe, ToolInput } from './tools.tsx'
import { programName } from './codex.tsx'
import { QuestionField } from './questionnaire.tsx'
import { list, type Answer, type Question } from '../../server/questionnaire.ts'

/** Answers a question, a plan or a permission request, wherever it is shown. */
export function AskCard({ ask, cwd, by, compact, onDone }: { ask: Ask; cwd: string; by?: string | null; compact?: boolean; onDone?: () => void }) {
  const [busy, setBusy] = useState(false), [note, setNote] = useState(''), [noting, setNoting] = useState(false), [given, give] = useState<Record<string, Answer>>({})
  const send = async (body: any) => { setBusy(true); await attempt(() => api('POST', `/api/threads/${ask.thread}/asks/${ask.id}`, body)); setBusy(false); onDone?.() }
  const refuse = noting && <div className="row"><input autoFocus value={note} onChange={e => setNote(e.target.value)} placeholder={ask.kind === 'plan' ? 'What should change?' : `Tell ${programName(ask.backend)} what to do instead (optional)`} onKeyDown={e => { if (e.key === 'Enter') void send({ decision: 'deny', message: note }) }} /><Button kind="main" busy={busy} onClick={() => send({ decision: 'deny', message: note })}>Send</Button></div>
  if (ask.kind === 'question') {
    const qs: Question[] = (ask.input.questions ?? []).map((q: any) => ({ key: q.question, ask: q.question, kind: q.multiSelect ? 'many' : 'one', other: 'Or type your own answer', options: q.options.map((o: any) => ({ value: o.label, label: o.label, hint: o.description })) }))
    const answers = () => Object.fromEntries(qs.map(q => [q.key, list(given[q.key]).join(', ')])), ready = qs.every(q => list(given[q.key]).length), single = qs.length === 1 && qs[0].kind === 'one'
    // One question with one answer: choosing it is enough.
    return <section className="ask" aria-label="Question">{qs.map(q => <QuestionField key={q.key} q={q} value={given[q.key] ?? ''} disabled={busy} icon={<L.MessageCircleQuestion size={18} style={{ color: 'var(--warn)', flex: 'none', marginTop: 2 }} />} onChange={a => give(g => ({ ...g, [q.key]: a }))} onPick={v => { if (single) void send({ decision: 'allow', answers: { [q.key]: v } }) }} onEnter={() => { if (ready) void send({ decision: 'allow', answers: answers() }) }} />)}
      <footer>{(!single || ready) && <Button kind="main" busy={busy} disabled={!ready} onClick={() => send({ decision: 'allow', answers: answers() })}>Send answer</Button>}<Button kind="quiet" disabled={busy} onClick={() => send({ decision: 'deny', message: 'The user skipped the question. Use your own judgement and say what you assumed.' })}>Skip, let {programName(ask.backend)} decide</Button></footer></section>
  }
  if (ask.kind === 'plan') return <section className="ask" aria-label="Plan to approve"><header><L.Map size={18} /><h3>Approve this plan?</h3></header>
    <div className="plan" style={compact ? { maxHeight: '38vh' } : undefined}><Md text={ask.input.plan ?? 'The plan is in the messages above.'} cwd={cwd} /></div>{refuse}
    <footer><Button kind="main" icon={MODES.acceptEdits.icon} busy={busy} onClick={() => send({ decision: 'allow', mode: 'acceptEdits' })}>{say.approve}, accept edits</Button><Button busy={busy} icon={MODES.default.icon} onClick={() => send({ decision: 'allow', mode: 'default' })}>Approve, ask first</Button><Button busy={busy} icon={MODES.auto.icon} onClick={() => send({ decision: 'allow', mode: 'auto' })}>Approve, auto</Button>{ask.input.plan && <FollowUp of={`ask:${ask.id}`} by={by} plan disabled={busy} onDone={() => onDone?.()} />}{!noting && <Button kind="quiet" onClick={() => setNoting(true)}>Ask for changes</Button>}</footer></section>
  if (ask.kind === 'help') return <Help ask={ask} cwd={cwd} busy={busy} send={send} />
  const d = describe(ask.tool, ask.input, cwd)
  return <section className="ask" aria-label="Permission request"><header><d.icon size={18} /><div className="grow"><h3>{ask.title || `Allow ${ask.tool}?`}</h3>{(ask.description || ask.reason) && <p className="muted" style={{ fontSize: 13 }}>{ask.description || ask.reason}</p>}{ask.description && ask.reason && ask.backend === 'codex' && <p className="muted" style={{ fontSize: 13 }}>It says: {ask.reason}</p>}</div></header>
    <ToolInput name={ask.tool} input={ask.input} cwd={cwd} />{refuse}
    <footer><Button kind="main" icon={L.Check} busy={busy} onClick={() => send({ decision: 'allow' })}>Allow once</Button>{ask.canAlways && <Button busy={busy} onClick={() => send({ decision: 'always' })}>Allow for this session</Button>}{!noting && <Button kind="quiet" onClick={() => setNoting(true)}>Refuse</Button>}</footer></section>
}
/** Something only the captain can do. A command is typed into a terminal here, and runs when they press Enter. */
function Help({ ask, cwd, busy, send }: { ask: Ask; cwd: string; busy: boolean; send: (body: any) => Promise<void> }) {
  const { need, why, command } = ask.input, [note, setNote] = useState(''), [show, setShow] = useState(true), terms = useApi<{ id: string }[]>(command ? '/api/terms' : null, ['terms']).data
  const term = terms?.some(t => t.id === ask.term) ? ask.term : undefined
  return <section className="ask" aria-label="Request for help"><header><L.HandHelping size={18} /><div className="grow"><h3>{need}</h3></div></header><Md text={why} cwd={cwd} />
    {command && !term && <div className="md"><pre><CopyButton text={() => command} /><code>{command}</code></pre></div>}
    {term && <><div className="ask-term"><Term key={term} id={term} /></div><p className="muted" style={{ fontSize: 13 }}>Press Enter in the terminal to run it.</p><label className="row" style={{ gap: 8 }}><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />Send what the terminal shows along with “Done”</label></>}
    <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="A word with it (optional)" aria-label="Note" />
    <footer><Button kind="main" icon={L.Check} busy={busy} onClick={() => send({ decision: 'allow', message: note, terminal: !!term && show })}>Done</Button>{command && !term && <Button icon={L.SquareTerminal} disabled={busy || !terms} onClick={() => attempt(() => api('POST', `/api/threads/${ask.thread}/asks/${ask.id}/terminal`))}>Open in a terminal</Button>}<Button kind="quiet" disabled={busy} onClick={() => send({ decision: 'deny', message: note })}>I won’t do this</Button></footer></section>
}
