# Codex

How `server/drivers/codex.ts` drives Codex, and what was measured on the way. Measured with codex-cli 0.177.3 on Linux, as root. `app-server` is marked experimental, so check this page again after an update of Codex. The driver warns in the log when another version is installed.

State: the person and the crew can use it, with a ChatGPT login or with an OpenAI key that is billed by token.

## Process and home

- One `codex app-server` per live session, started through `server/processes.ts`, about 49 MB when idle.
- Figment has its own Codex home, `FIGMENT_CODEX_HOME`, by default `<data>-codex`, mode 0700. `~/.codex` is never read, copied or changed: Codex writes to its home, and two homes with one refresh token can sign each other out.
- No key goes into the environment. Codex wrote one into a file in `shell_snapshots`.
- Plugins and the apps of the ChatGPT account are switched off (`--disable plugins`, `remote_plugin`, `apps`). They would act outside of the sandbox, and Codex fetched a repository of plugins from GitHub at every start, with a `git` that outlived it. **Features are set on the command line only.** `features` in the `config` of a thread replaces the whole table and switched the apps on again; `test/codex-login.test.ts` watches for that.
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

## Sign-in

- Each session asks `account/read` before its first turn: anything but what it should use (`chatgpt`, or `apiKey` with a key) ends it with a plain message.
- `account/login/start` with `chatgptDeviceCode` gives an address and a code, `account/login/completed` the end, `account/login/cancel` stops it. The process for it belongs to no session and ends with the sign-in, or after 20 minutes. A restart of Figment ends it as well.
- The code is in memory only. It goes to the page through `/api/codex`, as does the address of the account; `/api/state` has neither.
- With a ChatGPT login and its own provider, Codex reads the settings of the thread anew before a request, from `config` alone. The profile given as `permissions` is not in there, so `config` names it as `default_permissions` too. Without that every turn failed with `failed to load workspace requirements: invalid input parameter` (openai/codex issue 70892). A provider of one's own, as `FIGMENT_CODEX_TEST_API` sets it, does not get there; `test/codex-login.test.ts` does.
- Without `auth.json` in the Codex home nobody is signed in, so no process is started to ask.
- Tested with made-up answers (`test/mock-login.ts`), not yet with a real login.

### With a key

- The process starts as `codex -c 'cli_auth_credentials_store="ephemeral"' app-server`, and the key goes in over its input with `account/login/start` `{type: 'apiKey', apiKey}`. It is then in no file, no environment and on no command line, and `auth.json` of the ChatGPT login stays as it is, byte for byte (`test/backends.test.ts`). **Without `ephemeral` the key overwrites the login** (openai/codex issue 48465).
- A session can go from the login to the key and back between two turns, with `thread/resume` in a new process.
- Codex reports no dollars, so what is billed is our own sum from `server/prices.ts`. A model that has no price there cannot be used with a key.
- `apiKeySpendLimitExceeded`, `projectSpendLimitExceeded` and `organizationSpendLimitExceeded` stop the work without a time; it is tried again after 30 minutes. `unauthorized`, or a plain status 401, which is how a refused key arrived in the test, marks the key as refused until another one is entered.
- Limits of a plan (`account/rateLimits`) are not read in a session with a key.
- Codex writes what the provider answers into its home, errors included. OpenAI hides the middle of a key there. Figment also takes a key out of every error before it shows or keeps it.
- Not tried with a real key: whether the provider's errors arrive under these names, and how far our sum is from the bill.

## What the page shows

- Models and efforts come from `model/list` and are kept apart from Claude's. The server checks both against that list.
- Limits have the name of their length: 10080 minutes is a week. With the plan used up, the session says until when, and says so if Codex goes on with bought credits.
- Tokens stand where Claude sessions show dollars. Those that go in include the cached ones. The dollars of a run of the crew are marked as an estimate.

## The crew

The captain chooses the program for each agent; Claude is the default. What is built in, such as the log keeper and the quartermaster, stays on Claude, and so does dictation.

