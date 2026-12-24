import { useState } from 'react'
import * as L from 'lucide-react'
import { api, attempt, type Ask } from './store.ts'
import { Button, MODES } from './ui.tsx'
import { Md } from './content.tsx'
import { say } from './voice.ts'
import { describe, ToolInput } from './tools.tsx'

/** Answers a question, a plan or a permission request, wherever it is shown. */
export function AskCard({ ask, cwd, compact, onDone }: { ask: Ask; cwd: string; compact?: boolean; onDone?: () => void }) {
  const [busy, setBusy] = useState(false), [note, setNote] = useState(''), [noting, setNoting] = useState(false), [picked, pick] = useState<Record<string, string[]>>({}), [other, setOther] = useState<Record<string, string>>({})
  const send = async (body: any) => { setBusy(true); await attempt(() => api('POST', `/api/threads/${ask.thread}/asks/${ask.id}`, body)); setBusy(false); onDone?.() }
  const refuse = noting && <div className="row"><input autoFocus value={note} onChange={e => setNote(e.target.value)} placeholder={ask.kind === 'plan' ? 'What should change?' : 'Tell Claude what to do instead (optional)'} onKeyDown={e => { if (e.key === 'Enter') void send({ decision: 'deny', message: note }) }} /><Button kind="main" busy={busy} onClick={() => send({ decision: 'deny', message: note })}>Send</Button></div>
  if (ask.kind === 'question') {
    const qs: any[] = ask.input.questions ?? []
    const answer = (q: any) => [...(picked[q.question] ?? []), ...(other[q.question]?.trim() ? [other[q.question].trim()] : [])].join(', ')
    const ready = qs.every(q => answer(q)), single = qs.length === 1 && !qs[0].multiSelect
    return <section className="ask" aria-label="Question">{qs.map(q => <div key={q.question} className="opts"><header className="row" style={{ alignItems: 'flex-start' }}><L.MessageCircleQuestion size={18} style={{ color: 'var(--warn)', flex: 'none', marginTop: 2 }} /><h3>{q.question}</h3></header>
      {q.options.map((o: any) => { const on = picked[q.question]?.includes(o.label); return <button type="button" key={o.label} className={`opt ${on ? 'on' : ''}`} aria-pressed={on} disabled={busy} onClick={() => { if (single && !other[q.question]) return void send({ decision: 'allow', answers: { [q.question]: o.label } }); pick(p => ({ ...p, [q.question]: q.multiSelect ? (on ? p[q.question].filter(x => x !== o.label) : [...(p[q.question] ?? []), o.label]) : [o.label] })) }}>{q.multiSelect ? on ? <L.SquareCheck size={16} /> : <L.Square size={16} /> : on ? <L.CircleDot size={16} /> : <L.Circle size={16} />}<span>{o.label}<small>{o.description}</small></span></button> })}
      <input placeholder="Or type your own answer" value={other[q.question] ?? ''} onChange={e => { const v = e.target.value; setOther(s => ({ ...s, [q.question]: v })); if (!q.multiSelect && v) pick(p => ({ ...p, [q.question]: [] })) }} onKeyDown={e => { if (e.key === 'Enter' && ready) void send({ decision: 'allow', answers: Object.fromEntries(qs.map(x => [x.question, answer(x)])) }) }} /></div>)}
      <footer>{(!single || Object.values(other).some(Boolean)) && <Button kind="main" busy={busy} disabled={!ready} onClick={() => send({ decision: 'allow', answers: Object.fromEntries(qs.map(q => [q.question, answer(q)])) })}>Send answer</Button>}<Button kind="quiet" disabled={busy} onClick={() => send({ decision: 'deny', message: 'The user skipped the question. Use your own judgement and say what you assumed.' })}>Skip, let Claude decide</Button></footer></section>
  }
  if (ask.kind === 'plan') return <section className="ask" aria-label="Plan to approve"><header><L.Map size={18} /><h3>Approve this plan?</h3></header>
    <div className="plan" style={compact ? { maxHeight: '38vh' } : undefined}><Md text={ask.input.plan ?? 'The plan is in the messages above.'} cwd={cwd} /></div>{refuse}
    <footer><Button kind="main" icon={MODES.acceptEdits.icon} busy={busy} onClick={() => send({ decision: 'allow', mode: 'acceptEdits' })}>{say.approve}, accept edits</Button><Button busy={busy} icon={MODES.default.icon} onClick={() => send({ decision: 'allow', mode: 'default' })}>Approve, ask first</Button><Button busy={busy} icon={MODES.auto.icon} onClick={() => send({ decision: 'allow', mode: 'auto' })}>Approve, auto</Button>{!noting && <Button kind="quiet" onClick={() => setNoting(true)}>Ask for changes</Button>}</footer></section>
  const d = describe(ask.tool, ask.input, cwd)
  return <section className="ask" aria-label="Permission request"><header><d.icon size={18} /><div className="grow"><h3>{ask.title || `Allow ${ask.tool}?`}</h3>{(ask.description || ask.reason) && <p className="muted" style={{ fontSize: 13 }}>{ask.description || ask.reason}</p>}</div></header>
    <ToolInput name={ask.tool} input={ask.input} cwd={cwd} />{refuse}
    <footer><Button kind="main" icon={L.Check} busy={busy} onClick={() => send({ decision: 'allow' })}>Allow once</Button>{ask.canAlways && <Button busy={busy} onClick={() => send({ decision: 'always' })}>Allow for this session</Button>}{!noting && <Button kind="quiet" onClick={() => setNoting(true)}>Refuse</Button>}</footer></section>
}
