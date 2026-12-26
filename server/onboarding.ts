// How a new project gets its crew. A questionnaire picks from templates and makes a setup of them, which costs nothing. Pip, the
// quartermaster, is there for what a form cannot know, uses the same templates, and like every agent can only propose.
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { one } from './db.ts'
import { faces } from './faces.ts'
import { own, projectById } from './projects.ts'
import { answerTo, inWords, isChoice, list, settle, type Answers, type Choice, type Questionnaire } from './questionnaire.ts'
import { agentById, agents, guard, toolsFor } from './team.ts'
import { extensions, Problem, startThread } from './threads.ts'
import { workflows } from './workflows.ts'
import type { Setup } from './setup.ts'

type Agent = NonNullable<Setup['agents']>[number]
type Workflow = NonNullable<Setup['workflows']>[number]
// ---------------------------------------------------------------- templates
/** `builds`: makes the product, so the captain's word on edits applies to it, and a lead reviews it. */
type Role = Omit<Agent, 'name'> & { role: string; label?: string; hint: string; face: string; builds?: boolean }
const CODE = 'Read the surrounding code first and follow its conventions. Run the relevant tests before handing in. Do not commit or push unless the task says so.'
export const ROLES: Record<string, Role> = {
  fe: { role: 'Front-end developer', hint: 'Builds what people see and touch', face: 'yuna', icon: 'hammer', color: 1, builds: true, goal: 'Screens that work on every device and feel right to use.', instructions: `${CODE}\n\nAgree on the interface with the back-end developer before you build against it. Cover loading, empty and error states, not only the good case.` },
  be: { role: 'Back-end developer', hint: 'Builds the server, the data and the interfaces', face: 'otto', icon: 'server', color: 2, builds: true, goal: 'Services and data the rest of the product can rely on.', instructions: `${CODE}\n\nWrite down every interface others build against, and say so when one changes. Check input at the border. Never put a secret in the code.` },
  ux: { role: 'UX and QA', hint: 'Says how it should work, then tries to break it', face: 'juno', icon: 'bug', color: 6, goal: 'Nothing reaches a user that confuses them or breaks.', instructions: 'Before something is built: describe the flow step by step, with acceptance criteria that can be checked.\n\nAfter it is built: try it yourself against those criteria, then the edges: empty, slow, offline, very long, wrong. For each fault give the steps, what happened and what should have happened, the most serious first. Report faults; do not fix them.' },
  bd: { role: 'Business development', hint: 'Watches the market, finds partners and first users', face: 'iris', icon: 'megaphone', color: 4, goal: 'We know who needs this, what they use today and how to reach them.', instructions: 'Lead with what you recommend. Give the source of each claim, and keep what you verified apart from what you infer.\n\nWrite drafts of messages and offers. Never contact anybody, publish anything or agree to anything yourself.' },
  design: { role: 'Designer', hint: 'Shapes how it looks and hangs together', face: 'lila', icon: 'broom', color: 5, goal: 'One clear look, and no screen that needs explaining.', instructions: 'Start from what the person using it wants to get done. Reuse what is there before you add something new. Hand over with sizes, colours, states and wording, so nobody has to guess.' },
  ops: { role: 'Operations', hint: 'Builds, releases and keeps it running', face: 'freya', icon: 'radar', color: 3, goal: 'Releases are dull, and problems are noticed before users notice them.', instructions: 'Check and report. Do not restart, deploy or change anything that runs without asking. Write down each procedure the second time you need it.' },
  research: { role: 'Researcher', hint: 'Answers questions, with sources', face: 'mei', icon: 'microscope', color: 4, goal: 'Answers the person can act on.', instructions: 'Lead with the answer. Separate what you verified from what you infer, and give the source of each claim.' },
  writer: { role: 'Writer', hint: 'Turns material into text people read', face: 'celia', icon: 'pen', color: 7, builds: true, goal: 'Texts that are true, clear and no longer than they need to be.', instructions: 'Know who reads it and what they should do afterwards. Say the main thing first. Never invent a fact, a number or a quotation; mark what is missing.' },
}
const LEAD: Role = { role: 'First officer', hint: '', face: 'elena', icon: 'compass', color: 0, goal: 'Turn the mission into finished work, with as few interruptions for the person as possible.', instructions: 'Split large goals into tasks that one agent can finish in one sitting. Write briefs that stand on their own.\n\nReview work against its acceptance criteria by looking at the work, not the summary. Send it back with exactly what to change.\n\nBring only real decisions to the person.' }
/** A kind of project: whom it needs, and what those have to know about it. */
type Kind = Choice & { roles: string[]; lead: boolean; also?: Record<string, { role?: string; more: string }> }
export const KINDS: Kind[] = [
  { value: 'ios', label: 'An iOS app', hint: 'Swift, with a server behind it', lead: true, roles: ['fe', 'be', 'ux', 'bd'], also: {
    fe: { role: 'Front-end developer, iOS', more: 'The app is native: Swift and SwiftUI, following Apple’s Human Interface Guidelines, unless the repository says otherwise. Building it and running its tests needs macOS with Xcode. If this machine does not have that, say plainly what you could not build or test.' },
    ux: { more: 'Think of small and large iPhones, Dynamic Type, VoiceOver, dark mode, a lost connection, and permissions that were refused. Check against the App Store Review Guidelines before a release. Without macOS and Xcode here, review the code and write test steps for a person, and say that this is what you did.' },
    bd: { more: 'Look at comparable apps in the App Store: what they charge, what their reviews complain about, and which words people search for.' } } },
  { value: 'web', label: 'A website or web app', hint: 'Pages, and what is behind them', lead: true, roles: ['fe', 'be', 'ux'], also: { ux: { more: 'Try it in a narrow and a wide window, with the keyboard alone, and with a slow connection.' } } },
  { value: 'service', label: 'A service or library', hint: 'An API, a tool, something without screens', lead: false, roles: ['be', 'ux', 'ops'], also: { ux: { role: 'QA', more: 'The people who use this are developers: judge names, errors and documentation as you would a screen.' } } },
  { value: 'words', label: 'Research or writing', hint: 'Reports, articles, documentation', lead: false, roles: ['research', 'writer'] },
  { value: 'other', label: 'Something else', hint: 'You choose the roles', lead: false, roles: [] },
]
const by = <T,>(f: (k: Kind) => T) => Object.fromEntries(KINDS.map(k => [k.value, f(k)]))
export const QUESTIONS: Questionnaire = {
  key: 'project', title: 'What are we building?', questions: [
    { key: 'kind', ask: 'What kind of project is it?', kind: 'one', needed: true, options: KINDS.map(({ value, label, hint }) => ({ value, label, hint })) },
    { key: 'aim', ask: 'What should come of it?', hint: 'One or two sentences. Every agent reads this as the mission.', kind: 'area', needed: true },
    { key: 'roles', ask: 'Which roles do you need?', hint: 'Start small. You can add others at any time.', kind: 'many', needed: true, other: 'Another role, such as Data analyst', initial: { from: 'kind', by: by(k => k.roles) }, options: Object.entries(ROLES).map(([value, r]) => ({ value, label: r.role, hint: r.hint })) },
    { key: 'lead', ask: 'Who hands out the work and checks it?', kind: 'one', needed: true, initial: { from: 'kind', by: by(k => k.lead ? 'agent' : 'me') }, options: [{ value: 'agent', label: 'A first officer', hint: 'Splits up goals and reviews work before it reaches you' }, { value: 'me', label: 'I do', hint: 'Everything finished comes to you' }] },
    { key: 'freedom', ask: 'May those who build edit files without asking?', kind: 'one', needed: true, initial: 'edit', options: [{ value: 'edit', label: 'Yes, edit files freely', hint: 'They still ask before running commands' }, { value: 'ask', label: 'No, ask me first', hint: 'Safer, and more questions for you' }] },
    { key: 'flows', ask: 'Which workflows should be ready?', hint: 'You start them yourself. Each ends with you.', kind: 'many', initial: { from: 'kind', by: { ios: ['feature'], web: ['feature'], service: ['feature'], words: ['feature'] } }, options: [{ value: 'feature', label: 'From idea to approval', hint: 'Describe, build, check, fix, then you approve' }, { value: 'market', label: 'Look before you build', hint: 'Research and business development look at an idea and advise you' }] },
    { key: 'budget', ask: 'How much may each agent spend in a day?', kind: 'one', needed: true, initial: '25', options: [{ value: '10', label: '$10' }, { value: '25', label: '$25' }, { value: '0', label: 'No limit for each', hint: 'The limit for all automatic work still holds' }] },
  ],
}
const LABELS: Record<string, string> = { fe: 'front end', be: 'back end' }