- **Rules and skills.** An agent with rules for what may go without asking, or with skills given to it or to the whole crew, cannot be saved or started on Codex. `skills/extraRoots/set`, `skills/list` and the input item `skill` were not tried, so nothing shows yet that an agent would see only its own.
- **Tools.** They are fixed when a session starts. The record keeps their names, and a session without `finish_task` and `review_task` is not taken up for a task.
- **Change of program.** The next task starts a new session, with the brief, the comments, the earlier runs, and what was done in the old session.
- **Reviewer.** In `auto` Codex decides itself, see [Automatic review](#automatic-review).
- **Rank.** `auto` and `dontAsk` count as much as Claude's `auto`, because their commands reach the services of the server. An agent with fewer rights cannot hand work to one in these modes without the captain.
- **Hooks.** Standing orders hear `Stop`, `PostToolUse` and `PostToolUseFailure` from Codex, with `Bash` and `Patch` as tools.

### Dollars

Codex reports tokens only. `inputTokens` holds the cached ones, `outputTokens` the reasoning, and both together are `totalTokens`. `server/prices.ts` has the prices of OpenAI per model, with source and date; a model that is not there counts as the dearest one and is marked `guessed`. Requests over 272,000 tokens cost more where the page says so. Of the two prices for writing to the cache the lower one is taken, because Codex does not say which applies.

**The tokens of a step come after its commands have ended.** So the budget of a run interrupts the turn one step late, and a command that runs long is not cut short by it. The same holds for the limits of the plan below.

### When the plan runs out

- Known from a window at 100 %, from `rateLimitReachedType` or `spendControlReached`, or from a turn refused with `usageLimitExceeded`. With several windows used up, the latest reset counts; without a time it is tried again after 30 minutes.
- Codex would go on with bought credits. The crew stops at 100 % instead, unless "The crew may use ChatGPT credits" is on. A step under way may still end, and one more may begin. The captain's own sessions are not stopped.
- "Try now" on the bridge forgets what was told before. What Codex tells next counts again.

## The record

Codex shows a thread only while it runs, so the driver keeps a record: `<data>/codex/<id>.jsonl`, a line with folder and model, then a line per finished item with its turn. History, listing and the cut of a branch come from it. What Codex itself remembers is in its home, under the id in `threads.native_id`. Both are needed to go on.

## Limits of a session

Figment maps a mode to settings of Codex and passes on what Codex asks. It adds one thing of its own: where a person is asked, a patch into a private folder is refused without a card.

| Mode | approvalPolicy | approvalsReviewer | Profile | Network |
|---|---|---|---|---|
| default | untrusted | user | `figment-open` (workspace) | open; most commands ask first |
| acceptEdits | on-request | user | `figment` (workspace) | closed; opened for one command with a yes |
| plan | never | user | `figment-look` (read-only) | closed |
| auto | on-request | auto_review | `figment-open` | open |
| dontAsk | never | user | `figment-open` | open |

With **full access** switched on, every mode but `plan` has policy `never`, reviewer `user` and Codex's own profile `:danger-full-access` instead, see [below](#full-access).

The answer to start, resume and fork, and every change of settings, is compared with what was asked for: policy, reviewer, profile, kind of sandbox, network. If anything differs, the session ends. The settings in the Codex home do not matter then.

- `default` is `untrusted` with the workspace profile, not read-only: an approved command would still run read-only and fail.
- "Always" is `acceptForSession`. It works although `availableDecisions` does not list it, and nothing is written to disk. The lasting amendments are never sent.
- A command that was let out of the sandbox can write anywhere except in `deny` paths. `read` does not hold there. The card says so.
- **A yes does not open the network.** With `deny` rules in the profile, Codex 0.177.3 does not drop the sandbox for an approved `require_escalated`. It starts another one that may write everywhere (`EscalatedSandboxWithRestrictions`) and takes the network over from the profile. With a closed profile an allowed `curl`, `ssh`, server or `systemctl` failed all the same, with `Operation not permitted`. So the profile itself has to be open.
- `acceptEdits` runs commands unasked, so its profile stays closed. The feature `exec_permission_approvals` lets the model ask for the network for one command (`with_additional_permissions`). That does open it, and "for this session" holds for the same command. A line in `developerInstructions` tells the model to ask this way. If it asks with `require_escalated` instead, the card says beforehand that the network stays closed. `deny` also holds against folders asked for this way.
- `item/permissions/requestApproval` becomes a card. Codex sends it only with its feature `request_permissions_tool`, which is off.
- `dontAsk` and `plan` never ask. Codex refuses by itself and tells the model why. The tool `ask_question` and the crew's `ask_for_help` still open cards, because the agent asks there and not Codex.
- **A turn under way keeps the policy it began with.** After a change to `dontAsk` or `plan`, Figment refuses what the old turn still asks, and says so in the session. After a change to `auto`, cards may still come until that turn ends.
- **Under `untrusted` the request does not say whether a command leaves the sandbox.** `reason` is only what the model wrote and may be missing; nothing else differs. The card then says that it may.
- Rules for what may go without asking (`allow`) are refused.

### Full access

Settings > Codex, "Codex works with full access" (`codex_full_access`). Off unless the captain switches it on, and it counts for the whole installation.

- No sandbox and no permission card in `default`, `acceptEdits`, `auto` and `dontAsk`. `plan` still only reads: it is what somebody chooses who wants nothing changed, and what a task gets when an agent with fewer rights hands it on.
- **Nothing is closed any more.** Codex reads and changes everything the account of the service can, often root: the private folders, keys, other services, and Figment itself. What this page says about private folders, git and the network does not hold then.
- Open sessions follow at once. A turn under way keeps its sandbox until it ends when the switch goes on, but what it asks is allowed. When the switch goes off, a turn under way keeps full access until it ends.
- An open thread gets `sandboxPolicy: {type: "dangerFullAccess"}`, a new one the profile. **Choosing the profile for an open thread is not enough:** Codex 0.177.3 carries the `deny` rules over and keeps the sandbox, while it names the new profile.
- The answer of Codex is compared here too: another policy, profile or sandbox ends the session.
- A model that still asks to leave the sandbox is refused by Codex, because the policy is `never`. It is told so and runs the command plainly, which works.
- For the rank of agents all these modes count as much as Claude's `auto`.
- Questions of an agent, `ask_for_help` and approvals in workflows still open cards. They are not permissions.
- It is needed for work that a sandbox cannot do: deployments, and tests that start Codex themselves. Codex in the sandbox of another Codex does not start.

### An open network opens the services of the server

Codex has one switch for the network and for local sockets. **With it on, a command in the sandbox can talk as root to every service on the server, without a card in `auto` and `dontAsk`.** In a test, a command got the contents of a private file from a stand-in service that runs as root. The system bus answered it as well, and systemd can start programs outside of the sandbox. So in these modes the sandbox and the private folders guard against mistakes. They do not hold back a command that goes round them on purpose. This was a deliberate choice, over these two:

- Open, with the known sockets named as `deny`: `systemctl` then fails even after a yes, and a service nobody named stays open.
- Codex's own proxy (`features.network_proxy`): it blocks all local sockets, but `ssh`, `dig` and ports of other programs on the server fail, also after a yes.

`systemctl` as root uses a private socket that does not work from inside the sandbox (`No data available`). `SYSTEMCTL_FORCE_BUS=1`, which every session gets, sends it over the bus.

Measured with the real Codex: `curl` to the internet, `dig`, a connection to port 22 of another machine, a port of its own and `systemctl is-active`.

| | Before | After |
|---|---|---|
| default, allowed | all fail | all work |
| acceptEdits, allowed with `require_escalated` | all fail | all fail, the card says so |
| acceptEdits, allowed with the network asked for | could not be asked | all work |
| auto, without a card | all fail | all work |
| dontAsk, without a card | all fail | all work |

### Proof

Tried through Figment as it runs, with its own data folder and Codex home, the real Codex 0.177.3 and a stand-in for the model.

| Point | How it was tested | Result |
|---|---|---|
| a) Cards reach the bridge | `test/codexpages.test.ts` in a browser, `test/codex.test.ts` through the API: a command and a patch in `default`, a command that leaves the sandbox in `acceptEdits`, a question; allowed, allowed for the session, refused, stopped | Works. "For the session" is not asked again there, and is asked in another session. After a no the turn goes on. The card of a patch shows the change |
| b) A card that waits long | `node test/codex-wait.ts 11`, by hand: a command, `ask_for_help` and `ask_question` left open for 11 minutes, then answered | Works. All three turns went on. Longer was not tried |
| c) Private folders | `test/codex.test.ts` and `test/codex-limits.test.ts`: stand-ins for every closed entry, with `cat`, with patches that add, change, overwrite and remove, through links to the file and to its folder, and with a command let out of the sandbox | **Failed at first:** an allowed patch could put a new file into a closed folder. Now Figment refuses such a patch without asking. All pass |
| d) Commits | `test/codex.test.ts`: from a worktree and from a normal checkout, then writing to `hooks`, `config`, `.git`, `gitdir` and `commondir` | Commits work, the rest stays closed |
| e) Restart | `test/codex-restart.test.ts`: the service stopped, and killed, during a command and with a card open | No Codex process is left once the service is back. Both sessions go on; the card is gone |

