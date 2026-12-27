// Settles a card on the bridge. A card is what stands between the crew and the captain: `server/attention.ts` says which there are
// and which ways out each has, this carries them out. The pages draw what they are told, so a kind they do not know works too.
import { cards, CARDS, markRead, type Card, type Kind } from './attention.ts'
import { Problem, thread } from './threads.ts'
import { agentById, comment, review, settleTask, taskById, updateTask } from './team.ts'
import { answerStep, resumeFlow, startFlow } from './workflows.ts'
import { fire, saveTrigger } from './triggers.ts'
import { decided, loopById } from './loops.ts'
import { answerProposal } from './setup.ts'

type Do = (c: Card, note: string) => unknown
const read: Do = c => markRead([c.key])
const say = (c: Card, a: Parameters<ReturnType<typeof thread>['answer']>[1]) => thread(c.thread!).answer(c.ask.id, a)
const id = (c: Card) => Number(c.key.slice(c.key.indexOf(':') + 1))
/** Going on counts as the captain's own doing, so the chain starts anew. An order that stays stopped is switched off, or it would soon be back. */
function loop(c: Card, again: boolean, note: string) {
  const l = loopById(id(c)); if (!l) throw new Problem('This is not waiting for you any more.', 409)
  const h = l.held; if (h.task) return settleTask(l, again, 'you', note)
  if (h.flow && again) resumeFlow(h.flow)
  if (h.workflow && again) startFlow(h.workflow, h.input, h.by)
  decided(l, again, 'you', note)
  if (h.order) { if (again) fire(h.order, { ...h.event, payload: { ...h.event?.payload, depth: undefined } }, true); else saveTrigger(h.order, { enabled: false }, l.project) }
}
const WAYS: { [K in Kind]: Record<keyof (typeof CARDS)[K]['acts'], Do> } = {
  permission: { allow: c => say(c, { decision: 'allow' }), always: c => say(c, { decision: 'always' }), deny: (c, message) => say(c, { decision: 'deny', message }) },
  question: {
    answer: (c, note) => say(c, { decision: 'allow', answers: Object.fromEntries((c.ask.input.questions ?? []).map((q: any) => [q.question, note])) }),
    skip: c => say(c, { decision: 'deny', message: 'The user skipped the question. Use your own judgement and say what you assumed.' }),
  },
  plan: { approve: c => say(c, { decision: 'allow' }), change: (c, message) => say(c, { decision: 'deny', message }) },
  help: { done: (c, message) => say(c, { decision: 'allow', message }), wont: (c, message) => say(c, { decision: 'deny', message }) },
  review: { accept: (c, note) => review(id(c), 'accept', note), reject: (c, note) => review(id(c), 'reject', note) },
  blocked: {
    again: (c, note) => {
      const t = taskById(id(c)); if (!t.agent_id || agentById(t.agent_id).archived) throw new Problem('Nobody is on this task any more. Open it and choose an agent, or give up on it.')
      comment(t.id, 'you', note); updateTask(t.id, { status: 'ready' })
    },
    cancel: (c, note) => { comment(id(c), 'you', note); updateTask(id(c), { status: 'canceled' }) },
  },
  approval: { approve: (c, note) => answerStep(id(c), true, note), reject: (c, note) => answerStep(id(c), false, note) },
  setup: { accept: (c, note) => answerProposal(id(c), true, note), decline: (c, note) => answerProposal(id(c), false, note) },
  loop: { stop: (c, note) => loop(c, false, note), again: (c, note) => loop(c, true, note) },
  needs: { answer: (c, note) => thread(c.thread!).send(note, [], undefined, { human: true }), settled: read },
  done: { read }, report: { read }, flow: { read }, message: { read },
}
export async function settle(project: string, key: string, act: string, note = '') {
  const c = cards(project).find(c => c.key === key); note = note.trim()
  if (!c) throw new Problem('This is not waiting for you any more.', 409)
  const a = c.acts.find(a => a.id === act); if (!a) throw new Problem(`This can be settled with: ${c.acts.map(a => a.id).join(', ')}.`)
  if (a.note === 'must' && !note) throw new Problem('Write a few words with it first.')
  await (WAYS[c.kind] as Record<string, Do>)[act](c, note)
  return { settled: key, act }
}