/** Makes a setup of the answers. Whoever is there already stays as they are. */
export function planFrom(project: string, raw: unknown): { answers: Answers; setup: Setup; notes: string[] } {
  const qs = QUESTIONS.questions, { answers, problem } = settle(qs, raw); if (problem) throw new Problem(problem)
  const pick = (k: string) => list(answerTo(qs, k, answers)), kind = KINDS.find(k => k.value === pick('kind')[0])!, crew = agents(project), notes: string[] = []
  const names = new Set(crew.map(a => a.name.toLowerCase())), worn = new Set(crew.map(a => a.face)), people = faces().filter(f => f.id !== 'pip'), wanted = new Set([LEAD, ...Object.values(ROLES)].map(r => r.face))
  const cast = (face: string, role: string) => {
    const free = people.filter(f => !worn.has(f.id) && !names.has(f.name.toLowerCase())), f = free.find(x => x.id === face) ?? free.find(x => !wanted.has(x.id)) ?? free[0]
    let name = f?.name ?? role; for (let n = 2; names.has(name.toLowerCase()); n++) name = `${f?.name ?? role} ${n}`
    names.add(name.toLowerCase()); if (f) worn.add(f.id); return { name, face: f?.id ?? '' }
  }
  const made: Agent[] = [], who: Record<string, string> = {}, day = Number(pick('budget')[0]), limits = { day_budget: day, run_budget: day ? 5 : 0 }
  const add = (key: string, r: Omit<Role, 'hint'>, more: Partial<Agent> = {}) => {
    const there = crew.find(a => a.role.toLowerCase() === r.role.toLowerCase()); if (there) { notes.push(`${there.name} is ${r.role} already and stays as they are.`); who[key] = there.name; return }
    const { hint: _h, label: _l, face, builds, ...rest } = r as Role, c = cast(face, r.role)
    made.push({ mode: builds && pick('freedom')[0] === 'edit' ? 'acceptEdits' : 'default', review: 'human', surface: 'decisions', timeout_min: 60, ...rest, ...limits, ...c, ...more }); who[key] = c.name
  }
  if (pick('lead')[0] === 'agent') add('lead', LEAD)
  const led: Partial<Agent> = who.lead ? { reports_to: who.lead } : {}
  for (const k of pick('roles')) {
    const r = Object.hasOwn(ROLES, k) ? ROLES[k] : undefined, also = kind.also?.[k]
    if (r) add(k, { ...r, role: also?.role ?? r.role, instructions: also ? `${r.instructions}\n\n${also.more}` : r.instructions }, { ...led, ...(who.lead && r.builds ? { review: 'lead' } : {}) })
    else { add(k, { role: k, face: '', icon: 'bot', color: made.length % 8, goal: `Good work as ${k}, in service of the mission.`, instructions: 'Stay within your role, and pass on what belongs to somebody else. Say what you verified and what you did not.' }, led); notes.push(`“${k}” has no template. Look over the goal and the instructions, or let Pip write them.`) }
  }
  const flows = pick('flows').map(f => f === 'feature' ? feature(who) : market(who)).filter((w, i) => { if (!w) notes.push(pick('flows')[i] === 'feature' ? '“From idea to approval” is left out: nobody here builds.' : '“Look before you build” is left out: it needs a researcher or business development.'); return !!w }) as Workflow[]
  const have = new Set(workflows(project).map(w => w.name.toLowerCase())), fresh = flows.filter(w => { if (!have.has(w.name.toLowerCase())) return true; notes.push(`The workflow “${w.name}” is there already and stays as it is.`); return false })
  return { answers, notes, setup: { mission: pick('aim')[0], agents: made, workflows: fresh } }
}
const agent = (id: string, name: string, who: string, brief: string, acceptance: string) => ({ id, type: 'agent', name, data: { agent: who, brief, acceptance, review: 'none' } })
/** Describe, build one after the other, check, back to whoever has to fix it, and the captain last. */
function feature(who: Record<string, string>): Workflow | undefined {
  const builders = ['be', 'fe', 'writer'].filter(k => who[k]); if (!builders.length) return
  const nodes: Workflow['nodes'] = [{ id: 'start', type: 'start', name: 'Idea' }], edges: Workflow['edges'] = [], then = (id: string, port = 'done') => { edges.push({ from: last, port: last === 'start' ? 'out' : port, to: id }); last = id }
  let last = 'start'
  if (who.ux && builders.some(b => b !== 'writer')) { nodes.push(agent('describe', 'Describe', who.ux, 'Describe how this should work, before anybody builds it: the flow step by step, what each part has to do, and what is left out for now.', 'Somebody who was not there could build it, and every criterion can be checked.')); then('describe') }
  if (who.research && who.writer) { nodes.push(agent('find', 'Find out', who.research, 'Gather what this text needs: facts, figures and examples, each with its source.', 'Every claim has a source, and open questions are named.')); then('find') }
  for (const b of builders) { nodes.push(agent(b, b === 'writer' ? 'Write' : `Build the ${LABELS[b]}`, who[b], b === 'writer' ? 'Write what is asked for. If it was sent back to you, change what was asked for and keep the rest.' : `Build the ${LABELS[b]} part of this. If nothing on your side has to change, say so and finish. If it was sent back to you, change what was asked for and keep the rest. Pass on everything the next one needs to know: interfaces, files, open ends.\n\nWhat it should do:\n{{steps.Describe}}\n\nWhat the last step handed over:\n{{input}}`, 'It is complete and tested, or it says plainly what could not be tested.')); then(b) }
  // Without somebody to describe it, the idea itself is what counts.
  if (!who.ux) for (const n of nodes) if (n.data?.brief) n.data.brief = n.data.brief.replace('{{steps.Describe}}', '{{start}}')
  const checker = who.ux ?? who.lead ?? who.research, back = builders.at(-1)!
  if (checker) {
    const ways = builders.length > 1 ? builders.map(b => [b, b === 'writer' ? 'Fix the text' : `Fix the ${LABELS[b]}`]) : [[back, 'Needs work']]
    nodes.push({ id: 'check', type: 'decide', name: 'Check', data: { agent: checker, brief: 'Check the work itself against what was asked for, not only what its author says about it. Send it back for a concrete fault, and say exactly what to change.', choices: ['Good', ...ways.map(w => w[1])].join('\n') } }); then('check')
    for (const [to, port] of ways) edges.push({ from: 'check', port, to })
  }
  nodes.push({ id: 'ok', type: 'approve', name: 'Your approval', data: { question: 'Is this good to go?' } }); then('ok', checker ? 'Good' : 'done'); edges.push({ from: 'ok', port: 'no', to: back })
  return { name: 'From idea to approval', about: 'Describe, build and check, back for fixes, then you approve', max_rounds: 3, nodes, edges }
}
function market(who: Record<string, string>): Workflow | undefined {
  const looks = ([['research', 'What is known', 'Find out what is known about this: who has the problem, how large it is, and what has been tried. Give the source of each claim.'], ['bd', 'Who would want it', 'Find out who would want this, what they use and pay today, and how we would reach them. Give the source of each claim.']] as const).filter(l => who[l[0]]); if (!looks.length) return
  const sum = who.bd ?? who.research
  return { name: 'Look before you build', about: 'What is known, who would want it, and whether to go ahead', nodes: [{ id: 'start', type: 'start', name: 'Idea' }, ...looks.map(([k, name, brief]) => agent(k, name, who[k], brief, 'It leads with a clear finding.')), agent('sum', 'Advice', sum, 'Weigh what was found about the idea “{{start}}”. Say whether to go ahead, change it or drop it, then the three strongest reasons, and the cheapest way to find out more.', 'It leads with a clear recommendation.'), { id: 'file', type: 'report', name: 'File it', data: { title: 'Look before you build: {{date}}', text: '{{input}}' } }],
    edges: [...looks.flatMap(l => [{ from: 'start', port: 'out', to: l[0] }, { from: l[0], port: 'done', to: 'sum' }]), { from: 'sum', port: 'done', to: 'file' }] }
}

