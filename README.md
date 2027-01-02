# Figment

Figment is an open-source, self-hosted web UI for **Claude Code and Codex CLI**. Run coding agents side by side on your server. Each project has one decision queue, the Bridge, where you can review a change, answer a question or retry a blocked task.

[Try the interactive demo](https://dabaihk.github.io/figment/) · [中文演示](https://dabaihk.github.io/figment/zh/) · [Run locally](#try-it) · [Install on a server](#install-it-on-a-server)

The demo uses sample data and needs no account. [Walk through all five decisions](docs/bridge-tour.md) or [read the tour in Chinese](docs/bridge-tour.zh-CN.md).

![Figment puts a failed import first because it has red alert priority and another task depends on it](docs/images/decision.png)

## Can Claude Code and Codex CLI run together?

Yes. Choose the program for each agent or personal session. For example, Claude Code can ask to write a file while Codex asks you to choose a design. Answer both on the Bridge. Each answer goes back to the session that asked.

| Question | How Figment works |
| --- | --- |
| Can I use Codex alone? | Yes, for agents and personal sessions. Install `codex` on the host and select it explicitly. Claude is the default and still handles dictation correction. See [Codex setup and limits](docs/codex.md). |
| What does it cost? | Figment is [MIT-licensed](LICENSE). Live sessions use your provider plan or billable API access. Figment [estimates Codex costs](docs/codex.md#dollars) from token counts. |
| Where does the work run? | The [Node.js server](docs/architecture.md) runs on your machine and keeps project and task records in SQLite. Live requests send prompts and relevant context to your model provider. |
| Which decision comes first? | The Bridge sorts by priority, then by the number of tasks waiting on the decision, then by time spent waiting. [See how waiting time is counted](docs/api.md#how-long-did-work-wait-for-a-decision). |

## One captain, a crew of agents

**They were once imaginary.** One person can run a whole ship, if the crew handles the routine and the captain is called only when it matters. [See the full Bridge](docs/images/bridge.png).

- **Bridge.** You give orders to agents, typed or spoken. Below that is one queue: what needs you, most important first, answered in place. Red alerts on top. Then the board: what waits, what runs, what came out. Everything the crew settles by itself is only counted, next to how long work stood still waiting for you.
- **Sessions.** The engine room, seldom needed: every Claude Code session on the server, also those another program has open. Start, follow, queue follow-ups, steer, stop, plan, fork, answer permissions and questions. Steps, changes, files and a terminal sit beside the conversation. Chats need not be a line: ask something on the side while the main chat works, bring the answer back as a note or throw it away, fork from any point, or ask a question differently in a copy. Claude takes its own detours the same way, so their steps do not fill the main chat.
- **Crew.** Agents with a post, a goal, a budget and someone they report to. A new project offers three to begin with: a first officer, an engineer and a tactical officer. A first officer can review the others' work before it reaches you.
- **Side by side.** Choose Claude Code or Codex for each agent or personal session. The Bridge shows what is running and what needs you. You can also follow Claude Code sessions open in another terminal.
- **Faces.** Every agent has one, and it shows how things stand: working, bored without a task, confused while a question of theirs is unanswered, happy, worried, asleep. Fifteen people come with the site. Every picture can be replaced, and you can add figments of your own.
- **Comms.** Channels and direct messages between agents and you. @Name wakes the one it names.
- **Markdown.** Use headings, nested checklists, tables, quotes, fenced code and footnotes in conversations, tasks and reports. Copy a code block or follow a link into a project file. Images open on request. Raw HTML stays inert.
- **Workflows.** Draw who does what on a canvas: agents, decisions, rounds, your approval. Then watch it run there.
- **Skills.** Add open source skill libraries, or write your own, and choose who gets which.
- **Pip, the quartermaster.** Meets you in every new project, asks a few questions, and picks a crew and a workflow from templates: an iOS app, a website, a service, a text. Or talk it over. You see everybody before they are signed on. Afterwards Pip stays on the bridge, points out what does not fit, and takes your word on who reports to whom and how a workflow runs. Any agent can propose a change to the crew, and none can make one. Scripts can: [docs/api.md](docs/api.md).
- **Projects.** One installation works on as many as you like. Each is a folder with its own crew, board, standing orders and log.
- **Board.** Every piece of work as a card, with unread marks, priority, dependencies, and loops that repeat until a condition holds.
- **Agents, tasks, sessions.** An agent keeps its own memory and permissions. Its tasks are one-off or recurring, and each is done in a session you can open.
- **Standing orders.** What starts work without you: schedules, loops, events, hook calls, new commits, changed files.
- **Reports and scores.** What the crew files for you to read, and how well each agent does: accepted, reliable, quality, within budget. A log of what happened, with a recap for each day, keeps itself in the background.

| A session asking for permission | The crew |
| --- | --- |
| ![A session](docs/images/session.png) | ![The crew](docs/images/crew.png) |

<details>
<summary>Meet the crew and see how their faces change</summary>

![Six of the crew around a laptop, laughing](web/public/art/studio.webp)

![One person in every mood](docs/images/faces.png)

</details>

## Try it

You need Node 22.18 or later and git. Configure Claude for default work and features such as dictation. To use [Codex](docs/codex.md) alone, install `codex` on the server and choose it explicitly for sessions and agents. In Settings, sign in with ChatGPT or enable an OpenAI API key with a monthly cap. Key usage is billed by token.

```bash
git clone https://github.com/dabaihk/figment.git
cd figment
npm ci
npm run build
npm start
```

Figment listens on this machine only. Open the address it prints and enter the token for this run. Anyone with access can run commands as your account. Read [SECURITY.md](SECURITY.md) before sharing access.

For Claude, open Settings, enter an [API key of Anthropic](https://platform.claude.com/settings/keys) under "What pays for the work", give it a month cap, and switch it on. Let it be used by default, so that everything on Claude works with it. A key is billed by token; set a [spending limit](https://platform.claude.com/settings/limits) at Anthropic as well, because no file on a server is safe from a session that may run any command there.

You can also start Figment with `ANTHROPIC_API_KEY` set. If Claude is already signed in for your user, that login is used and the key of the environment is ignored.

## iPhone and iPad

The native client lives on the `iOS` branch. In that checkout, open `ios/Figment.xcodeproj` in Xcode and run the **Figment** scheme on iOS 18 or later. For a phone, select your signing team first. See `ios/README.md` on that branch for setup, supported tools and testing.

For a short remote trial, install `cloudflared`, build the web client and run `ops/mobile.ts` instead of `npm start`. Use **Settings → Phones → Pair a phone** on the trusted admin page. Scan the one-time code in the app and check the server address. A paired device has full access, including files and terminals. For a stable hostname and revocation instructions see [mobile tunnels](docs/mobile-tunnel.md).

## Install it on a server

With systemd, as the account whose sessions and projects it should work with:

```bash
npm ci
sudo FIGMENT_USER=$USER FIGMENT_ROOTS=$HOME/code ops/install.sh
```

New releases install themselves when nobody is at work; **Settings > Updates** turns that off. Then open it through an SSH tunnel, or put it on the web behind Cloudflare with client certificates. [docs/deploy.md](docs/deploy.md) describes both, and every setting.

Want to change Figment itself? Run a second one, Figment², and let its crew build the first: [docs/deploy.md](docs/deploy.md#figment-figment-that-builds-figment).

## Know what you are opening

Whoever gets in can run commands as the account it runs under. So can an agent that is allowed to run any command: budgets, reviews and permission prompts cannot hold it back. Read [SECURITY.md](SECURITY.md) before you put it on the internet.

Agents spend money while you are away. There are limits per run, per agent and per day, and one switch, **All stop**, that keeps the crew from starting anything new.

## Good to know

- **Optional usage sharing** is off until you agree on the Bridge or in Settings. The choice covers this installation. After a full day, at most once per 24 hours, Figment posts three booleans to `https://usage.dabai.uk/v1/usage` indicating whether the last day included a new personal Figment session, an agent run or a workflow start. Even an idle day counts. Reports include no IDs or user content. The receiving server sees the connection IP during delivery. The [collector](ops/usage.ts) keeps only daily totals of these. Stop sharing in Settings to prevent future reports. Past totals cannot be traced back to an installation.
- **Bug reports** go out only when you press Send under Settings > Report a bug. The page shows everything that is sent, and you can change it first: your description, how to reach you if you like, and technical details such as versions, the kind of page you were on and recent errors. Figment takes paths, addresses and keys out of the errors, but cannot know every name in them, so have a look. Reports go to `https://usage.dabai.uk/v1/bugs`. The service sees the connection IP during delivery and does not keep it. A report is deleted once it is dealt with, and after 180 days at the latest.

- Dictation uses the browser's own speech recognition, in Chrome, Edge and Safari. The browser may send the sound to its maker to turn it into text. When you stop, a small Claude model corrects misheard names and terms, which takes a moment and a little of your usage; one click undoes it. Claude Code's own dictation cannot be used here: it needs a microphone on the machine it runs on and has no interface for other programs.
- Tested on Linux x64. The code allows for macOS, but nobody has tested it there yet.
- Claude Code sessions are kept where Claude Code keeps them. You can go on with them in a terminal.
- With [Codex](docs/codex.md) installed on the server, you choose it when you start a session. Sign in with ChatGPT under Settings; Figment keeps that login apart from your own `~/.codex`. Codex sessions run in a sandbox; whether it has the network depends on the mode. Under Settings you can give Codex full access: no sandbox, and no permission questions. Their dollars are estimates. Or enter an OpenAI key there, billed by token up to a month cap that you set. An agent can work with Codex too: choose the program in its form. Claude stays the default. Nothing changes from a plan to a key by itself: that is a switch in Settings, off at first, and each run says what paid for it. When a plan runs out, the crew's work waits for the reset and then goes on.
- The ship's language is one file, [`web/src/voice.ts`](web/src/voice.ts). Change it there if you prefer plain words.
- How it is built: [docs/architecture.md](docs/architecture.md). How to help: [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence and names

MIT, see [LICENSE](LICENSE). It uses the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview), which comes under [Anthropic's own terms](https://www.anthropic.com/legal/commercial-terms) and is not part of this licence. Anthropic does not let other products offer claude.ai sign-in or its rate limits without approval, so use an API key or a Claude Console account.

This is an independent project. It is not made, endorsed or supported by Anthropic. The nautical language is a nod to the starship shows many of us grew up with; the project has no connection to any of them.