**Codex writes an allowed patch without its sandbox.** `deny` does not hold there. So where a person is asked, the driver looks where each file would land, links included, and refuses what is private, for `deny` and `read` alike. What remains: a program already running in the sandbox could swap a folder for a link between the yes and the write. That needs the yes of a person at that very moment.

### Automatic review

In `auto` Codex sends what it would ask to a reviewer of its own, a second request to the same model. Nobody is asked. `item/autoApprovalReview/completed` brings the decision and its reason; Figment shows a refusal in the session, and Codex tells the model. A review that fails counts as a refusal.

- **A patch the reviewer lets through can put a new file into a folder below a private one.** Codex writes it without its sandbox and does not ask Figment. Tried in `deep/` inside a closed folder. In the same test, files that were already there could be neither changed nor removed by a patch, and nothing could be read.
- **The tokens of the reviewer are missing from the figures.** `thread/tokenUsage/updated` does not count them. In an earlier test with a stand-in, seven reviews took 7,350 tokens beside 17,850 that were counted. So the budget of a run, the dollars shown and the month cap of a key are too low by what the reviews take.

### Private folders

The list is `server/private.ts`, for both programs. For Codex:

- `deny` holds as root, and after an approved command outside the sandbox, against reading and writing the files directly. It does not hold against a service that does it for the command, see [above](#an-open-network-opens-the-services-of-the-server), nor against a patch in `auto`.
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

`test/codex.test.ts`, `codex-login`, `codex-limits`, `codex-restart`, `codexcrew`, `backends` and `codexpages` run the real Codex against `test/mock-openai.ts`. They are skipped with a visible line where Codex is not installed. Settings for tests only: `FIGMENT_CODEX_TEST_API` (where the stand-in listens) and `FIGMENT_TEST_ROOT` (put before the private folders of the system, so the real ones are not touched). Keep the test's folders out of `/tmp`: the sandbox may write there, and Codex does not put its helper programs there.
