// What belongs to an agent itself, above any single task: what it remembers, and what it may do without asking.
// It keeps its memory by itself. It can give up rights by itself too; more of them only the captain grants.
import { tool } from './tool.ts'
import { z } from 'zod'
import { all, insert, one, run } from './db.ts'
import { changed, emit } from './bus.ts'
import { agentById, briefings, callerOf, guard, handOver, outranks, programOf, saveAgent, toolsFor } from './team.ts'
import { MODES, Problem, type Thread } from './threads.ts'

// Memory has a level for each layer. The agent's own notes come with all its tasks. Notes on a piece of work come with every
// session of that task, and with each turn of a recurring one. What a single session knows ends with it, unless it is handed over.
const ROOM = { me: 60, task: 30 }, LONG = 1000
type Note = { id: number; agent_id: string; scope: string; text: string; author: string; task_id: number | null; created_at: number }
const inScope = (agent: string, scope: string) => (scope ? all('select * from memories where scope=? order by id', scope) : all(`select * from memories where agent_id=? and scope='' order by id`, agent)) as Note[]
const scopeOf = (task: number) => { const t = one('select trigger_id from tasks where id=?', task); return t?.trigger_id ? `order:${t.trigger_id}` : `task:${task}` }
export const notesOn = (task: number) => inScope('', scopeOf(task))
/** Everything an agent noted, with the piece of work a note is about. */
export const allNotes = (agent: string) => (all('select * from memories where agent_id=? order by scope, id', agent) as Note[]).map(n => {
  const [kind, id] = n.scope.split(':'), about = kind === 'task' ? one('select title from tasks where id=?', Number(id))?.title : kind === 'order' ? one('select name from triggers where id=?', id)?.name : undefined
  return { ...n, about: about === undefined ? null : { title: String(about), href: kind === 'task' ? `/tasks/${id}` : `/triggers/${id}` } }
})
export function remember(agent: string, text: string, by = 'you', task: number | null = null, scope = '', replaces: number[] = []) {
  agentById(agent); text = text.trim()
  if (!text) throw new Problem('Write down what to remember.')
  if (text.length > LONG) throw new Problem(`Keep a note under ${LONG} characters.`)
  const here = inScope(agent, scope), room = scope ? ROOM.task : ROOM.me, odd = replaces.find(id => !here.some(n => n.id === id))
  if (odd !== undefined) throw new Problem(`Note ${odd} is not there to be replaced.`, 404)
  const kept = here.filter(n => !replaces.includes(n.id)), same = kept.find(n => n.text === text)
  if (!same && kept.length >= room) throw new Problem(`There is room for ${room} notes. Put several into one with replaces, or forget one that no longer matters.`)
  for (const id of replaces) run('delete from memories where id=?', id)
  const id = same?.id ?? insert('memories', { agent_id: agent, scope, text, author: by, task_id: task, created_at: Date.now() })
  changed('agents', 'tasks'); return one('select * from memories where id=?', id)!
}
/** `scope` is the work under way: notes on it can be another agent's, who had the task before. */
export function forget(agent: string, id: number, scope = '') {
  if (!run(`delete from memories where id=? and (agent_id=? or (scope<>'' and scope=?))`, id, agent, scope).changes) throw new Problem('That note does not exist.', 404)
  changed('agents', 'tasks')
}

// With the assignment, not in the system prompt: a new note must not cost a long conversation its cache.
const listed = (notes: Note[]) => notes.map(n => `- [${n.id}] ${n.text.replace(/\s*\n\s*/g, ' ')}`).join('\n')
briefings.push((t, a) => {
  const mine = inScope(a.id, ''), work = notesOn(t.id)
  return [mine.length && `## Your memory\nNotes from your earlier tasks. They may be out of date.\n${listed(mine)}`,
    work.length && `## Notes on this ${t.trigger_id ? 'recurring task' : 'task'}\nWritten in its earlier sessions.\n${listed(work)}`,
    !t.cap && ['task', 'checkin'].includes(t.kind) && `## Before you hand in\nIf you learned something that later tasks need and cannot find elsewhere, keep it with \`remember\`. If a note above turned out wrong, \`forget\` it. Most tasks need neither.`].filter(Boolean).join('\n\n')
})

