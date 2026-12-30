# The Figment API

A project has a mission, a crew of agents, workflows and standing orders. The API reads and changes them as one JSON document, a *setup*. There are two ways in:

| Who | How | What it may do |
| --- | --- | --- |
| You and your scripts | HTTP, with the local token | Change the setup at once |
| Agents and sessions | The crew tools `figment_guide`, `read_setup`, `propose_setup` | Propose. Nothing changes until you accept it |

An agent that could change agents could give itself more rights. So a proposal is tried out, taken back, and put on the bridge, where you see each change before you accept it.

## A setup

```json
{
  "mission": "An app that shows the tides.",
  "agents": [
    { "name": "Elena", "role": "First officer", "goal": "Turn the mission into finished work." },
    { "name": "Otto", "role": "Back-end developer", "reports_to": "Elena", "review": "lead", "mode": "acceptEdits", "day_budget": 25 }
  ],
  "workflows": [
    { "name": "Build", "nodes": [
        { "id": "start", "type": "start" },
        { "id": "build", "type": "agent", "name": "Build", "data": { "agent": "Otto", "brief": "Do the work described below." } },
        { "id": "ok", "type": "approve", "name": "Your approval" } ],
      "edges": [ { "from": "start", "port": "out", "to": "build" }, { "from": "build", "port": "done", "to": "ok" } ] }
  ],
  "orders": [
    { "name": "After Otto", "when": { "event": "task.done", "agent": "Otto", "kind": "task" }, "start": { "workflow": "Build" } }
  ]
}
```

- Everything goes by name. A name that exists is changed, a new one is added, and nothing is ever removed.
- What you leave out stays as it is. A workflow and a standing order are always given whole.
- All of it takes effect, or none of it. The error says what is wrong.
- An order starts on an event, a schedule (`cron`) or every so many `minutes`, and starts a workflow or a task. Hook calls and watched files are set up by hand.
- Folders, tools allowed without asking and skills are not part of it.

Every field and every kind of step is in the guide, which is written from the code: `GET /api/setup/guide`. Agents read the same text with `figment_guide`.

## Over HTTP

It answers on the machine Figment runs on, with the local token ([deploy.md](deploy.md)). Name the project by its id, from `GET /api/projects`; without the header it is the first one. Anything but a `GET` also needs `x-figment: 1`.

```bash
curl -s http://localhost:8790/api/setup -H "Authorization: Bearer $TOKEN" -H "x-figment-project: main"

curl -s http://localhost:8790/api/setup/check -H "Authorization: Bearer $TOKEN" -H "x-figment-project: main" \
  -H "x-figment: 1" --data @setup.json
```

| Request | Does |
| --- | --- |
| `GET /api/setup` | The setup as it is now. It can be sent back as it is, also to another project |
| `POST /api/setup/check` | What a setup would change. Changes nothing |
| `POST /api/setup` | Puts it in place, and answers with what changed |
| `GET /api/setup/guide` | The guide, as `{ "text": … }` |
| `POST /api/projects` | A new project: `{ "name": … }`, with `repo`, `folder` or `crew_from` if you like |
| `GET /api/onboarding` | Pip's questionnaire |
| `POST /api/onboarding/plan` | `{ "answers": { "kind": "ios", "aim": "…" } }` becomes a setup, with notes and what it would change |
| `POST /api/onboarding/talk` | Starts a conversation with Pip, with `answers` or `text` |
| `GET /api/quartermaster` | What the bridge shows of Pip: the conversation that goes on, open proposals, and what Pip noticed |
| `POST /api/quartermaster` | Says `text` to Pip in that conversation. `fresh` begins a new one |
| `GET /api/usage?days=7` | What turns used, by program and model, in tokens and dollars. `kind` is `billed` or `estimate`; `guessed` marks a model without a known price |
| `POST /api/plans/<backend>/try` | Tries a program again whose plan had run out. `plans` in `GET /api/state` lists those |
| `GET /api/backends` | The ways to pay: `claude`, `codex`, `claude-api`, `openai-api`, with cap, dollars billed this month, fallback, and the last four characters of a key |
| `PUT /api/backends/<id>` | `{ "enabled": true, "cap": 50, "fallback": "claude-api", "standard": true }`, each optional. A key cannot be on without a cap; only the same program can take over; `standard` is what pays for Claude where nothing is chosen |
| `PUT /api/backends/<id>/key` | `{ "key": "…" }` enters or replaces a key. `DELETE` removes it. No answer holds one |
| `POST /api/bugs/details` | `{ "page", "browser", "screen", "errors" }` becomes the technical details of a bug report, as text, without paths, addresses and keys. Nothing is sent |
| `POST /api/bugs` | `{ "what": "…", "contact": "", "details": "…" }` sends a bug report to the makers of Figment, as it stands, and answers with its number |
| `GET /api/updates` | Which commit runs, and the newest release: `state` is `current`, `newer`, `own`, `none`, `off` or `unknown` |
| `PUT /api/updates` | `{ "automatic": false }` leaves new releases to you |
| `POST /api/updates/check`, `/install` | Asks the updater to look, or to install the newest release |
| `PUT /api/settings` | `{ "codex_credits": true }` lets the crew use bought ChatGPT credits. `{ "codex_full_access": true }` runs Codex without a sandbox and without questions, in every mode but `plan` |
| `GET /api/proposals/<id>` | A proposal, and what it would change today |
| `POST /api/proposals/<id>/answer` | `{ "yes": true, "note": "…" }` |

