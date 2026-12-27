// A stand-in for the Responses API of OpenAI, so that the real codex can be driven without an account. It answers from the
// words of the last message. Nothing here is part of the service.
import { createServer } from 'node:http'
import { zstdDecompressSync } from 'node:zlib'

type Out = Record<string, any>
let n = 0
const call = (name: string, args: any, more: Out = {}): Out => ({ type: 'function_call', name, call_id: `c${++n}`, arguments: JSON.stringify(args), ...more })
const say = (text: string): Out => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] })
const textOf = (i: any) => (i.content ?? []).map((c: any) => c.text ?? '').join('\n')

/** What the headers say about the plan of the account. */
type Plan = { used: number; resetsAt: number; credits: boolean }
/** A task that says `does [step, …]` in a line: ["run", cmd], ["outside", cmd], ["crew", tool, args], ["full", seconds] (the plan runs out) or ["credits", seconds] (it goes on with
 *  bought ones, with a command). `later [step, …]` is for when it goes on after a stop. */
const script = (prompt: string) => { const s = /Go on where you stopped/.test(prompt) && /^later (\[.*\])$/m.exec(prompt) || /^does (\[.*\])$/m.exec(prompt); return s ? JSON.parse(s[1]) as any[][] : /Then call review_task for (T-\d+)/.test(prompt) ? [['crew', 'review_task', { task: /Then call review_task for (T-\d+)/.exec(prompt)![1], verdict: 'accept', score: 80, reason: 'Checked by Codex.' }], ['crew', 'finish_task', { outcome: 'done', summary: 'Reviewed.' }]] : undefined }
/** What the model does, by the words of the prompt: `run: cmd`, `outside: cmd`, `sneak: cmd` (without a reason), `patch: name` (adds a file), `change: name`
 *  (one that says PRIVATE-CONTENT), `remove: name`, `more: cmd` (asks for the network), `files: folder :: cmd` (asks for a folder), `rights:` (asks for the network for the session), `crew: tool {json}`. `edits: [["patch", "name"], …]` makes several at once. */
function reply(input: any[], plan: Plan): Out[] {
  let at = input.length - 1
  while (at > 0 && !(input[at].type === 'message' && input[at].role === 'user' && !/^<(environment_context|permissions|user_instructions)/.test(textOf(input[at])))) at--
  const prompt = textOf(input[at] ?? {}).trim(), after = input.slice(at + 1), results = after.filter(i => /_output$/.test(i.type)), last = results.at(-1)
  const given = (r: any) => typeof r?.output === 'string' ? r.output : (r?.output ?? []).map((o: any) => o.text ?? '').join('\n')
  const steps = script(prompt), step = steps?.[results.length]
  if (steps) {
    if (!step) return [say('That is all.')]
    if (step[0] === 'crew') return [call(step[1], step[2] ?? {}, { namespace: 'crew' })]
    if (step[0] === 'full' || step[0] === 'credits') { Object.assign(plan, { used: 100, resetsAt: Math.floor(Date.now() / 1000) + step[1], credits: step[0] === 'credits' }); return step[0] === 'full' ? [] : [call('exec_command', { cmd: 'true' })] }
    return [call('exec_command', { cmd: step[1], ...(step[0] === 'outside' ? { sandbox_permissions: 'require_escalated', justification: 'It has to leave the sandbox.' } : {}) })]
  }
  if (last) return [say(`Result: ${given(last)}`)]
  const m = /(?:^|\n)(run|outside|more|files|rights|sneak|patch|change|remove|edits|crew): ([\s\S]*)$/.exec(prompt)
  if (m?.[1] === 'more') return [call('exec_command', { cmd: m[2], sandbox_permissions: 'with_additional_permissions', additional_permissions: { network: { enabled: true } }, justification: 'It needs the network.' })]
  if (m?.[1] === 'files') { const [path, cmd] = m[2].split(' :: '); return [call('exec_command', { cmd, sandbox_permissions: 'with_additional_permissions', additional_permissions: { file_system: { read: [path], write: [path] } }, justification: 'It needs this folder.' })] }
  if (m?.[1] === 'rights') return [call('request_permissions', { reason: 'It needs the network.', permissions: { network: { enabled: true } } })]
  if (m?.[1] === 'run') return [call('exec_command', { cmd: m[2] })]
  if (m?.[1] === 'outside') return [call('exec_command', { cmd: m[2], sandbox_permissions: 'require_escalated', justification: 'It has to leave the sandbox.' })]
  if (m?.[1] === 'sneak') return [call('exec_command', { cmd: m[2], sandbox_permissions: 'require_escalated' })]
  const edit = (how: string, name: string) => ({ type: 'custom_tool_call', name: 'apply_patch', call_id: `c${++n}`, input: `*** Begin Patch\n${how === 'patch' ? `*** Add File: ${name}\n+hi` : how === 'change' ? `*** Update File: ${name}\n@@\n-PRIVATE-CONTENT\n+CHANGED` : `*** Delete File: ${name}`}\n*** End Patch\n` })
  if (m && /^(patch|change|remove)$/.test(m[1])) return [edit(m[1], m[2])]
  if (m?.[1] === 'edits') return JSON.parse(m[2]).map(([how, name]: string[]) => edit(how, name))
  if (m?.[1] === 'crew') { const [, name, args] = /^(\w+)\s*([\s\S]*)$/.exec(m[2])!; return [call(name, JSON.parse(args || '{}'), { namespace: 'crew' })] }
  if (/count the turns/.test(prompt)) return [say(`I see ${input.filter(i => i.type === 'message' && i.role === 'user' && /turn|hello/i.test(textOf(i))).length} messages.`)]
  return [say(`You said: ${prompt}`)]
}

