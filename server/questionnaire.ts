// A questionnaire is data: questions with choices, what to begin with, and which question follows from which answer.
// The rules are here, for the server and the pages alike, so this file imports nothing. web/src/questionnaire.tsx draws it.
export type Answer = string | string[]
export type Answers = Record<string, Answer>
export type Choice = { value: string; label: string; hint?: string }
export type Question = {
  key: string; ask: string; hint?: string
  /** One choice, several, a line of text, or a longer text. */
  kind: 'one' | 'many' | 'text' | 'area'
  options?: Choice[]; needed?: boolean
  /** Allows an answer that is not among the choices. This stands in the empty field for it. */
  other?: string
  /** What is filled in to begin with, always or by the answer to an earlier question. */
  initial?: Answer | { from: string; by: Record<string, Answer> }
  /** Asked only if an earlier question has one of these answers. */
  when?: { key: string; is: string[] }
}
export type Questionnaire = { key: string; title: string; about?: string; questions: Question[] }

export const list = (a: Answer | undefined): string[] => (Array.isArray(a) ? a : a ? [a] : []).map(s => s.trim()).filter(Boolean)
const blank = (q: Question): Answer => q.kind === 'many' ? [] : ''
/** The answer that counts now: the one that was given, else what the question begins with. */
export function answerTo(qs: Question[], key: string, given: Answers): Answer {
  const q = qs.find(x => x.key === key); if (!q) return ''
  if (given[key] !== undefined) return given[key]
  const i = q.initial
  if (i === undefined || typeof i === 'string' || Array.isArray(i)) return i ?? blank(q)
  return i.by[list(answerTo(qs.slice(0, qs.indexOf(q)), i.from, given))[0] ?? ''] ?? blank(q)
}
/** The questions that are asked, given the answers so far. A question looks back only, so this cannot go round. */
export function asked(qs: Question[], given: Answers): Question[] {
  const out: Question[] = []
  for (const q of qs) if (!q.when || (out.some(x => x.key === q.when!.key) && list(answerTo(qs, q.when.key, given)).some(a => q.when!.is.includes(a)))) out.push(q)
  return out
}
export const missing = (qs: Question[], given: Answers) => asked(qs, given).filter(q => q.needed && !list(answerTo(qs, q.key, given)).length)
export const isChoice = (q: Question, a: string) => !!q.options?.some(o => o.value === a)
/** Checks answers from outside, and fills in what was left as it was. */
export function settle(qs: Question[], raw: unknown): { answers: Answers; problem?: string } {
  const given: Answers = {}, answers: Answers = {}, from = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  for (const q of qs) {
    const v = Object.hasOwn(from, q.key) ? from[q.key] : undefined
    if (v !== undefined) given[q.key] = q.kind === 'many' ? [...new Set((Array.isArray(v) ? v : [v]).slice(0, 40).map(x => String(x).trim().slice(0, 200)).filter(Boolean))] : String(Array.isArray(v) ? v[0] ?? '' : v ?? '').trim().slice(0, 4000)
  }
  for (const q of asked(qs, given)) {
    const a = answerTo(qs, q.key, given), odd = q.options && q.other === undefined ? list(a).find(x => !isChoice(q, x)) : undefined
    if (odd !== undefined) return { answers, problem: `“${odd}” is not an answer to “${q.ask}”` }
    answers[q.key] = a
  }
  const open = missing(qs, given)[0]
  return { answers, ...(open ? { problem: `“${open.ask}” needs an answer.` } : {}) }
}
/** The answers in words, for a prompt or a summary. */
export const inWords = (qs: Question[], answers: Answers) => asked(qs, answers).map(q => [q.ask, list(answerTo(qs, q.key, answers)).map(a => q.options?.find(o => o.value === a)?.label ?? a).join(', ')]).filter(([, a]) => a) as [string, string][]
