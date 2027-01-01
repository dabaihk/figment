// One tool call as a row that opens. Rows in a line fold into one summary once they are done.
import { memo, useState } from 'react'
import * as L from 'lucide-react'
import { api, short, span, type Item } from './store.ts'
import type { Icon } from './ui.tsx'
import { count, Diff, EditDiff, isMarkdown, parseDiff, lineDiff, Md, Plus } from './content.tsx'

const rel = (p: string, cwd: string) => p?.startsWith(cwd + '/') ? p.slice(cwd.length + 1) : p ?? ''
export function describe(name: string, i: any, cwd: string): { icon: Icon; verb: string; what: string; group: string } {
  const m = /^mcp__(.+?)__(.+)$/.exec(name), v = i ?? {}
  if (m) return m[1] === 'crew' ? { icon: { ask_for_help: L.HandHelping, side_chat: L.MessagesSquare, create_task: L.SquarePlus, file_report: L.FileText, finish_task: L.CircleCheck, review_task: L.Scale, record_metric: L.ChartLine }[m[2]] ?? L.Users, verb: { ask_for_help: 'Asked for help', ask_question: 'Asked', side_chat: 'Side chat', create_task: 'Created a task', file_report: 'Filed a report', finish_task: 'Handed in', review_task: 'Reviewed', record_metric: 'Recorded', comment: 'Commented', team_overview: 'Looked at the team', list_tasks: 'Read the board', get_task: 'Read a task' }[m[2]] ?? m[2], what: v.need ?? v.question ?? v.title ?? v.request ?? v.summary ?? v.name ?? v.reason ?? String(v.task ?? ''), group: 'team actions' } : { icon: L.Plug, verb: m[2].replaceAll('_', ' '), what: m[1].replaceAll('_', ' '), group: 'tool calls' }
  switch (name) {
    case 'Bash': return { icon: L.SquareTerminal, verb: 'Ran', what: v.description || v.command || '', group: 'commands' }
    case 'Read': return { icon: L.FileText, verb: 'Read', what: rel(v.file_path, cwd), group: 'reads' }
    case 'Edit': case 'MultiEdit': return { icon: L.FilePenLine, verb: 'Edited', what: rel(v.file_path, cwd), group: 'edits' }
    case 'Patch': return { icon: L.FilePenLine, verb: 'Edited', what: (v.files ?? []).map((f: string) => rel(f, cwd)).join(', '), group: 'edits' }
    case 'Write': return { icon: L.FilePlus2, verb: 'Wrote', what: rel(v.file_path, cwd), group: 'edits' }
    case 'NotebookEdit': return { icon: L.FilePenLine, verb: 'Edited', what: rel(v.notebook_path, cwd), group: 'edits' }
    case 'Glob': return { icon: L.FolderSearch, verb: 'Looked for', what: v.pattern ?? '', group: 'searches' }
    case 'Grep': return { icon: L.TextSearch, verb: 'Searched', what: v.pattern ?? '', group: 'searches' }
    case 'ToolSearch': return { icon: L.Search, verb: 'Loaded tools', what: v.query ?? '', group: 'searches' }
    case 'WebSearch': return { icon: L.Globe, verb: 'Searched the web', what: v.query ?? '', group: 'web lookups' }
    case 'WebFetch': return { icon: L.Globe, verb: 'Opened', what: v.url ?? '', group: 'web lookups' }
    case 'Agent': case 'Task': return { icon: L.Bot, verb: 'Subagent', what: v.description ?? '', group: 'subagents' }
    case 'Workflow': return { icon: L.Workflow, verb: 'Workflow', what: v.name ?? '', group: 'workflows' }
    case 'Skill': return { icon: L.Sparkles, verb: 'Used skill', what: v.skill ?? '', group: 'skills' }
    case 'TodoWrite': case 'TaskCreate': case 'TaskUpdate': case 'TaskList': case 'TaskGet': return { icon: L.ListChecks, verb: 'Updated steps', what: v.subject ?? '', group: 'step updates' }
    case 'AskUserQuestion': return { icon: L.MessageCircleQuestion, verb: 'Asked', what: v.questions?.[0]?.question ?? '', group: 'questions' }
    case 'ExitPlanMode': return { icon: L.Map, verb: 'Proposed a plan', what: '', group: 'plans' }
    case 'EnterPlanMode': return { icon: L.Map, verb: 'Started planning', what: '', group: 'plans' }
    case 'SendMessage': return { icon: L.Send, verb: 'Messaged', what: v.to ?? '', group: 'messages' }
    default: return { icon: L.Wrench, verb: name, what: '', group: 'tool calls' }
  }
}
export function ToolInput({ name, input, cwd }: { name: string; input: any; cwd: string }) {
  if (!input) return null
  if (name === 'Bash') return <pre className="out">{input.command}</pre>
  if (name === 'Edit') return <EditDiff before={input.old_string ?? ''} after={input.new_string ?? ''} />
  if (name === 'MultiEdit') return <>{input.edits?.map((e: any, i: number) => <EditDiff key={i} before={e.old_string ?? ''} after={e.new_string ?? ''} />)}</>
  if (name === 'Write') return isMarkdown(input.file_path ?? '') ? <Md text={input.content ?? ''} cwd={cwd} /> : <EditDiff before="" after={input.content ?? ''} />
  if (name === 'Patch') { const lines = parseDiff(input.diff ?? ''); return lines.length ? <Diff lines={lines} /> : <pre className="out">{input.diff || (input.files ?? []).join('\n')}</pre> }
  if (name === 'Agent' || name === 'Task') return <div className="out" style={{ whiteSpace: 'normal' }}><Md cwd={cwd} text={input.prompt ?? ''} /></div>
  if (name === 'mcp__crew__file_report') return <Md cwd={cwd} text={input.body ?? ''} />
  if (['Read', 'Glob', 'ExitPlanMode'].includes(name)) return Object.keys(input).length > 1 ? <pre className="out">{JSON.stringify(input, null, 1)}</pre> : null
  return <pre className="out">{JSON.stringify(input, null, 1)}</pre>
}
const DOING: Record<string, string> = { Ran: 'Running', Read: 'Reading', Edited: 'Editing', Wrote: 'Writing', Searched: 'Searching', Opened: 'Opening', Asked: 'Asking', 'Searched the web': 'Searching the web', 'Proposed a plan': 'Proposing a plan' }
export const ToolRow = memo(function ToolRow({ item, cwd, thread, kids }: { item: Item; cwd: string; thread: string; kids: Item[] }) {
  const t = item.tool!, d = describe(t.name, t.input, cwd), [open, set] = useState(false), [inner, setInner] = useState<Item[]>()
  const agent = t.name === 'Agent' || t.name === 'Task'
  const delta = t.name === 'Edit' && t.input?.new_string !== undefined && (t.input.old_string.length + t.input.new_string.length) < 40_000 ? count(lineDiff(t.input.old_string, t.input.new_string)) : t.name === 'Write' && t.input?.content ? { add: t.input.content.replace(/\n$/, '').split('\n').length, del: 0 } : undefined
  const toggle = () => { set(!open); if (!open && agent && !kids.length && !inner) void api('GET', `/api/threads/${thread}/subagent/${item.id}`).then(setInner, () => setInner([])) }
  const sub = kids.length ? kids : inner ?? []
  return <div className={`tool ${t.error ? 'err' : ''}`}>
    <button type="button" onClick={toggle} aria-expanded={open}>
      {t.error ? <L.CircleAlert size={15} /> : <d.icon size={15} />}<b>{t.done || t.error ? d.verb : DOING[d.verb] ?? d.verb}</b><span className="what clip">{agent && !t.done && item.meta?.progress ? item.meta.progress : d.what}</span>
      <span className="t-end">{delta && <Plus a={delta.add} d={delta.del} />}{item.meta?.tools ? <span className="hide-s">{item.meta.tools} steps · {short(item.meta.tokens ?? 0)}</span> : null}{!t.done && (item.live || t.elapsed || !t.done) ? <><L.LoaderCircle size={13} className="spin" />{t.elapsed && t.elapsed > 4 ? span(t.elapsed * 1000) : null}</> : null}<L.ChevronRight size={14} style={{ rotate: open ? '90deg' : undefined }} /></span>
    </button>
    {open && <div className="tool-in"><ToolInput name={t.name} input={t.input} cwd={cwd} />
      {agent && sub.length > 0 && <div className="steps">{sub.filter(k => k.tool || k.kind === 'text').map(k => k.tool ? <ToolRow key={k.id} item={k} cwd={cwd} thread={thread} kids={[]} /> : <div key={k.id} className="pad" style={{ padding: '8px 12px' }}><Md text={k.text ?? ''} /></div>)}</div>}
      {t.images?.map((s, n) => <img key={n} className="m-img" src={s} alt="Tool result" />)}
      {t.result && (agent && !t.error ? <Md text={t.result} cwd={cwd} /> : <pre className={`out ${t.error ? 'err' : ''}`}>{t.result}{t.clipped ? '\n… cut here; the full output is in the transcript' : ''}</pre>)}
      {t.done && !t.result && !t.images?.length && t.name === 'Bash' && <p className="muted">No output.</p>}
    </div>}
  </div>
})
export function Steps({ items, cwd, thread, kids, active }: { items: Item[]; cwd: string; thread: string; kids: Map<string, Item[]>; active: boolean }) {
  const [open, set] = useState<boolean>()
  const tools = items.filter(i => i.tool), fold = !active && tools.length > 3
  const rows = (list: Item[]) => list.map(i => i.tool ? <ToolRow key={i.id} item={i} cwd={cwd} thread={thread} kids={kids.get(i.id) ?? []} /> : null)
  if (fold || open !== undefined) {
    const groups = new Map<string, number>(); for (const i of tools) { const g = describe(i.tool!.name, i.tool!.input, cwd).group; groups.set(g, (groups.get(g) ?? 0) + 1) }
    const bad = tools.filter(i => i.tool!.error).length
    return <div className="steps"><button type="button" onClick={() => set(!open)} aria-expanded={!!open}><L.ListTree size={15} /><span className="grow clip">{[...groups].map(([g, n]) => `${n} ${n === 1 ? g.replace(/([^s])s$/, '$1').replace(/ches$/, 'ch') : g}`).join(', ')}</span>{bad > 0 && <span className="chip bad">{bad} failed</span>}<L.ChevronRight size={14} style={{ rotate: open ? '90deg' : undefined }} /></button>{open && rows(items)}</div>
  }
  // While work goes on, only the latest calls stay open to view.
  const hidden = active && tools.length > 6 ? tools.length - 5 : 0
  return <div className="steps">{hidden > 0 && <button type="button" onClick={() => set(true)}><L.ListTree size={15} />{hidden} earlier steps</button>}{rows(hidden ? tools.slice(hidden) : items)}</div>
}
/** The step list Claude keeps, rebuilt from its own calls. */
export type Step = { id: string; text: string; status: string }
export function stepsOf(items: Item[]): Step[] {
  let list: Step[] = []; let n = 0
  for (const i of items) {
    const t = i.tool; if (!t || t.error || !t.input) continue
    // The desktop app keeps its list through a tool of its own.
    if (t.name === 'mcp__ccd_turn__update_plan') {
      if (t.input.items) list = t.input.items.map((x: any, k: number) => ({ id: `p${k + 1}`, text: x.content, status: x.status }))
      else if (t.input.advance) { const k = list.findIndex(s => s.status === 'in_progress'); if (k >= 0) list[k] = { ...list[k], status: 'completed' }; const m = list.findIndex(s => s.status === 'pending'); if (m >= 0) list[m] = { ...list[m], status: 'in_progress' } }
      else { for (const d of t.input.done ?? []) if (list[d - 1]) list[d - 1] = { ...list[d - 1], status: 'completed' }; if (list[t.input.start - 1]) list[t.input.start - 1] = { ...list[t.input.start - 1], status: 'in_progress' } }
    } else if (t.name === 'TodoWrite') { n = 0; list = (t.input.todos ?? []).map((x: any, k: number) => ({ id: String(k + 1), text: x.content, status: x.status })) }
    else if (t.name === 'TaskCreate') { n++; const id = /#(\d+)/.exec(t.result ?? '')?.[1] ?? String(n); if (list.length && list.every(s => s.status === 'completed')) list = []; list.push({ id, text: t.input.subject, status: 'pending' }) }
    else if (t.name === 'TaskUpdate') { const key = String(t.input.taskId ?? t.input.id ?? t.input.task_id), s = list.find(x => x.id === key); if (t.input.status === 'deleted') list = list.filter(x => x !== s); else if (s) { s.status = t.input.status ?? s.status; s.text = t.input.subject ?? s.text } }
  }
  return list
}