export async function startOpenAI(port: number) {
  /** Every request, for a test to look at. */
  const requests: any[] = [], /** What each was signed with. */ signed: string[] = [], /** Every path that was asked for. */ paths: string[] = [], plan: Plan = { used: 0, resetsAt: 0, credits: false }
  const server = createServer(async (q, r) => {
    paths.push(q.url!)
    const parts: Buffer[] = []; for await (const d of q) parts.push(d)
    // Codex packs what it sends with a ChatGPT login.
    const all = Buffer.concat(parts), raw = (q.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(all) : all).toString()
    // With a ChatGPT login Codex asks where the workspace of the account is, before it asks the model.
    if (q.method === 'GET' && q.url!.endsWith('/wham/accounts/check')) { r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ accounts: [{ id: q.headers['chatgpt-account-id'], workspace_backend_origin: 'https://workspace.example.test', account_routing_override: 'NO_CONSTRAINT' }] })); return }
    if (q.method !== 'POST' || !q.url!.endsWith('/responses')) { r.writeHead(404).end('{}'); return }
    const body = JSON.parse(raw)
    requests.push(body); signed.push(q.headers.authorization ?? '')
    const now = textOf((body.input ?? []).filter((i: any) => i.type === 'message' && i.role === 'user').at(-1) ?? {})
    if (/reach the limit/.test(now)) { r.writeHead(429, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { type: 'usage_limit_reached', message: 'The usage limit has been reached', plan_type: 'pro', resets_at: Math.floor(Date.now() / 1000) + 3600 } })); return }
    if (/refuse the key/.test(now)) { r.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { type: 'invalid_request_error', code: 'invalid_api_key', message: `Incorrect API key provided: ${(q.headers.authorization ?? '').slice(7).replace(/^(.{8}).*(.{4})$/, '$1****$2')}` /* OpenAI hides the middle as well */ } })); return }
    if (/spend it all/.test(now)) { r.writeHead(429, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { type: 'insufficient_quota', code: 'project_spend_limit_exceeded', message: 'The project has reached its spend limit.' } })); return }
    // The automatic review of Codex: it refuses what has REVIEW-NO in it.
    const review = !!body.text?.format?.schema?.properties?.outcome
    const outs = review ? [say(JSON.stringify(/REVIEW-NO/.test(now) ? { outcome: 'deny', risk_level: 'high', rationale: 'The reviewer said no.' } : { outcome: 'allow', risk_level: 'low', rationale: 'Fine.' }))] : reply(body.input ?? [], plan), over = plan.resetsAt * 1000 <= Date.now()
    const says: Record<string, string> = plan.resetsAt ? { 'x-codex-primary-used-percent': String(over ? 1 : plan.used), 'x-codex-primary-window-minutes': '300', 'x-codex-primary-reset-at': String(over ? Math.floor(Date.now() / 1000) + 18_000 : plan.resetsAt), 'x-codex-credits-has-credits': String(plan.credits), 'x-codex-credits-unlimited': 'false', 'x-codex-credits-balance': plan.credits ? '100' : '0' } : {}
    if (!outs.length) { r.writeHead(429, { 'content-type': 'application/json', ...says }).end(JSON.stringify({ error: { type: 'usage_limit_reached', message: 'The usage limit has been reached', plan_type: 'pro', resets_at: plan.resetsAt } })); return }
    r.writeHead(200, { 'content-type': 'text/event-stream', ...says })
    const send = (type: string, v: any) => r.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`), id = `r${++n}`
    send('response.created', { response: { id } })
    // Slow enough to be steered or stopped.
    const slow = /slowly/.test(now), wait = (ms: number) => new Promise(d => setTimeout(d, ms))
    for (const [output_index, out] of outs.entries()) {
      const item: Out = { id: `i${++n}`, ...out }
      if (item.type === 'message') {
        send('response.output_item.added', { output_index, item: { ...item, content: [] } })
        for (const part of item.content[0].text.match(/[\s\S]{1,12}/g) ?? []) { if (slow) await wait(250); send('response.output_text.delta', { output_index, content_index: 0, item_id: item.id, delta: part }) }
      } else send('response.output_item.added', { output_index, item })
      if (r.destroyed) return
      send('response.output_item.done', { output_index, item })
    }
    send('response.completed', { response: { id, usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 400 }, output_tokens: 50, output_tokens_details: { reasoning_tokens: 10 }, total_tokens: 1050 } } }); r.end()
  })
  await new Promise<void>(d => server.listen(port, '127.0.0.1', d))
  return { requests, signed, paths, plan, close: () => { server.closeAllConnections(); server.close() } }
}
