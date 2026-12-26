# Codex

How `server/drivers/codex.ts` drives Codex, and what was measured on the way. Measured with codex-cli 0.177.3 on Linux, as root. `app-server` is marked experimental, so check this page again after an update of Codex. The driver warns in the log when another version is installed.

State: the server can do it, the page does not offer it. There is no sign-in, no crew and no price yet.

## Process and home

- One `codex app-server` per live session, started through `server/processes.ts`, about 49 MB when idle.
- Figment has its own Codex home, `FIGMENT_CODEX_HOME`, by default `<data>-codex`, mode 0700. `~/.codex` is never read, copied or changed: Codex writes to its home, and two homes with one refresh token can sign each other out.
- No key goes into the environment. Codex wrote one into a file in `shell_snapshots`.
- Types: `codex app-server generate-ts --experimental --out <dir>`. `server/drivers/codex-types/index.ts` holds the fields the driver uses, cut down by hand.

## Protocol

One JSON object per line. Requests `{id,method,params}`, answers `{id,result}` or `{id,error}`, notifications without id. Codex sends requests too, with ids of its own. Each is answered; an unknown one with an error.

| Step | Request | Notes |
|---|---|---|
| Start | `initialize`, then the notification `initialized` | `capabilities.experimentalApi: true` |
| Open | `thread/start`, `thread/resume`, `thread/fork` | `permissions` excludes `sandbox`. Resume and fork need `config` again, or the profile is missing |
| Talk | `turn/start`, `turn/steer`, `turn/interrupt` | `clientUserMessageId` comes back in the `userMessage` item. Pictures as data URLs work |
| Change | `thread/settings/update` | Works for later turns, also from one profile to another. What applies comes as `thread/settings/updated` |
| Note | `thread/inject_items` with a `message` item | Works without a turn; the next turn sees it |
| Branch | `thread/fork` with `lastTurnId` | Cuts after a whole turn, not after a message |

- `total` in `thread/tokenUsage/updated` runs over the whole thread. A turn is the difference of two totals. After a resume the base is the first figure less its `last`, if it comes within a turn. `inputTokens` includes the cached ones.
- Limits come as windows with `windowDurationMins`. They are kept in the setting `limits:codex`, one entry per length of window, and the models in `models:codex`, apart from Claude's.
- A reached limit is a turn with `status: failed` and `codexErrorInfo: usageLimitExceeded`. The driver passes on a neutral `reason`: `limit`, `signin`, `context`, `overloaded` or `sandbox`.
- Crew tools are `dynamicTools` in the namespace `crew`. They are fixed when the thread starts and survive resume and fork. A tool that is gone is answered with `success: false`. `ask_question` exists only here and opens the question card.

## The record

Codex shows a thread only while it runs, so the driver keeps a record: `<data>/codex/<id>.jsonl`, a line with folder and model, then a line per finished item with its turn. History, listing and the cut of a branch come from it. What Codex itself remembers is in its home, under the id in `threads.native_id`. Both are needed to go on.

## Limits of a session

| Mode | approvalPolicy | Profile |
|---|---|---|
| default | untrusted | `figment` (workspace) |
| acceptEdits | on-request | `figment` |
| plan | never | `figment-look` (read-only) |
| auto | on-request | `figment` |
| dontAsk | never | `figment` |

`approvalsReviewer` is always `user`. The answer to start, resume and fork, and every change of settings, is compared with what was asked for: policy, reviewer, profile, kind of sandbox, network. If anything differs, the session ends. The settings in the Codex home do not matter then.

- `default` is `untrusted` with the workspace profile, not read-only: an approved command would still run read-only and fail.
- "Always" is `acceptForSession`. It works although `availableDecisions` does not list it, and nothing is written to disk. The lasting amendments are never sent.
- A command that was let out of the sandbox can write anywhere except in `deny` paths. `read` does not hold there. The card says so.
- **Under `untrusted` the request does not say whether a command leaves the sandbox.** `reason` is only what the model wrote and may be missing; nothing else differs. The card then says that it may.
- Rules for what may go without asking (`allow`) are refused.
- The network is off, also to 127.0.0.1.

### Private folders

The list is `server/private.ts`, for both programs. For Codex:

- `deny` holds as root, and after an approved command outside the sandbox.
- **A pattern that matches a folder does not close what is in it.** The driver names each folder that is there. Naming a folder and `<folder>/**` together can stop the sandbox from starting.
- **A path that does not exist must not be named.** Codex puts an empty file in its place, on the disk itself where it can, and sessions that run side by side fail over it (`bwrap: Can't create file`, `Can't find source path`). A pattern such as `auth.jso?` stands in and works once the file appears.
- Such patterns reach six folders deep (`glob_scan_max_depth`). A new folder that matches `/etc/figment*` is closed for sessions that start after it.
- A session does not start in a private folder.

### Git

`git commit` fails under the plain workspace profile, because `.git` is read-only.

- Normal checkout: write to `.git`; read-only for `hooks`, `config`, `worktrees`, and `config.worktree`, `modules`, `info` where they exist. `hooks` and `worktrees` are made if missing, so that a session cannot bring its own.
- Worktree: write to `objects`, `refs`, `logs` and its own folder in `worktrees`; read-only for `commondir`, `gitdir` and `config.worktree` in it.
- With `extensions.worktreeConfig` on and no `config.worktree` yet, commits are off.
- Not covered: a repository whose `core.hooksPath` points into the working folder. A session can change those hooks, as a Claude session can.

### What a repository brings

`.codex/config.toml` can start programs outside of the sandbox. **Without a trust level Codex runs them and writes into its home that the folder is trusted.** The driver always sends `projects."<path>".trust_level`, for the folder, the top of the repository and the main checkout. `untrusted` keeps them from running and beats what the home says; it also leaves out `AGENTS.md`. `trustOf()` looks for `.codex/config.toml`, `hooks.json`, `hooks` and `rules` in the folder and above it up to the repository. That Claude Code was used there before does not count, nor does being a worktree of Figment.

## Tests

`test/codex.test.ts` runs the real Codex against `test/mock-openai.ts`. It is skipped with a visible line where Codex is not installed. Settings for tests only: `FIGMENT_CODEX_TEST_API` (where the stand-in listens) and `FIGMENT_TEST_ROOT` (put before the private folders of the system, so the real ones are not touched). Keep the test's folders out of `/tmp`: the sandbox may write there, and Codex does not put its helper programs there.
