// Conversations that are not a line. A side chat splits off with everything said so far, deals with one thing, and is
// thrown away or brought back as a short note. Its steps never enter the main conversation. A fork goes its own way.
import { forkSession, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { insert, one, run, update } from './db.ts'
import { changed } from './bus.ts'
import { externalOf, Problem, thread, type From, type Thread, type TurnResult } from './threads.ts'
import { toolsForAll } from './team.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}/
const ASIDE = `<system-reminder>This is a side chat. It split off from the main conversation, which goes on without it. Deal with the one request below, using what you know from the conversation, and stop there. Do not go on with the main work. The steps you take stay here: at most your final answer is brought back, so let it stand on its own.</system-reminder>`
const row = (id: string) => one('select * from threads where id=?', id)

/** Claude Code writes the conversation down a moment after it is said. In the first moment of a session there is nothing to copy yet, so wait for it. */
async function copy(parent: Thread, upToMessageId: string | undefined, title: string) {
  for (const end = Date.now() + 5000; ; await new Promise(r => setTimeout(r, 100))) {
    try { return await forkSession(parent.id, { dir: parent.cwd, upToMessageId, title }) }
    catch (e: any) { if (parent.state === 'ready' || parent.state === 'rest' || Date.now() > end || !/no messages to fork|not found/.test(e.message)) throw e }
  }
}
async function split(parent: Thread, kind: 'fork' | 'side', title: string, upTo?: string): Promise<string> {
  parent.load()
  const cut = upTo && UUID.exec(upTo)?.[0]
  if (upTo && !cut) throw new Problem('A branch can start only at a message.')
  const { sessionId } = await copy(parent, cut, title), at = Date.now()
  insert('threads', {
    id: sessionId, title, cwd: parent.cwd, model: parent.model, effort: parent.effort, mode: parent.mode, agent_id: parent.agentId, task_id: parent.taskId, project: parent.home, mine: 1, created_at: at, active_at: at,
    parent_id: parent.id, branch: kind, parent_at: upTo ?? parent.items.list.filter(i => !i.live && !i.parent).at(-1)?.id ?? null,
  })
  // The same setup as the main conversation, so what is already cached of it is used again.
  Object.assign(thread(sessionId), { append: parent.append, allow: [...parent.allow], budget: parent.budget, chain: parent.chain, home: parent.home })
  parent.emit('state'); changed('threads')
  return sessionId
}
export const fork = (id: string, upTo?: string) => { const t = thread(id); return split(t, 'fork', `${t.title()} (fork)`, upTo) }
export async function side(id: string, text: string, images: string[] = [], upTo?: string, from: From = { human: true }): Promise<string> {
  const parent = thread(id)
  if (!text.trim() && !images.length) throw new Problem('Write a message first.')
  const child = await split(parent, 'side', text.trim().split('\n')[0].slice(0, 90) || 'Side chat', upTo)
  try { await thread(child).send(text, images, 'queue', { ...from, lead: ASIDE }) } catch (e) { run('update threads set archived=1 where id=?', child); parent.emit('state'); throw e }
  return child
}

/** Waits for a turn to end for good, with nothing left running behind it. */
const settled = (t: Thread, ms: number) => new Promise<TurnResult>((ok, no) => {
  const end = () => { t.off('turn', on); clearTimeout(timer) }, on = (r: TurnResult) => { if (r.ok && r.background > 0) return; end(); if (r.ok) ok(r); else no(new Problem(r.interrupted ? 'It was stopped.' : r.error || 'It failed.')) }
  const timer = setTimeout(() => { end(); void t.stop(); no(new Problem(`It was stopped after ${Math.round(ms / 60_000)} minutes.`)) }, ms)
  t.on('turn', on)
})
const parentOf = (id: string) => { const r = row(id); if (!r?.parent_id) throw new Problem('This is not a branch of another session.'); return { r, parent: thread(r.parent_id) } }
function close(id: string, patch: Record<string, any>) { update('threads', 'id', id, { unread: 0, needs: '', ...patch }); const p = row(id)?.parent_id; if (p) try { thread(p).emit('state') } catch { /* its transcript is gone */ } changed('threads') }

/** Puts what came of a branch into the conversation it came from. Claude reads it there together with the next message. */
export async function bringBack(id: string, how: 'answer' | 'summary') {
  const { r, parent } = parentOf(id), t = thread(id)
  if (externalOf(parent.id)) throw new Problem('The main conversation is open in another program. Continue it here first.', 409)
  if (['running', 'waiting', 'starting'].includes(t.state)) throw new Problem('It is still working. Wait for its answer first.', 409)
  t.load()
  let text = ''
  if (how === 'summary') {
    const done = settled(t, 5 * 60_000); done.catch(() => {})
    await t.send('Write the note that goes back into the main conversation: what was decided, found or changed here since it split off, and what follows for the main work. At most 150 words, without steps or detours. Only the note.', [], 'queue', { human: true })
    text = (await done).text
  } else text = t.items.list.filter(i => i.kind === 'text' && !i.parent && !i.live && i.ts >= r.created_at).at(-1)?.text ?? ''
  if (!text.trim()) throw new Problem('There is no answer to bring back yet.')
  await parent.note(id, r.title ?? 'Side chat', text)
  if (r.branch === 'side') void t.close()
  close(id, { merged_at: Date.now(), ...(r.branch === 'side' ? { archived: 1 } : {}) })
}
export async function discard(id: string) {
  parentOf(id); const t = thread(id)
  if (t.state !== 'ready' && t.q) await t.stop()
  void t.close(); close(id, { archived: 1 })
}

// ---------------------------------------------------------------- the same for Claude itself
const PER_TURN = 20, LIMIT = 30 * 60_000
toolsForAll.push(t => [tool('side_chat', `Hands a detour to a copy of yourself that knows this whole conversation, and returns only its result. The steps stay out of this conversation, which keeps it short and on its subject. Prefer it whenever the way there will not matter later: an ad hoc question from the person that is beside the main work, a deployment or release, reading logs, trying things until one works, looking something up in many files. Do the main work itself here. Nothing it does is undone: files and services change for real.`, {
  request: z.string().describe('What to do or find out, and what the result should contain. It knows the conversation, so refer to it freely.'),
  keep: z.enum(['result', 'nothing']).describe('result: its answer comes back. nothing: the detour is disposable, and only whether it worked comes back.'),
}, async a => {
  const say = (text: string, isError = false) => ({ content: [{ type: 'text' as const, text }], isError })
  if (row(t.id)?.branch === 'side') return say('You are in a side chat already. Do this here.', true)
  if (++t.sides > PER_TURN) return say(`${PER_TURN} side chats were already started in this turn. Go on here.`, true)
  let id = ''
  const halt = () => { if (id) void thread(id).stop() }
  try {
    id = await side(t.id, a.request, [], undefined, { chain: t.chain }); const s = thread(id), before = s.spent
    t.once('turn', halt) // the main turn was stopped: so is this
    const r = await settled(s, LIMIT)
    if (t.agentId) run(`update runs set cost=cost+? where thread_id=? and status='running'`, s.spent - before, t.id)
    return say(a.keep === 'nothing' ? `Done. ${r.text.slice(0, 300)}` : r.text.slice(0, 20_000) || 'It ended without an answer.')
  } catch (e: any) { return say(`The side chat did not finish: ${e.message}`, true) } finally {
    t.off('turn', halt)
    if (id) { void thread(id).close(); close(id, { archived: 1, merged_at: Date.now() }) }
  }
})])