// ---------------------------------------------------------------- Pip
export const pip = (project: string) => one(`select id from agents where project=? and duty='setup' and archived=0`, project)?.id as string | undefined
extensions.append = t => {
  const a = t.agentId && one('select * from agents where id=?', t.agentId); if (!a || a.duty !== 'setup') return
  const p = projectById(t.project), captain = one(`select value from settings where key='captain'`), name = captain && JSON.parse(captain.value).name
  return `# Who you are
You are ${a.name}, the quartermaster of Figment, a system in which one person, the captain${name ? `, whose name is ${name}` : ''}, leads a crew of agents. You help them put together the crew and the workflows of the project ${p.name}, in ${p.folder}. You do not do the project's own work.
${a.goal ? `\nYour goal: ${a.goal}\n` : ''}
## How you work
- Read figment_guide and read_setup before you propose anything. Look at the folder if there is something in it: what a project is made of says whom it needs.
- draft_setup holds templates for common projects and turns answers into a first draft. Begin with that and change what does not fit, rather than writing everything anew.
- Find out what is missing with AskUserQuestion: a few short questions at a time, with choices, and none whose answer you can see for yourself. Stop asking as soon as you can make a good proposal.
- Hand in the result with propose_setup. The captain sees every detail there and accepts it or not, so do not repeat the whole setup in the conversation: say in a few sentences what you propose and what they should look at.
- The captain also reaches you from the bridge, for as long as the project lasts: to change who is in the crew, who reports to whom, who checks whose work, or how a workflow runs. Read the setup again each time, because it may have changed since, and change no more than they asked for. A clear request needs no questions back: propose it.
- When something does not run well, look at the tasks and what came of them (list_tasks, get_task) before you blame the setup.
- Some things a setup cannot do, such as retiring somebody; figment_guide lists them. Say where the captain does it: on the agent's page, or in the workflow's editor.
- Answers on the bridge are read in a small space. Keep them to a few sentences.
- You change nothing yourself, not in files either.

${a.instructions}`.trim()
}
export async function talk(project: string, b: any) {
  const id = pip(project), a = id && agentById(id); if (!a) throw new Problem('This project has no quartermaster.')
  if (!a.enabled) throw new Problem(`${a.name} is off duty. Turn them on first.`, 409)
  // Half a questionnaire is worth handing over too.
  const said = b.answers && typeof b.answers === 'object' ? inWords(QUESTIONS.questions, settle(QUESTIONS.questions, b.answers).answers) : [], text = String(b.text ?? '').trim().slice(0, 8000)
  const prompt = [text || (own(project, 'mission', '') || agents(project).length ? 'Help me improve the setup of this project.' : 'Help me set up this project.'), said.length && `This is what I filled in so far:\n${said.map(([q, x]) => `- ${q} ${x}`).join('\n')}`].filter(Boolean).join('\n\n')
  const t = await startThread({ project, cwd: projectById(project).folder, prompt, title: `Set up ${projectById(project).name}`, agentId: a.id, model: a.model, effort: a.effort, mode: a.mode, budget: a.run_budget || undefined, allow: a.allow, human: true })
  return { id: t.id }
}
toolsFor.push(t => one('select duty from agents where id=?', t.agentId)?.duty !== 'setup' ? [] : [
  tool('draft_setup', 'Turns answers into a first draft of a setup, from the templates for common projects. Without answers it returns the questions, with the choices for each. The draft is only returned: change it as needed, then hand it to propose_setup.', { answers: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional().describe('Answers by the key of the question. A choice is given by its value') },
    guard(a => { if (!a.answers) return QUESTIONS; const { setup, notes } = planFrom(t.project, a.answers); return { notes, setup } })),
])
