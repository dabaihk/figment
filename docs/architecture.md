# How Figment runs Claude Code and Codex CLI

Figment is a self-hosted web UI with one Node.js server, one SQLite database and a React client. It starts Claude Code and Codex CLI on the host. Each program has its own [driver](#drivers), and both send requests for human decisions to the same [project queue](#what-reaches-the-captain).

## Two layers

| Layer | Unit | Code |
| --- | --- | --- |
| Sessions | A thread belongs to Claude Code or Codex. Figment can also follow the transcript of a Claude Code session open in another program | `server/threads.ts`, `server/drivers/` |
| Restarts | systemd stops the service and nothing else. The service ends its own Claude processes, or the next start does after a crash; jobs in the background go on, and tasks that were cut off continue in their session | `server/processes.ts` |
| Work | A task belongs to an agent. Doing it is a run. A run happens in a thread | `server/team.ts` |

`server/projects.ts` holds the projects one installation works on. Agents, tasks, reports, standing orders, events, the log, the mission and the pause belong to one project each; a session belongs to the one it was started in, else to the one whose folder it is in. Every page says which project it is on, in the header `x-figment-project`. The crew tools show an agent its own project only. Limits on sessions, runs and dollars count all projects together.

An agent has tasks, and a task has sessions. Whether work comes back is a matter of the task, not of the agent:

| Level | Holds | Code |
| --- | --- | --- |
| Agent | Role, goal, limits, its memory, and what it may do without asking | `agents`, `memories`; `server/self.ts` |
| Task | One piece of work. A one-off task is an order; a recurring one is a standing order that puts a new task on the board each time (`trigger_id`) | `tasks`, `triggers` |
| Session | The conversation the work is done in. A task has as many as it needs, and one can serve several tasks | `runs.thread_id`, `threads` |

**Sessions of a task.** `session` on a task says whether its rounds, and running it again, go on in one session (`continue`) or get a new one each. A recurring task says the same for its turns (`action.session`). An agent can split the context in three ways: `side_chat` for a detour that comes back, `new_session` to go on with the same task in an empty session that gets only its handover, and `create_task` for work that stands on its own. Sessions that hand over to each other share the dollars of one run, and there are at most ten in a row.

**Memory** has a level for each layer. What an agent knows when a session starts is put together from these:

| Part | Lasts | Written by |
| --- | --- | --- |
| Role, goal, instructions | For the agent, in the system prompt | The captain |
| Its notes (`memories`, no scope) | For all tasks of the agent | The agent with `remember`, or the captain |
| Notes on the work (`scope` is `task:…` or `order:…`) | For all sessions of a task, and all turns of a recurring one | The agent with `about: task` |
| Brief, last three results, comments, handover | For the task | Whoever gave it, and its earlier runs |
| The conversation itself | For the session | Claude Code, which shortens it when it is full |

Notes come with the assignment, not in the system prompt, so a new one does not cost a long session its cache. `remember` can replace several notes by one, because the room is limited. Claude Code also keeps files of its own per folder; those are shared by every session there and are no part of this.

An agent can give up rights with `change_permissions`; more rights are granted only by the captain, on a card that shows them. Work asked for by somebody with fewer rights (`cap`) can change neither.

`server/triggers.ts` turns a schedule, a loop, an event, a local hook call, a commit or a changed file into a task, a check-in or a message. In the interface these are called standing orders.

Agents hand in work, file reports and pass tasks on through the `crew` tools, an MCP server inside the process. Every session gets the general ones; only an agent at work can finish or review a task.

## Drivers

What Figment needs from the program that does the thinking is written down in `server/drivers/driver.ts`, in terms that belong to no program. `server/drivers/claude.ts` provides it for Claude Code, and is the only file that imports the Claude Agent SDK. `server/config.ts` finds the program that comes with the SDK. `server/drivers/index.ts` says which driver is used.

| Part | What it does |
| --- | --- |
| `Driver` | Opens a session, forks and renames one, gives one quick answer without a session (`once`), and reads the program's record: the list, a session backwards in pieces, what was added since, and which sessions other programs have open |
| `Session` | One running program: `send` (also into a running turn), `note` (without a turn), `interrupt`, `configure` (model, effort, mode), `usage` of the context, `rewind`, `stopJob`, `close` |
| `Event` | What comes back: items, questions that wait for an answer, the result of a turn, status and retries, background jobs, limits, models, commands, hooks, and the end of the program |
| `can` | What a driver supports. It says so where its program lacks something |

A thread keeps its program for life: `threads.backend` says which (`claude` or `codex`), and `threads.native_id` holds the id the program gave it, where that is not Figment's own. `server/drivers/codex.ts` drives Codex and is described in `docs/codex.md`; `server/drivers/codex-account.ts` signs it in and out, with a process that belongs to no session. The person chooses the program when a session starts (`backend` in `POST /api/threads`). An agent has a program too (`agents.backend`, empty for Claude), and each run says which one it used (`runs.backend`). A task whose session belongs to another program gets a new one, with a hand-over. `rank()` in `server/team.ts` compares what the modes of both programs allow, so that no work gains rights on its way from one to the other. The page hides what `can` lacks, and says nothing of Codex where it is not installed.

**What pays.** A backend is a program plus a way to pay: `claude` and `codex` (their logins), `claude-api` and `openai-api` (keys, billed by token). `server/backends.ts` keeps them in the table `backends`, with on or off, a month cap and what may take over. `threads.backend` is the program and stays; `threads.pays` is what was chosen to pay, and `Thread.used` what paid for the last turn. Before each turn `route()` decides between the choice and its fallback; if that differs from the running program, the program ends and the session is resumed on the other one. `standard()` is what an empty choice means for Claude. Agents keep the backend itself in `agents.backend`, runs and `usage` the one that was used. A turn on `claude` with kind `billed` was paid by a key in the service's environment and counts for `claude-api`.

**The cap.** `left()` is the cap less what was billed this month and what running turns hold: their budget, or what they have cost so far. The rest is given to the program as its budget. Once the month is used up, every session billed to the same key is stopped, and the tasks wait as they do for a plan. `server/keys.ts` is the only place that reads or writes a key; a driver gets it in `Setup.access`, and `scrub()` takes it out of what programs say.

**Use.** Each turn of either program writes a row into `usage`: thread, run, agent, program, model, tokens, dollars, and whether these were billed (a key) or are an estimate (a plan). A side chat counts for the run it split off from. `runs.cost`, `threads.cost` and the limits per run, agent and day take both alike. `server/prices.ts` holds the prices behind the estimates for Codex, with source and date.

**When a plan runs out.** `server/plans.ts` derives from the limits a program told last whether the crew may use it, and until when not. A run that ends for that reason has the outcome `waiting`: the task is `ready` again with `not_before` at the reset, keeps its worktree, and goes on in the same session. It is no failure, wakes no lead, and counts for no round and no rating. The dispatcher starts nothing on that program, and goes on with the other.

`server/private.ts` lists the folders no session may look into or change. Each driver translates that one list: into rules for the file tools of Claude Code, and into the sandbox profile of Codex, unless the captain gave Codex full access. `server/login.ts` decides whether Claude runs on a login or on an API key; `childEnv()` takes such keys out of everything else.

`server/threads.ts` keeps everything that is the same for any program: the state, the queue, the cards, cost, capacity and taking over. `server/transcripts.ts` reads the files of Claude Code and is reached only through the driver. The driver also holds what is closed to Claude's file tools.

The crew tools are made with `tool` in `server/tool.ts`: a name, a description, a shape and a handler. The driver turns them into what its program takes, for Claude an MCP server inside the process. `server/processes.ts` starts a program from a plain description and keeps track of it.

## Working together

Four modules stand on the two layers. They use them through a few openings and are not known to them: `toolsForAll` and `briefings` in `server/team.ts`, `extensions` in `server/threads.ts`, and the events on the bus.

| What | Code | Keeps |
| --- | --- | --- |
| Messages | `server/messages.ts` | `channels`, `messages`, `deliveries` |
| Workflows | `server/workflows.ts` runs them, `server/nodes.ts` holds the kinds of step, `server/templates.ts` the first drawings | `workflows`, `flows`, `steps` |
| Setup | `server/setup.ts` reads and writes it, `server/guide.ts` explains it, `server/onboarding.ts` has the templates and Pip | `proposals` |
| Skills and plugins | `server/plugins.ts` | `plugins`, `grants` |

**Messages.** A message reaches whom it names with @, or the other one in a direct conversation. An agent at work hears it between two steps; one at rest is woken by a task of the kind `message`. Each answer is one step further from a person, and past four nobody is woken. If the sender has fewer rights than the receiver, the receiver answers with the sender's rights (`cap` on the task).

**Workflows.** A drawing is nodes and edges. Starting it makes a flow with a copy of the drawing, so an edit never reaches what is under way. A step that needs an agent is a plain task with a `step_id`, so limits, review, blocking and cost work as for any other. A step starts when every way that leads to it is settled and at least one was taken; if none was, it is passed over. A way back to an earlier step does everything from there on anew, up to the limit of rounds. All state is in the database, and `look()` compares it with the tasks after every change and at the start.

**A new kind of step** is one `addNodeType` in `server/nodes.ts`: its fields, its ways out, and `start`, which ends at once or says what it waits for. The page draws palette and form from that.

**Setup.** The mission, the agents and the workflows of a project as one document, by name. It is written in one transaction, and trying it out is the same transaction taken back. An agent can only propose one; you accept it on the bridge. [api.md](api.md) describes it.

**Skills.** The format is the open one with `SKILL.md`, and that of Claude Code plugins. A library stays at the commit it was fetched at until the captain asks for a newer one. A session gets a copy that holds only the skills given to its agent, with a head written anew, so a skill cannot grant itself tools or set hooks. Trusting a plugin loads all of it, and each new version has to be trusted again.

**A plugin for Figment** can also hold workflows, `workflows/*.json` as saved from the canvas, and steps in `figment.json`. Both are data; a plugin never runs code in this process.

```json
{ "steps": [{ "type": "audit", "label": "Security audit", "icon": "shield", "hint": "Looks for what an attacker would",
  "brief": "Audit {{field.scope}}. {{input}}", "acceptance": "Every finding names a file and a line.",
  "fields": [{ "key": "scope", "label": "What to audit", "initial": "the last commit" }],
  "choices": ["Safe", "Not safe"], "skills": ["threat-model"] }] }
```

## What reaches the captain

`server/attention.ts` alone decides:

- **Decide.** A permission request, question, plan, review, blocked task or workflow approval needs your answer. You can snooze a decision. Only the latest run determines the state of a task, even if an earlier run finishes late.
- **Read.** Messages to you, workflows you started, results of tasks you created, urgent ones, and those of agents set to show every result. Shown until read.
- **Loop.** The rest: hand-offs, a lead's reviews, retries, check-ins, routine results. Counted, never shown as an item.

**What comes next.** A review, a plan, an approval and anything to read can be settled together with a follow-up (`server/followup.ts`): a question or an instruction for the agent that did the work, or for another one. It is a new task that carries the summary, the reports or the plan with it, in the folder the work was done in. The same agent goes on in the same conversation if nothing else is under way there; an agent whose plan went to another is told not to carry it out.

The [Bridge API](api.md#how-long-did-work-wait-for-a-decision) reports how long work waited for you. The [queue](../server/attention.ts) puts decisions before reading, then sorts decisions by priority, number of dependent tasks and time waiting.

### The life of a card

A task is the unit of work. The unit of what passes between the crew and you is the **card**. Nothing stores a card: `cards()` derives it from the record it stands for, so it is there as long as that record waits and cannot outlive it. `CARDS` lists every kind, with every way out; `server/cards.ts` carries them out, and does not compile if one is missing.

| Kind | Comes from | You settle it with | It also goes when |
| --- | --- | --- | --- |
| `permission` | A tool that needs a yes | Allow once, allow for this session, refuse | The session stops |
| `question` | `AskUserQuestion` | Answer, skip | The session stops |
| `plan` | A session in plan mode | Approve, ask for changes, hand over | The session stops |
| `help` | `ask_for_help`: something only you can do | Done, I won't do this | The session stops, or its turn ends |
| `review` | A task that was handed in, unless a lead on duty has its review | Accept, send back | The task is moved or deleted |
| `blocked` | A task that failed, was stopped or cannot go on | Run again, give up | The task is moved or deleted |
| `approval` | The approval step of a workflow | Approve, send back | The workflow is stopped or goes back |
| `setup` | `propose_setup` | Accept, decline | A later proposal of the same conversation replaces it |
| `needs` | A conversation that ended with something for you | Answer, settled | You write there, or archive it |
| `loop` | Work that went round in a circle and was stopped | Keep it stopped (gives up on the task, switches the order off), let it go on | You start the task, change the order or resume the run yourself |
| `done`, `report`, `flow`, `message` | Results and messages | Read | You open or answer it |

The steps are the same for all: it **appears**, may be **snoozed**, and is **settled** by you or **withdrawn** because what it stood for moved on. There is nothing to archive or delete: the record behind it stays where it belongs, on the task, the proposal, the run or the conversation, with your decision and note. An awake review, blocked or finished card groups its eligible reports by run. Each report has its own read receipt. Previewing it, settling the task and handing work on leave that receipt alone. Opening the full report or explicitly marking it read acknowledges it. An eligible unread report appears on its own when the parent leaves the queue or is snoozed.

The Bridge lists snoozed cards that still exist in the project. Both Undo and Bring back now match the saved deadline so a stale tab cannot cancel a later snooze. The server recomputes dependencies when the card returns.

`GET /api/attention` sends each card with its `acts`, and `POST /api/attention/settle` takes `{ "key": …, "act": …, "note": … }`. The page draws the buttons from that, so a tab that is older than the server can still settle a kind it does not know. Such a tab also says that it is old.

## Side chats and forks

`server/branches.ts` splits a conversation. A side chat is a copy with everything said so far, deals with one request, and is brought back as a note or discarded; the main transcript never holds its steps. A note is added without starting a turn, and Claude reads it with the next message. Claude has the same through the `side_chat` tool, which returns only the result. A side chat keeps the tools and the instructions of the main one, so what is cached of the conversation is used again.

## Dictation

The browser turns speech into text (`web/src/dictation.tsx`). When the person stops, `server/dictation.ts` has a small model correct what was misheard, given the names of the crew, the projects and the branch. The model has no tools and keeps no session; a reply whose length is too different is thrown away. Text sent while still speaking, or before the correction is back, goes as it was heard.

## The log

`server/journal.ts` gathers a chronicle of what was recorded: tasks, runs, reports, decisions, sessions and commits. A built-in agent, with the duty `journal`, turns it into entries, which are only ever added, and a recap per day, which is rewritten as the day goes on. It is woken when a task is done, at most once an hour, and when the captain arrives after twenty minutes away. Without work by the crew it is not woken at all; the captain can still ask for it on the log's page.

`server/builtin.ts` gives every project its log keeper, and Pip, the quartermaster, who helps set it up. They can be turned off, not retired. They are not of the crew: `agents()` leaves them out, so they are not in the crew's overview, their prompts, the scores or `@crew`, and `everyone()` adds them. Templates for the crew itself are `posts` in `web/src/voice.ts`.

Pip is always on the bridge (`server/quartermaster.ts`, `web/src/pip.tsx`). What Pip notices there, such as a workflow that cannot start or a lead whose tasks wait because the others may do more, follows plain rules and uses no model. What the captain says goes into one conversation, which goes on for a day after its last turn or until it has used most of its budget; then a new one begins. Every change is still a proposal.

## Faces

A person is a folder with one picture per mood: `calm`, `working`, `bored`, `confused`, `happy`, `worried`, `asleep`. Only `calm` is needed; it stands in for the others. Agents name the person they look like. `server/faces.ts` reads each agent's mood from the work alone, so nothing has to be kept up to date.

The people that come with the site are in `web/public/avatars`, with their names in `faces.json`; `portrait` and `sheet` go with each. The captain's own pictures are kept apart, in the folder `FIGMENT_AVATARS`, and win over these one by one. They come from the page under **Crew > Faces**, or are put there by hand as `<person>/<mood>.png` (also JPEG, WebP, AVIF, GIF, SVG).

On the first visit to the bridge the captain is asked for a name and a picture. Both can be skipped, and changed under **Settings**. The name is a setting and goes into every agent's prompt; the picture is in `.captain` in the same folder, and no agent can wear it.

## Side by side

Each live session runs its own Claude Code or Codex process. By default, [session capacity](../server/threads.ts) is four times the logical CPU count, with a minimum of six slots. Two slots are reserved for the captain. **Settings > Parallel work** changes the limits. When available memory runs low, Figment tries to close an idle session before starting another.

An agent can take several tasks unless it keeps one long conversation or writes the log. A run waiting for the captain does not count towards the crew's share.

What a run costs is known when it ends. Until then the limits per agent and day count it with the average of the agent's last 20 runs that cost something, never more than its budget, or with what it has cost so far if that is more. Before the first run it counts as $5. The whole budget would be too much: with $500 per run and per day, one task would hold up the rest of its agent and, through the limit of the day, the whole crew. So runs side by side can pass a limit of the day by what they cost beyond the average. The budget of a run and the month cap on paid keys are not affected.

`heldBack()` in `server/team.ts` is the one place that decides whether a task may start. It answers with the reason, and the board, the page of the task and the crew's own tools show it.

Tasks of one agent may meet in one folder. Agents are told so, and what else is under way there; with "Own worktree for each task" they cannot get in each other's way at all.

## When an agent needs a hand

Some things only the captain can do: run a command that was refused to the agent, sign in, grant access, click something on another site. For those a session has `ask_for_help` (`server/help.ts`). It keeps its work in hand and waits, as it does for a question, and goes on in the same turn with the answer. If it asks for a command, the card offers a terminal in the agent's folder with the command typed in. It never starts by itself: the captain presses Enter. A command with line breaks or invisible characters is refused, because it could run or hide something before it is read. The captain chooses whether the agent sees what the terminal shows. The terminal stays open afterwards, under Files.

The time limit of a run does not count while it waits for the captain. A restart of Figment ends the wait; the agent then goes on with its task and can ask again.

## When a conversation needs the captain

A question in a dialog, a task in review or blocked, and an approval in a workflow are decisions by themselves. A conversation can also just end with something only the captain can settle. Claude says so with `wait_for_captain`; if it does not, a question in the last paragraph of an answer to the captain counts too. Either way it is on the bridge until it is answered there or in the session, or marked as settled.

## What keeps the loop from running away

Dollars per run, per agent and for all automatic work in a day; minutes per run; runs at once; fires per hour for a standing order; five hand-offs in a chain; three rounds of review before it comes to you; twenty new tasks per run; two interrupted runs before a task waits for you. What a run under way may still spend counts as spent before another starts.

**Work that goes round in a circle** is stopped, and somebody is asked to step in (`server/loops.ts`). A task or a run of a workflow that no person started keeps what it came from (`cause`), so the way that led to it can be read back. A circle is found when an agent, a standing order or a workflow is about to be started for the third time on one such way, or for the second time where the chain has reached its limit anyway. Work that only comes often is no circle; the fires per hour limit that. A hook call carries no history, so a circle through one is only slowed by that limit, and messages between agents end at the limit of the chain.

| What goes round | What stops | Who is asked |
| --- | --- | --- |
| Agents that hand each other tasks | The new task waits in the inbox | The lead of one of the two, if on duty and not part of the circle, with `settle_loop`. Then the captain, if the lead does not decide, or let the same circle go on within the last day |
| A standing order that sets itself off | The order starts nothing until there is an answer | The captain |
| A workflow that starts itself, or steps that send work back up to the limit of rounds | The run | The captain |

## Sessions that another program has open

Claude Code notes its running sessions in `~/.claude/sessions`. A session that another program holds is followed by reading its transcript as it grows. Two programs writing to one session would tear it apart, so you can fork it, or move it here once it is idle: that ends the other program's process and resumes the session.

Transcripts can pass 100 MB. Nothing reads one whole: the list reads both ends of each file, a thread is read backwards in pieces.

## Updates

`ops/updater.ts` runs as root under systemd, apart from the service, so the service can be replaced under it. It follows the branch `release`, writes what it finds to `/opt/<name>-updates/status.json`, and installs when a file `update-now` lies in the data folder. `server/updates.ts` reads the one and writes the other: when to install is the service's to decide, because it knows who is at work; what to install is not. `version.json` in the installed copy says which commit it is.

## The client

`web/src/store.ts` holds plain cached reads and one socket. The server says which kinds of record changed, and the client reads those again; open threads are streamed. `web/src/voice.ts` holds the ship's language.

## Tests

`npm test` starts the real server with the real Claude Code program against `test/mock-api.ts`, a stand-in for the model that answers from a script. It needs no account and costs nothing. `npm run test:browser` does the same with a browser.
