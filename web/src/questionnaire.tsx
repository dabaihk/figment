// Draws questions, wherever they come from: setting up a project, starting a workflow, a question Claude asks. The rules are in
// server/questionnaire.ts. `Questions` is the whole form; `QuestionField` is one question, for a place with a form of its own.
import { useId, useState, type ReactNode } from 'react'
import * as L from 'lucide-react'
import { answerTo, asked, isChoice, type Answer, type Answers, type Question } from '../../server/questionnaire.ts'

type FieldProps = { q: Question; value: Answer; onChange: (a: Answer) => void; /** Enter in a line of text. */ onEnter?: () => void; /** A choice was made with a click, not typed. */ onPick?: (value: string) => void; disabled?: boolean; icon?: ReactNode; autoFocus?: boolean }
export function QuestionField({ q, value, onChange, onEnter, onPick, disabled, icon, autoFocus }: FieldProps) {
  // What is typed is kept apart from what is chosen: on the way to “feature” it reads “fe”, which may be a choice.
  const id = useId(), [mine, setMine] = useState<{ picked: string[]; own: string }>(), all = Array.isArray(value) ? value : value ? [value] : []
  if (q.kind === 'text' || q.kind === 'area') {
    const p = { id, disabled, autoFocus, value: String(value), placeholder: q.other, 'aria-required': q.needed }
    return <div className="field wide"><label htmlFor={id}>{q.ask}</label>{q.kind === 'area' ? <textarea rows={4} {...p} onChange={e => onChange(e.target.value)} /> : <input {...p} onChange={e => onChange(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter() } }} />}{q.hint && <small>{q.hint}</small>}</div>
  }
  const many = q.kind === 'many', { picked, own } = mine ?? { picked: all.filter(a => isChoice(q, a)), own: all.find(a => !isChoice(q, a)) ?? '' }
  const set = (picked: string[], own: string) => { setMine({ picked, own }); const a = [...picked, ...(own.trim() ? [own.trim()] : [])]; onChange(many ? a : a[0] ?? '') }
  return <div className="opts" role="group" aria-labelledby={id}><header className="row" style={{ alignItems: 'flex-start' }}>{icon}<div><h3 id={id}>{q.ask}</h3>{q.hint && <small className="muted">{q.hint}</small>}</div></header>
    {q.options?.map(o => { const on = picked.includes(o.value), I = many ? on ? L.SquareCheck : L.Square : on ? L.CircleDot : L.Circle; return <button type="button" key={o.value} className={`opt ${on ? 'on' : ''}`} aria-pressed={on} disabled={disabled} onClick={() => { if (many) set(on ? picked.filter(x => x !== o.value) : [...picked, o.value], own); else { set([o.value], ''); onPick?.(o.value) } }}><I size={16} /><span>{o.label}{o.hint && <small>{o.hint}</small>}</span></button> })}
    {q.other !== undefined && <input placeholder={q.other} aria-label={`${q.ask} ${q.other}`} disabled={disabled} value={own} onChange={e => set(many || !e.target.value ? picked : [], e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter() } }} />}</div>
}
/** All questions that are asked, given the answers so far. Only what the person answered is in `value`. */
export function Questions({ questions, value, onChange, disabled, autoFocus }: { questions: Question[]; value: Answers; onChange: (a: Answers) => void; disabled?: boolean; autoFocus?: boolean }) {
  return <>{asked(questions, value).map((q, i) => <QuestionField key={q.key} q={q} value={answerTo(questions, q.key, value)} onChange={a => onChange({ ...value, [q.key]: a })} disabled={disabled} autoFocus={autoFocus && !i} />)}</>
}