/** Work asked for by somebody with fewer rights must not leave words behind that later work with more rights obeys. */
function own(t: Thread) {
  const task = callerOf(t).task ?? t.taskId ?? null, a = agentById(t.agentId!)
  if (task && one('select cap from tasks where id=?', task)?.cap) throw new Problem('This work was asked for by somebody with fewer rights than you have, so it cannot change your memory or your rights.')
  return { a, task }
}
toolsFor.push(t => [
  tool('remember', 'Adds a note to your memory. For what you need later and cannot find in the code or on the board: how the person wants things, what you learned the hard way. One fact per note. Never a secret.', {
    note: z.string(), about: z.enum(['me', 'task']).optional().describe('me: you see it at the start of all your tasks. task: only in the later sessions of this task, and the next times if it is a recurring one. Left out: me'),
    replaces: z.array(z.number().int()).max(20).optional().describe('Numbers of notes at the same level that this one takes the place of: to correct one, or to put several into one'),
  }, guard(a => {
    const me = own(t); if (a.about === 'task' && !me.task) throw new Problem('There is no task here to note it on.')
    return `Noted as ${remember(me.a.id, a.note, me.a.name, me.task, a.about === 'task' ? scopeOf(me.task!) : '', a.replaces).id}.`
  })),
  tool('forget', 'Removes a note from your memory or from the notes on this task, because it is wrong or no longer matters.', { note: z.number().int().describe('Its number, as in your assignment') },
    guard(a => { const me = own(t); forget(me.a.id, a.note, me.task ? scopeOf(me.task) : ''); return 'Forgotten.' })),
  tool('new_session', 'Goes on with your current task in a new, empty session. Use it when this conversation has grown long and most of it no longer matters, or when the next part of the task needs a clear head. The next session gets the assignment again, your memory, the notes on the task and what you write here, and nothing else. For a detour that comes back here use side_chat; for work that stands on its own use create_task.', {
    handover: z.string().describe('What is done, what is left, what was decided and why, and where things are: files, branches, commands. Markdown'),
  }, guard(a => { handOver(t, a.handover); return 'The task goes on in a new session once your turn ends. End your turn now.' })),
  tool('my_permissions', 'Shows what you may do without asking.', {}, guard(() => { const a = agentById(t.agentId!); return { mode: a.mode, allowed_without_asking: a.allow } })),
  tool('change_permissions', 'Changes what you may do without asking, from your next task on. What you give up needs no answer. What you ask for goes to the person, and this waits for their answer: ask only for what your tasks need again and again, as narrow as it can be.', {
    allow: z.array(z.string().max(200)).max(20).optional().describe('Tools or commands to add, such as WebSearch or Bash(npm test:*)'), drop: z.array(z.string()).optional().describe('Rules to give up, exactly as my_permissions shows them'),
    mode: z.enum(MODES as [string, ...string[]]).optional(), why: z.string().describe('What you need it for. The person reads this before they decide'),
  }, async (v, extra: any) => guard(async (v: { allow?: string[]; drop?: string[]; mode?: string; why: string }) => {
    const { a } = own(t), kept = (v.drop ?? []).length ? a.allow.filter((r: string) => !v.drop!.includes(r)) : a.allow, add = [...new Set((v.allow ?? []).map(r => r.trim()).filter(r => r && !kept.includes(r)))]
    // What cannot be seen cannot be agreed to.
    if (add.some(r => /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(r))) throw new Problem('A rule is one line, without invisible characters.')
    if (add.length && programOf(a) === 'codex') throw new Problem('You work with Codex, which cannot keep to rules. Ask for the single command when you need it, or for another mode.')
    const want = { mode: v.mode ?? a.mode, allow: [...kept, ...add], backend: a.backend }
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
