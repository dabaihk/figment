# Putting it on a server

`ops/install.sh` builds the project, copies it to `/opt/figment` with its own Node, writes a systemd service and starts it. New releases install themselves ([Updates](#updates)). To update by hand, get the new version, run `npm ci`, then `sudo ops/update.sh`; settings and data stay.

An update restarts the service. Jobs that agents left running in the background go on, and tasks that were under way continue in their own session afterwards. A command that a session was waiting for at that moment is cut off. `systemctl stop figment` leaves those jobs alone too; `systemctl status figment` lists them.

```bash
npm ci
sudo FIGMENT_USER=alice FIGMENT_ROOTS=/home/alice/code ops/install.sh
```

The running copy belongs to root and lies outside the folders agents work in, so an agent cannot rewrite the site that supervises it. That only holds if `FIGMENT_USER` is not root.

| Where | What |
| --- | --- |
| `/etc/figment/figment.env` | Settings, readable by root only. [The example](../ops/figment.env.example) explains each one. Restart the service after a change |
| `/opt/figment-updates` | The source of the newest release, and what the last look for it found |
| `/var/lib/figment` | The database |
| `/var/lib/figment-worktrees` | Worktrees of agents that get one per task |
| `/var/lib/figment-projects` | Projects you add on the page, a folder each |
| `/var/lib/figment-plugins` | Skills and plugins you add or write on the page |
| `/var/lib/figment-avatars` | Pictures of the crew that you added or replaced |
| `journalctl -u figment` | The log |

The first choice is an API key of Anthropic, entered in the page under Settings, "What pays for the work". Give it a month cap, switch it on, and let it be used by default. The other ways are `ANTHROPIC_API_KEY` in the settings file, or signing in with a Claude Console account from the page. All of them are billed by token. An OpenAI key, for sessions with Codex, is entered in the same place.

**How safe a key is.** A key from the page is kept in `keys.json` in the data folder, readable by the service's account only (mode 0600). The database, the log and the pages never hold it; Settings shows its last four characters. The file tools of Claude and the sandbox of Codex keep sessions out of that folder, but not with full access for Codex switched on. But a session that may run any command as the service's account, which is often root, can read the file, and the Anthropic key is also in the environment of the Claude processes that use it, and of the commands they start. **The guard you can depend on is a spending limit at the provider:** [Anthropic](https://platform.claude.com/settings/limits), [OpenAI](https://platform.openai.com/settings/organization/limits). Use a key made for this server alone, so that you can withdraw it.

**The month cap** counts what Figment itself was billed: for Claude the figure Claude Code reports, for Codex its tokens at OpenAI's prices. It is our own sum and not the bill. Several sessions without a budget that work at once can pass it a little, because Claude reports its cost only at the end of a turn. Backups of the data folder hold the keys as well.

The key of the settings file is billed per token, so it is used only where there is no login, or where you choose the Anthropic key in the page and have entered no other. It has no cap until you set one under Settings. As soon as Claude is signed in, new sessions use the login and the key is ignored; Settings says which of the two is in use. Only Claude sessions and the correction of dictation get the key. Terminals, git and other programs never see it. A session that finds a key somewhere else, such as in the settings of its folder, although there is a login, is stopped with an error.

## Updates

Releases are the branch `release` of the repository. `main` holds finished work that is still being tried; `release` moves forward to it once it has proved itself. Clone that branch to begin with a release: `git clone -b release <repository>`.

Every six hours the installation looks at that branch. If it is newer, it pulls, builds and installs it, then restarts. It does so when no session is at work and no terminal is open, or after a day at the latest. **Settings > Updates** shows what is new, installs it at once, or turns the automatic part off; then a line at the top of the page says when a release is out.

- Only a copy of a commit that the release contains is replaced. One with changes of its own, or ahead of the release, is left alone. So is one that was installed from something other than a git checkout.
- If a release cannot be built, the running copy is not touched, and it tries again a day later. If the new version does not answer, the copy from before comes back, and that release is not tried again by itself. The database is not taken back.
- A release branch that was rewritten is not followed.
- It needs git, and npm when you run the installer. An installation from before this feature has to be updated by hand once.

The service may not touch its own program, so root does the work: `figment-updater.timer` looks, `figment-updater.path` notices when the page asks, and `journalctl -u figment-updater` tells what happened. All the page can say is "look" or "install the release"; what that is comes from the repository alone. This means that whoever can write to its `release` branch can run programs as root on your server. If you do not want that, set `FIGMENT_UPDATES=off` in the settings file. It can also name another repository, such as your own fork.

## Projects

One installation is one fixed copy of Figment that works on any number of projects. A project is a folder with its own crew, mission, board, standing orders, reports and log. Settings, sign-in, session slots and the daily limit are shared.

The first project is the folder in `FIGMENT_DEFAULT_CWD`, or the first of `FIGMENT_ROOTS`. Add others with the project button at the top left: an empty one or a clone goes into `/var/lib/figment-projects`; a folder inside `FIGMENT_ROOTS` can be used where it is. A new project offers a small crew to begin with, or starts with a copy of another project's. Removing a project from the page keeps its folder and records; adding the same folder again brings them back.

An installation from before projects goes on as it was: all it has becomes its first project.

## iOS remote control

Follow [Pair an iPhone](mobile-tunnel.md) to use an outbound tunnel with a separate mobile hostname. Pairing is off by default. The `FIGMENT_MOBILE_ORIGIN` setting and the [mobile API](mobile-api.md) are independent of the administrator's certificate settings.

## Through SSH

Without a host name the installer opens local access and prints a token once. From your own computer:

```bash
ssh -N -L 8790:127.0.0.1:8790 your-server
```

Then open `http://localhost:8790/local`. `sudo ops/local-access.sh on` makes a new token, `off` closes this way in.

## On the web, behind Cloudflare client certificates

A tunnel brings visitors in, so no port is opened. Cloudflare turns away everyone without a certificate on your list, and the server checks the certificate's fingerprint again.

1. In the Cloudflare dashboard, open your zone, then **SSL/TLS > Client Certificates**, and create a certificate. Install it, with its key, in your browser or system keychain. Note its SHA-256 fingerprint.
2. Make an API token with: Zone > SSL and Certificates > Edit, Zone > DNS > Edit, Zone > Zone WAF > Edit, Zone > Transform Rules > Edit, and Account > Cloudflare Tunnel > Edit.
3. Install [cloudflared](https://github.com/cloudflare/cloudflared/releases), then run the installer with both values. If it is already installed, edit the settings file instead.

   ```bash
   sudo FIGMENT_USER=alice FIGMENT_HOSTNAME=bridge.example.com FIGMENT_CERTS=<fingerprint>=alice ops/install.sh
   ```

4. Look at the plan, then apply it. The name starts to answer only after the certificate rule is in force.

   ```bash
   export CF_API_TOKEN=...
   sudo -E ops/cloudflare.py plan
   sudo -E ops/cloudflare.py apply
   ```

The script adds two firewall rules and one transform rule and leaves other rules alone. It backs up what was there to `/etc/figment/backup`. `ops/cloudflare.py remove` takes it all away.

To let another certificate in, add `fingerprint=name` to `FIGMENT_CERTS`, run `apply` again and restart the service. Certificates expire; plan for the renewal.

## Figment²: Figment that builds Figment

A second installation beside the first, with its own folder, settings, data, service, port and address. Its crew works on Figment, and what they break is only theirs.

```bash
git worktree add ../figment2 -b dev && cd ../figment2 && npm ci
echo figment2 > .instance        # which installation this folder belongs to
sudo FIGMENT_USER=$USER FIGMENT_ROOTS=$PWD FIGMENT_PORT=8792 FIGMENT_TITLE=Figment² FIGMENT_SESSIONS=roots ops/install.sh
```

After a change, `sudo ops/update.sh` in that folder puts it on the second site only. When it is good, merge `dev` into `main` in the first folder and run `ops/update.sh` there.

It runs a copy in `/opt/figment2`, so a session on it can change the source without cutting the branch it sits on. Both use the same Claude account.

## From before the name Figment

An installation named `lonevoyager` goes on as it is: same folders, same settings, same Cloudflare rules. Put its name into the folder you update from: `echo lonevoyager > .instance`.

## Removing it

`sudo ops/uninstall.sh` removes the service and the program, and keeps settings and data.
