// How to configure Figment, written for agents and for whoever writes scripts. The parts that can change are read from the code.
import { nodeTypes } from './nodes.ts'

const FORM = `# Configuring Figment

A project has a mission, a crew of agents and workflows. A setup is one JSON document that describes them:

{ "mission": "…", "agents": [ … ], "workflows": [ … ], "orders": [ … ] }

- Everything is known by name. A name that exists is changed; a new name is added. Nothing is ever removed.
- Leave out what should stay as it is. For an agent, give only the fields that change. A workflow and a standing order are always given whole.
- All of it takes effect together, or none of it.
- read_setup shows what is there, in the same form. propose_setup hands a setup to the person, who accepts it or not. You cannot change the setup yourself, and need not ask before you propose.
- Not part of a setup, because the person decides it by hand: folders, tools an agent may use without asking, hook calls and watched files or repositories, skills, and retiring somebody.`
const AGENTS = `## Agents

{ "name": "Kaia", "role": "Back-end developer", "goal": "An API the app can rely on.", "instructions": "…", "reports_to": "Elena", "review": "lead", "mode": "acceptEdits", "run_budget": 5, "day_budget": 25 }

| Field | Meaning |
| --- | --- |
| role | One line. The others read it to know whom to give work to |
| goal | One sentence that tells good work from bad |
| instructions | How it works in every task: standards, what to check before handing in, what to leave alone. Not a task |
| reports_to | Name of the agent that leads it, or "" for the person |
| review | Who checks finished work: "human" (the person), "lead" (whom it reports to), "none" |
| mode | "default" asks before edits and commands. "acceptEdits" edits files freely and asks before commands. "plan" reads only. "dontAsk" refuses what is not allowed already. "auto" lets Claude judge each action: propose it only if the person asked for it |
| run_budget, day_budget | Dollars per run and per day. 0 is no limit |
| max_parallel | Tasks at once. 0 is as many as fit. With the context "continuous" it is always one |
| worktree | true gives each task a git worktree of its own, so that agents who edit the same repository side by side stay out of each other's way. Somebody then has to merge the branches |
| context | "fresh" starts each task anew. "continuous" keeps one long conversation for all tasks. Work that comes back is a standing order, not a setting of the agent |
| surface | "decisions" reaches the person only when needed. "results" shows every result |
| backend | The program it works with: "" for Claude, "codex" for Codex, where that is installed. "claude-api" and "openai-api" run Claude and Codex on an API key that is billed by token; choose one only when the person asked for it and it is switched on. Codex works in a sandbox and cannot keep to rules for tools allowed without asking, nor take skills. Its modes mean: "default" asks before changes and most commands, "acceptEdits" and "auto" work unasked inside the sandbox and ask to leave it, "plan" only reads, "dontAsk" never asks and stays in the sandbox. If the person switched on full access for Codex under Settings, every mode but "plan" works without a sandbox and never asks. Propose it only if the person asked for it |
| model, effort | Leave them out for the usual ones. They belong to the program and are cleared when it changes |

What works well:
- Start small. Three to five agents with clear borders do better than ten that overlap. Every agent should have work this week.
- Whoever builds something should not be the only one who checks it.
- A lead that hands out and reviews work spares the person's attention once there are three agents or more.
- Give the least rights that let the work get done, and a limit in dollars.`
const FLOWS = `## Workflows

{ "name": "Build a feature", "about": "…", "crew_may_start": false, "max_rounds": 3, "budget": 0,
  "nodes": [
    { "id": "start", "type": "start", "name": "Start" },
    { "id": "build", "type": "agent", "name": "Build", "data": { "agent": "Yuna", "brief": "Do the work described below.", "acceptance": "It is complete and tested.", "review": "none" } },
    { "id": "check", "type": "decide", "name": "Check", "data": { "agent": "Vera", "brief": "Check the work itself.", "choices": "Good\\nNeeds work" } },
    { "id": "ok", "type": "approve", "name": "Your approval", "data": { "question": "Is this good to go?" } } ],
  "edges": [
    { "from": "start", "port": "out", "to": "build" }, { "from": "build", "port": "done", "to": "check" },
    { "from": "check", "port": "Needs work", "to": "build" }, { "from": "check", "port": "Good", "to": "ok" }, { "from": "ok", "port": "no", "to": "build" } ] }

- Exactly one node has the type "start", and nothing leads back to it. Every other step needs a way that leads to it.
- An edge starts at a port, a way out of its step. A step with choices has one port for each choice, named exactly like it. Choices are one text with a line for each.
- A step starts when every way that leads to it is settled and at least one was taken. Two edges from one port start two steps side by side.
- An edge back to an earlier step starts another round from there, max_rounds times at most. Then the run stops and the person is asked whether it should go on.
- What a step produced goes to the next one by itself. In texts, {{input}} puts it in a certain place, {{start}} is what the workflow was given, {{start.Name}} one of its questions, {{steps.Name}} the result of a step, {{date}} today.
- In a workflow that checks its own work, give agent steps "review": "none".
- crew_may_start lets agents start it by themselves. Leave it off unless that is wanted.
- x and y may be left out; the steps are then set out by themselves.

### Kinds of step`
const ORDERS = `## Standing orders

What starts work without the person: an event, a schedule, or every so many minutes.

{ "name": "When Yuna finishes", "when": { "event": "task.done", "agent": "Yuna", "kind": "task" }, "start": { "workflow": "Release" }, "max_per_hour": 4 }
{ "name": "Weekly check", "when": { "cron": "0 9 * * 1" }, "start": { "agent": "Freya", "title": "Check the backups", "brief": "…" } }

- task.done comes once the work is accepted, not when it is handed in. Others: task.created, task.rejected, run.failed, report.filed, flow.finished, flow.failed.
- While what it started last time still runs, it starts nothing new. So let the work look for everything that is open, not only for what the event names.
- Take care that what it starts does not cause the same event again.`
const steps = () => nodeTypes().map(t => `- **${t.type}** (${t.label}): ${t.hint}. Ways out: ${t.choices ? 'one for each choice, and `failed`' : t.ports.map(p => `\`${p[0]}\``).join(', ')}.${t.fields.length ? ` Data: ${t.fields.map(f => `\`${f.key}\`${f.needed ? ' (needed)' : ''}${f.options ? ` one of ${f.options.map(o => JSON.stringify(o[0])).join(', ')}` : ''}`).join('; ')}.` : ''}`).join('\n')

export const guide = (topic?: 'agents' | 'workflows') => [FORM, topic !== 'workflows' && AGENTS, topic !== 'agents' && `${FLOWS}\n\n${steps()}`, !topic && ORDERS].filter(Boolean).join('\n\n')
