# How it is built

One Node process, one SQLite file, one React client. No other services.

## Two layers

| Layer | Unit | Code |
| --- | --- | --- |
| Sessions | A thread is one Claude Code session, driven through the Claude Agent SDK, or followed from its transcript when another program holds it | `server/threads.ts`, `server/transcripts.ts` |
| Restarts | systemd stops the service and nothing else. The service ends its own Claude processes, or the next start does after a crash; jobs in the background go on, and tasks that were cut off continue in their session | `server/processes.ts` |
| Work | A task belongs to an agent. Doing it is a run. A run happens in a thread | `server/team.ts` |

`server/triggers.ts` turns a schedule, a loop, an event, a local hook call, a commit or a changed file into a task, a check-in or a message. In the interface these are called standing orders.

Agents hand in work, file reports and pass tasks on through the `crew` tools, an MCP server inside the process. Every session gets the general ones; only an agent at work can finish or review a task.

## What reaches the captain

`server/attention.ts` alone decides:

- **Decide.** Something stands still until you answer: permissions, questions, plans, reviews, blocked work. Always shown.
- **Read.** Results of tasks you created, urgent ones, and those of agents set to show every result. Shown until read.
- **Loop.** The rest: hand-offs, a lead's reviews, retries, check-ins, routine results. Counted, never shown as an item.

It also records how long work waited for you.

## Side chats and forks

`server/branches.ts` splits a conversation. A side chat is a copy with everything said so far, deals with one request, and is brought back as a note or discarded; the main transcript never holds its steps. A note is added without starting a turn, and Claude reads it with the next message. Claude has the same through the `side_chat` tool, which returns only the result. A side chat keeps the tools and the instructions of the main one, so what is cached of the conversation is used again.

## The log

`server/journal.ts` gathers a chronicle of what was recorded: tasks, runs, reports, decisions, sessions and commits. One agent with the duty `journal` turns it into entries, which are only ever added, and a recap per day, which is rewritten as the day goes on. It is woken by its standing order, and when the captain arrives after twenty minutes away. If nothing happened, it is not woken at all.

## Faces

A person is a folder with one picture per mood: `calm`, `working`, `bored`, `confused`, `happy`, `worried`, `asleep`. Only `calm` is needed; it stands in for the others. Agents name the person they look like. `server/faces.ts` reads each agent's mood from the work alone, so nothing has to be kept up to date.

The people that come with the site are in `web/public/avatars`, with their names in `faces.json`; `portrait` and `sheet` go with each. The captain's own pictures are kept apart, in the folder `FIGMENT_AVATARS`, and win over these one by one. They come from the page under **Crew > Faces**, or are put there by hand as `<person>/<mood>.png` (also JPEG, WebP, AVIF, GIF, SVG).

## Side by side

Every session is a Claude process of its own, and so is every task the crew carries out. How many run at once follows the machine: four for each processor core, two of them kept for the captain, and none that would leave less than a tenth of the memory. Settings > Parallel work changes the numbers. An agent takes as many tasks as fit, unless it keeps one long conversation or writes the log. A run that waits for the captain does not count towards the crew's share.

Tasks of one agent may meet in one folder. Agents are told so; with "Own worktree for each task" they cannot get in each other's way at all.

## What keeps the loop from running away

Dollars per run, per agent and for all automatic work in a day; minutes per run; runs at once; fires per hour for a standing order; five hand-offs in a chain; three rounds of review before it comes to you; twenty new tasks per run; two interrupted runs before a task waits for you. What a run under way may still spend counts as spent before another starts.

## Sessions that another program has open

Claude Code notes its running sessions in `~/.claude/sessions`. A session that another program holds is followed by reading its transcript as it grows. Two programs writing to one session would tear it apart, so you can fork it, or move it here once it is idle: that ends the other program's process and resumes the session.

Transcripts can pass 100 MB. Nothing reads one whole: the list reads both ends of each file, a thread is read backwards in pieces.

## The client

`web/src/store.ts` holds plain cached reads and one socket. The server says which kinds of record changed, and the client reads those again; open threads are streamed. `web/src/voice.ts` holds the ship's language.

## Tests

`npm test` starts the real server with the real Claude Code program against `test/mock-api.ts`, a stand-in for the model that answers from a script. It needs no account and costs nothing. `npm run test:browser` does the same with a browser.
