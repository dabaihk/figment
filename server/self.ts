// What belongs to an agent itself, above any single task: what it remembers, and what it may do without asking.
// It keeps its memory by itself. It can give up rights by itself too; more of them only the captain grants.
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { all, insert, one, run } from './db.ts'
import { changed, emit } from './bus.ts'
import { agentById, briefings, callerOf, guard, outranks, saveAgent, toolsFor } from './team.ts'
import { MODES, Problem, type Thread } from './threads.ts'

const NOTES = 60, LONG = 1000
export const memory = (agent: string) => all('select * from memories where agent_id=? order by id', agent)
export function remember(agent: string, text: string, by = 'you', task: number | null = null) {
  agentById(agent); text = text.trim()
  if (!text) throw new Problem('Write down what to remember.')
  if (text.length > LONG) throw new Problem(`Keep a note under ${LONG} characters.`)
  const same = one('select * from memories where agent_id=? and text=?', agent, text); if (same) return same
  if (memory(agent).length >= NOTES) throw new Problem(`The memory holds ${NOTES} notes. Remove one that no longer matters first.`)
  const id = insert('memories', { agent_id: agent, text, author: by, task_id: task, created_at: Date.now() })
  changed('agents'); return one('select * from memories where id=?', id)!
}
export function forget(agent: string, id: number) {
  if (!run('delete from memories where id=? and agent_id=?', id, agent).changes) throw new Problem('That note does not exist.', 404)
  changed('agents')
}

// With the assignment, not in the system prompt: a new note must not cost a long conversation its cache.
briefings.push((_t, a) => { const notes = memory(a.id); return notes.length ? `## Your memory\nNotes from your earlier tasks. They may be out of date.\n${notes.map(n => `- [${n.id}] ${n.text.replace(/\s*\n\s*/g, ' ')}`).join('\n')}` : '' })

/** Work asked for by somebody with fewer rights must not leave words behind that later work with more rights obeys. */
function own(t: Thread) {
  const task = callerOf(t).task ?? t.taskId ?? null, a = agentById(t.agentId!)
  if (task && one('select cap from tasks where id=?', task)?.cap) throw new Problem('This work was asked for by somebody with fewer rights than you have, so it cannot change your memory or your rights.')
  return { a, task }
}
toolsFor.push(t => [
  tool('remember', 'Adds a note to your own memory, which you see at the start of every task. For what your later tasks need and cannot find in the code or on the board: how the person wants things, what you learned the hard way. One fact per note. Never a secret.', { note: z.string() },
    guard(a => { const me = own(t); return `Noted as ${remember(me.a.id, a.note, me.a.name, me.task).id}.` })),
  tool('forget', 'Removes a note from your own memory, because it is wrong or no longer matters.', { note: z.number().int().describe('Its number, as in your memory') },
    guard(a => { forget(own(t).a.id, a.note); return 'Forgotten.' })),
  tool('my_permissions', 'Shows what you may do without asking.', {}, guard(() => { const a = agentById(t.agentId!); return { mode: a.mode, allowed_without_asking: a.allow } })),
  tool('change_permissions', 'Changes what you may do without asking, from your next task on. What you give up needs no answer. What you ask for goes to the person, and this waits for their answer: ask only for what your tasks need again and again, as narrow as it can be.', {
    allow: z.array(z.string().max(200)).max(20).optional().describe('Tools or commands to add, such as WebSearch or Bash(npm test:*)'), drop: z.array(z.string()).optional().describe('Rules to give up, exactly as my_permissions shows them'),
    mode: z.enum(MODES as [string, ...string[]]).optional(), why: z.string().describe('What you need it for. The person reads this before they decide'),
  }, async (v, extra: any) => guard(async (v: { allow?: string[]; drop?: string[]; mode?: string; why: string }) => {
    const { a } = own(t), kept = (v.drop ?? []).length ? a.allow.filter((r: string) => !v.drop!.includes(r)) : a.allow, add = [...new Set((v.allow ?? []).map(r => r.trim()).filter(r => r && !kept.includes(r)))]
    // What cannot be seen cannot be agreed to.
    if (add.some(r => /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(r))) throw new Problem('A rule is one line, without invisible characters.')
    const want = { mode: v.mode ?? a.mode, allow: [...kept, ...add] }
    if (want.mode === a.mode && !add.length && kept.length === a.allow.length) return 'Nothing would change.'
    // Another mode of the same rank is not less, only different.
    if (outranks(want, a) || (want.mode !== a.mode && !outranks(a, { ...want, allow: a.allow }))) {
      if (!v.why.trim()) throw new Problem('Say what you need it for.')
      const r = await t.consent('change_permissions', { ...(want.mode !== a.mode ? { mode: want.mode } : {}), ...(add.length ? { allow: add } : {}), ...(kept.length < a.allow.length ? { drop: a.allow.filter((x: string) => !kept.includes(x)) } : {}) }, `Let ${a.name} do this without asking, in every task?`, v.why.trim().slice(0, 2000), extra?.signal)
      if (!r.yes) return `The person said no. ${r.words} Do not ask for the same again.`
      // The person may have changed the rights meanwhile. Only what they agreed to is added to those.
      const now = agentById(a.id); Object.assign(want, { mode: v.mode ?? now.mode, allow: [...new Set([...now.allow.filter((x: string) => !v.drop?.includes(x)), ...add])] })
    }
    saveAgent(a.id, want); emit('agent.rights', `${a.name} may now do other things without asking`, { agent: a.id, project: a.project, ...want }, a.id)
    return 'Changed. It holds from your next task on.'
  })(v)),
])
