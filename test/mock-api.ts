// A stand-in for the Messages API. It answers from the words in the conversation, so the real Claude Code binary,
// the SDK and all of figment can be exercised without an account. Nothing here is part of the service.
import { createServer } from 'node:http'
type Block = { type: 'text'; text: string } | { type: 'thinking'; text: string } | { type: 'tool_use'; name: string; input: any }
let n = 0
const textOf = (c: any): string => typeof c === 'string' ? c : (c ?? []).map((b: any) => b.type === 'text' ? b.text : b.type === 'tool_result' ? textOf(b.content) : '').join('\n')
const folder = (body: any) => /Primary working directory: (\S+)/.exec(JSON.stringify(body).replaceAll('\\n', '\n'))?.[1]
function reply(body: any): Block[] {
  const tools = new Set((body.tools ?? []).map((t: any) => t.name)), msgs = body.messages ?? []
  const dictated = /<dictated>\n([\s\S]*)\n<\/dictated>/.exec(msgs.map((m: any) => textOf(m.content)).join('\n'))?.[1]
  if (dictated) return [{ type: 'text', text: /answer me/.test(dictated) ? 'Sure, happy to' : dictated.replaceAll('cloud code', 'Claude Code') }]
  if (!tools.size) return [{ type: 'text', text: '{"title":"Mock title"}' }]
  // The prompt being answered: the last user message that is not only tool results.
  let at = msgs.length - 1
  const isPrompt = (m: any) => m.role === 'user' && (typeof m.content === 'string' || m.content.some((b: any) => b.type === 'text' && !/^(<system-reminder>|Tool loaded\.)/.test(b.text.trim())))
  while (at > 0 && !isPrompt(msgs[at])) at--
  const prompt = textOf(msgs[at]?.content).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ''), system = textOf(body.system)
  const used = msgs.slice(at + 1).flatMap((m: any) => m.role === 'assistant' && Array.isArray(m.content) ? m.content.filter((b: any) => b.type === 'tool_use').map((b: any) => b.name) : [])
  const step = used.length, last = textOf(msgs.at(-1)?.content)
  const say = (text: string): Block[] => [{ type: 'text', text }], use = (name: string, input: any, text?: string): Block[] => [...(text ? [{ type: 'text', text } as Block] : []), { type: 'tool_use', name, input }]
  const crew = (name: string, input: any, text?: string) => use(`mcp__crew__${name}`, input, text)
  if (/^# T-\d+/m.test(prompt)) {
    if (/Then call review_task for T-(\d+)/.test(prompt)) {
      const id = /Then call review_task for (T-\d+)/.exec(prompt)![1], bad = /DRAFT ONLY/.test(prompt)
      return step === 0 ? crew('review_task', { task: id, verdict: bad ? 'reject' : 'accept', score: bad ? 40 : 88, reason: bad ? 'It is only a draft. Finish it.' : 'All criteria are met.' }) : step === 1 ? crew('finish_task', { outcome: 'done', summary: 'Reviewed.' }) : say('Review done.')
    }
    const wants = /^proposes (\{.*\})$/m.exec(prompt)?.[1]; if (wants) return step === 0 ? crew('propose_setup', { title: 'A change from a task', why: 'It would help.', setup: JSON.parse(wants) }) : step === 1 ? crew('finish_task', { outcome: 'done', summary: last.slice(0, 400) }) : say('Proposed.')
    if (/## Choose how it goes on/.test(prompt)) return step === 0 ? crew('finish_task', { outcome: 'done', summary: 'I looked at it.' }) : step === 1 ? crew('finish_task', { outcome: 'done', choice: /second version/.test(prompt) ? 'Good' : 'Needs work', summary: /second version/.test(prompt) ? 'It is good.' : 'Add the footer.' }) : say('Decided.')
    if (/builds a page/.test(prompt)) return step === 0 ? crew('finish_task', { outcome: 'done', summary: /Add the footer/.test(prompt) ? 'second version' : 'first version' }) : say('Built.')
    if (/^You have messages/m.test(prompt)) return step === 0 && /ping/.test(prompt) ? crew('post_message', { to: /direct message\] The person/.test(prompt) ? 'captain' : /\] (\w+): [^\n]*ping/.exec(prompt)?.[1] ?? '#general', body: 'pong' }) : step < 2 ? crew('finish_task', { outcome: 'done', summary: 'Answered.' }) : say('Done.')
    const tells = /tells (\S+) “(.+?)”/.exec(prompt); if (tells) return step === 0 ? crew('post_message', { to: tells[1], body: tells[2] }) : step === 1 ? crew('finish_task', { outcome: 'done', summary: last.slice(0, 200) }) : say('Told.')
    if (/make a detour/.test(prompt)) return step === 0 ? crew('side_chat', { request: 'Look up the port', keep: 'result' }) : step === 1 ? crew('finish_task', { outcome: 'done', summary: `The detour said: ${last.slice(0, 200)}` }) : say('Handed in.')
    if (/Call read_chronicle/.test(prompt)) {
      const to = /From [\d: -]+ to ([\d-]+) ([\d:]+)\./.exec(JSON.stringify(msgs)), saw = /was asked: ([^|\\]*)/.exec(JSON.stringify(msgs))?.[1]?.trim()
      const waits = /## Waiting for the captain now(.*?)## Chronicle/.exec(JSON.stringify(msgs))?.[1].match(/- [^(:]+/g)?.slice(0, 2).map(x => x.slice(2).trim()).join(' and ')
      const log = (at: string) => crew('write_journal', { entries: [{ at, text: `The captain asked a session: ${saw ?? 'nothing'}` }], recaps: [{ day: to?.[1], body: `**The header is in review.** The site check found no errors.\n\nWaiting for you: ${waits || 'nothing'}.` }] })
      return step === 0 ? crew('read_chronicle', {}) : step === 1 ? log('2020-01-01 10:00') : step === 2 ? log(`${to?.[1]} ${to?.[2]}`) : step === 3 ? crew('finish_task', { outcome: 'done', summary: 'The log is up to date.' }) : say('Written.')
    }
    const tick = (file: string) => `while :; do echo tick; echo x >> ${file}; sleep 0.2; done`
    if (/leaves jobs behind/.test(prompt)) return /Go on where you stopped/.test(prompt) ? step === 0 ? crew('finish_task', { outcome: 'done', summary: `Went on${JSON.stringify(msgs).includes('detached.log') ? ', knowing what it did' : ''}.` }) : say('Done.')
      : step === 0 ? use('Bash', { command: `nohup sh -c '${tick('detached.log')}' > /dev/null 2>&1 & echo started`, description: 'Start the detached job' }) : step === 1 ? use('Bash', { command: tick('background.log'), description: 'Ticks every moment', run_in_background: true }) : say(Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' '))
    if (/waits for its job/.test(prompt)) return step === 0 ? use('Bash', { command: tick('waiting.log'), description: 'Ticks every moment', run_in_background: true }) : say('It runs.')
    if (/hands in and talks on/.test(prompt)) return step === 0 ? crew('finish_task', { outcome: 'done', summary: 'Handed in before the restart.' }) : say(Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' '))
    if (/runs in rounds/.test(prompt)) return step === 0 ? crew('finish_task', { outcome: /round 3 of/.test(prompt) ? 'done' : 'again', summary: 'One more round of the loop.' }) : say('Round over.')
    if (/needs a draft first/.test(prompt)) return step === 0 ? crew('finish_task', { outcome: 'done', summary: /Reviewer:/.test(prompt) || /Finish it/.test(prompt) ? 'Finished version.' : 'DRAFT ONLY' }) : say('Handed in.')
    if (/in its worktree/.test(prompt)) return step === 0 ? use('Write', { file_path: `${folder(body)}/made.txt`, content: 'made\n' }) : step === 1 ? crew('finish_task', { outcome: /successfully/.test(last) ? 'done' : 'failed', summary: last.slice(0, 200) }) : say('Done.')
    if (/hands work on/.test(prompt)) return step === 0 ? crew('team_overview', {}) : step === 1 ? crew('create_task', { title: 'Follow-up from an agent', brief: 'Look into it.', acceptance: 'It is looked into.' }) : step === 2 ? crew('finish_task', { outcome: 'done', summary: 'Passed on.' }) : say('Done.')
    const hands = /hands in slowly as (\w+)/.exec(prompt)?.[1]; if (hands) return step === 0 ? use('Bash', { command: 'sleep 3', description: 'Wait' }) : step === 1 ? crew('finish_task', { outcome: hands, summary: 'The site is up as **proposal 1**.\n\n**Checked**\n- The `service` is active.\n- No errors.' }) : say('Handed in.')
    if (/splits its context/.test(prompt)) return /Handed over from your last session/.test(prompt) ? step === 0 ? crew('finish_task', { outcome: 'done', summary: 'Both halves are done.' }) : say('Done.')
      : step === 0 ? crew('remember', { note: 'The second half needs care.', about: 'task' }) : step === 1 ? crew('side_chat', { request: 'Look up the port', keep: 'result' }) : step === 2 ? crew('new_session', { handover: 'The first half is done. The second half is left, in the file second.md.' }) : step === 3 ? crew('finish_task', { outcome: 'done', summary: 'Too early.' }) : say('Handed over.')
    const own = /uses (\w+) with (\{.*\})/.exec(prompt); if (own) return step === 0 ? crew(own[1], JSON.parse(own[2])) : step === 1 ? crew('finish_task', { outcome: 'done', summary: last }) : say('Done.')
    if (/breaks/.test(prompt)) return step === 0 ? crew('finish_task', { outcome: 'failed', summary: 'The feed is down.' }) : say('Failed.')
    if (/takes a while/.test(prompt)) return step === 0 ? crew('finish_task', { outcome: 'done', summary: 'It took a while.' }, Array.from({ length: 90 }, (_, i) => `word${i}`).join(' ')) : say('Done.')
    const hand = /needs a hand(?: with “(.+?)”)?/.exec(prompt); if (hand) return step === 0 ? crew('ask_for_help', { need: 'Restart the web server', why: 'The new settings load only then. It takes **a second**.', ...(hand[1] ? { command: hand[1].replaceAll('⏎', '\n') } : {}) }) : step === 1 ? crew('finish_task', { outcome: /says it is done/.test(last) ? 'done' : 'blocked', summary: last.slice(0, 1500) }) : say('Handed in.')
    if (/ask the captain/.test(prompt)) return step === 0 ? use('AskUserQuestion', { questions: [{ question: 'Which colour should the button be?', header: 'Colour', multiSelect: false, options: [{ label: 'Blue', description: 'Matches the links' }, { label: 'Green', description: 'Reads as go' }] }] }) : say('Thank you.')
    if (step === 0) return crew('file_report', { title: `Morning check of the site`, body: '## All pages answer\n\nEvery page returned in under a second.\n\n| Page | Status | Time |\n|---|---|---|\n| Home | 200 | 0.31 s |\n| Library | 200 | 0.84 s |\n\n- [x] Pages\n- [x] Interface\n', kind: 'report', metrics: [{ name: 'Slowest page', value: 0.84, unit: 's' }, { name: 'Errors', value: 0 }] }, 'The checks are done, so I am filing the result.')
    if (step === 1) return crew('record_metric', { name: 'Slowest page', value: 0.6 + (n % 5) / 10, unit: 's' })
    if (step === 2) return crew('finish_task', { outcome: 'done', summary: 'Checked every page and filed a report. No errors.' })
    return say('The task is handed in.')
  }
  const wants = /^proposes (\{.*\})$/m.exec(prompt)?.[1]; if (wants) return step === 0 ? crew('propose_setup', { title: 'A change to the crew', why: 'It would help.', setup: JSON.parse(wants) }) : say(last.slice(0, 400))
  if (/^Help me set up this project/m.test(prompt)) return step === 0 ? crew('figment_guide', {}) : step === 1 ? crew('draft_setup', { answers: { kind: 'ios', aim: 'An app for tide tables.' } }) : step === 2 ? crew('propose_setup', { title: 'A crew for the tide app', why: 'Five agents and one workflow, as drafted.', setup: JSON.parse(/\{\s*"notes"[\s\S]*\}/.exec(msgs.slice(at + 1).map((m: any) => textOf(m.content)).join('\n'))![0]).setup }) : say('My proposal is on the bridge.')
  if (/your proposal “/.test(prompt)) return say('Aye.')
  if (/make a detour/.test(prompt)) return step === 0 ? crew('side_chat', { request: /for long/.test(prompt) ? 'Be extremely slow' : /disposable/.test(prompt) ? 'Deploy it' : 'Look up the port', keep: /disposable/.test(prompt) ? 'nothing' : 'result' }) : say(`The detour said: ${last.slice(0, 200)}`)
  if (/extremely slow/.test(prompt)) return say(Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' '))
  if (/what came back/.test(prompt)) return say(`I see: ${/<side-chat[\s\S]*?<\/side-chat>/.exec(textOf(msgs.slice(-3).map((m: any) => ({ type: 'text', text: textOf(m.content) }))))?.[0] ?? 'nothing'}`)
  if (/Write the note that goes back/.test(prompt)) return say('Summary: use port 8080.')
  const to = /delegate to (\w+)/.exec(prompt)?.[1]
  if (to) return step === 0 ? crew('create_task', { title: `Handed over to ${to}`, brief: 'x', acceptance: 'x', agent: to }) : say(last.slice(0, 300))
  if (/needs the captain/.test(prompt)) return step === 0 ? crew('wait_for_captain', { need: 'Give the account access to the repository.' }) : say('I cannot push yet.')
  if (/end with a question/.test(prompt)) return say('All of it is ready, and tested.\n\nShall I publish `main`? Nothing else would change.')
  if (/ask me/i.test(prompt)) return step === 0 ? use('AskUserQuestion', { questions: [{ question: 'Which colour should the button be?', header: 'Colour', multiSelect: false, options: [{ label: 'Blue', description: 'Matches the links' }, { label: 'Green', description: 'Reads as go' }] }] }) : say(`You chose: ${last.slice(0, 200)}`)
  if (/make a plan/i.test(prompt)) return step === 0 ? use('Write', { file_path: /\/\S+\/plans\/[\w-]+\.md/.exec(JSON.stringify(msgs))?.[0], content: '# Plan\n\n1. Read the code\n2. Change the header\n3. Run the tests\n' }) : step === 1 ? use('ExitPlanMode', {}, 'Here is what I propose.') : say(/approved/i.test(last) ? 'The plan was approved. Starting now.' : 'I will change the plan.')
  if (/write a file/i.test(prompt)) return step === 0 ? use('Write', { file_path: `${folder(body)}/hello.txt`, content: 'export const title = "Research"\nexport const height = 56\n' }, 'I will write the file.') : say(/declined|denied|doesn't want/i.test(last) ? 'I did not write it.' : 'The file is written.')
  if (/track steps/i.test(prompt)) return step === 0 ? use('ToolSearch', { query: 'select:TaskCreate,TaskUpdate' }) : step < 4 ? use('TaskCreate', { subject: ['Read the code', 'Change the header', 'Run the tests'][step - 1], description: 'x' }) : step === 4 ? use('TaskUpdate', { taskId: '1', status: 'completed' }) : step === 5 ? use('TaskUpdate', { taskId: '2', status: 'in_progress' }) : say('Tracking.')
  if (/slow/i.test(prompt)) return say(Array.from({ length: 60 }, (_, i) => `word${i}`).join(' '))
  const skill = /use the skill (\S+)/.exec(prompt)?.[1]; if (skill) return step === 0 ? use('Skill', { skill }) : say('Followed the skill.')
  if (/what tools/i.test(prompt)) return say([...tools].join(' '))
  if (/standing/i.test(prompt)) return say(system.slice(-600))
  return [{ type: 'thinking', text: 'The person greets me, so a short answer is right.' }, { type: 'text', text: `Here is an answer to “${prompt.trim().slice(0, 80)}”.\n\n\`\`\`ts\nexport const answer = 42\n\`\`\`\n\nIt has **two** parts:\n\n1. The code above\n2. This list` }]
}
export function startMock(port: number) {
  const seen: any[] = []
  const s = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c
    const json = (code: number, v: any) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)) }
    if (!req.url?.startsWith('/v1/messages')) return json(req.method === 'HEAD' ? 200 : 404, { type: 'error', error: { type: 'not_found_error', message: 'mock' } })
    const body = JSON.parse(raw || '{}')
    if (req.url.includes('count_tokens')) return json(200, { input_tokens: 1200 })
    seen.push(body); n++
    if (/refuse the key/.test(JSON.stringify(body.messages ?? ''))) return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })
    const blocks = reply(body), id = `msg_mock${n}`, usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 }
    const stop = blocks.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
    const content = blocks.map((b, i) => b.type === 'tool_use' ? { type: 'tool_use', id: `toolu_${n}_${i}`, name: b.name, input: b.input } : b.type === 'thinking' ? { type: 'thinking', thinking: b.text, signature: 'mock' } : { type: 'text', text: b.text })
    if (!body.stream) return json(200, { id, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const ev = (type: string, v: any) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`), wait = (ms: number) => new Promise(r => setTimeout(r, ms))
    ev('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } })
    for (const [i, c] of content.entries() as any) {
      ev('content_block_start', { index: i, content_block: c.type === 'tool_use' ? { ...c, input: {} } : c.type === 'thinking' ? { type: 'thinking', thinking: '', signature: '' } : { type: 'text', text: '' } })
      if (c.type === 'tool_use') ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } })
      else for (const w of (c.text ?? c.thinking).match(/\S+\s*/g) ?? []) { ev('content_block_delta', { index: i, delta: c.type === 'text' ? { type: 'text_delta', text: w } : { type: 'thinking_delta', thinking: w } }); await wait(/^word/.test(w) ? 50 : 4) }
      if (c.type === 'thinking') ev('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: 'mock' } })
      ev('content_block_stop', { index: i })
    }
    ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 200 } }); ev('message_stop', {}); res.end()
  })
  return new Promise<{ seen: any[]; close: () => void }>(ok => s.listen(port, '127.0.0.1', () => ok({ seen, close: () => s.close() })))
}
if (process.argv[1]?.endsWith('mock-api.ts')) startMock(Number(process.argv[2] ?? 8799)).then(() => console.log('mock api ready'))