An agent takes `"backend": "codex"` to work with Codex; empty is Claude. `claude-api` and `openai-api` run the same programs on a key that is billed by token, once it is switched on. `model` and `effort` belong to the program and are cleared when it changes, unless they are valid there too. An agent with rules for tools allowed without asking, or with skills, is refused, and the message names them.

An error has a status from 400 up and `{ "error": "…" }`.

The token opens everything you can do in the interface. Do not give it to an agent.

## Templates for projects

They are in `server/onboarding.ts`: `ROLES` holds the roles, `KINDS` the kinds of project with the roles each begins with and what those have to know about it, `QUESTIONS` the questionnaire. A new kind of project is one entry in `KINDS`.

## Questionnaires elsewhere

`server/questionnaire.ts` holds the rules: which question is asked, what it begins with, what is missing. It imports nothing, so server and pages share it. `web/src/questionnaire.tsx` draws it:

```tsx
<Questions questions={form.questions} value={answers} onChange={setAnswers} />
```

Setting up a project uses it, and so do the start of a workflow and the questions Claude asks (`QuestionField`). A question can depend on an earlier answer (`when`), begin with something that follows from one (`initial`), and allow an answer of one's own (`other`). On the server, `settle` checks what came in.

## Bridge attention

Use the active project's `x-figment-project` header. Times are Unix milliseconds.

- `GET /api/tasks/:n` includes nullable `run_id` and `read_at` on each reportList entry. Match a non-null run_id to last_run to identify current evidence.
- `GET /api/attention` returns awake items, digest, the snoozed count and snoozedItems ordered by return time. Each deferred item includes key, level, kind, title, holds and until. Task cards can include unreadReports and unreadIncidents counts.
- `POST /api/attention/read` accepts `{"keys":["report:17","report:18"],"unread":false}`. Only the named reports change. A task key changes the task alone.
- `POST /api/attention/snooze` accepts a live card key and either minutes or an absolute until between five minutes and fourteen days ahead. It returns the stored key and until.
- Send that pair to `POST /api/attention/unsnooze`. A changed deadline returns 409. An expired or resolved card returns `{"restored":false}`. Refresh attention to see the current queue.

### How long did work wait for a decision?

In `GET /api/attention`, `digest.waited` is the total number of milliseconds that decisions in this project waited for you. The window starts at `digest.from`, the later of seven days ago and the last time you chose **Caught up**. An open decision continues to accumulate time, even while snoozed.

Suppose a file write and a design question both wait from 09:00 to 09:05. If those are the only waits, this is the relevant part of the response after you answer both.

```json
{
  "digest": {
    "waits": 2,
    "waited": 600000,
    "median": 300000
  }
}
```

Five minutes passed. The two sessions accumulated ten minutes of waiting between them. For a count of decisions you can act on right now, count entries in `items` with `level` equal to `decide`. The historical `waits` count includes decisions already answered.

See the [calculation](../server/attention.ts), [sample Bridge](bridge-tour.md#how-long-did-the-crew-wait) and [interactive demo](https://dabaihk.github.io/figment/#waiting).
