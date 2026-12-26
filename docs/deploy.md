# Putting it on a server

`ops/install.sh` builds the project, copies it to `/opt/figment` with its own Node, writes a systemd service and starts it. To update, get the new version, run `npm ci`, then `sudo ops/update.sh`; settings and data stay.

An update restarts the service. Jobs that agents left running in the background go on, and tasks that were under way continue in their own session afterwards. A command that a session was waiting for at that moment is cut off. `systemctl stop figment` leaves those jobs alone too; `systemctl status figment` lists them.

```bash
npm ci
sudo FIGMENT_USER=alice FIGMENT_ROOTS=/home/alice/code ops/install.sh
```

The running copy belongs to root and lies outside the folders agents work in, so an agent cannot rewrite the site that supervises it. That only holds if `FIGMENT_USER` is not root.

| Where | What |
| --- | --- |
| `/etc/figment/figment.env` | Settings, readable by root only. [The example](../ops/figment.env.example) explains each one. Restart the service after a change |
| `/var/lib/figment` | The database |
| `/var/lib/figment-worktrees` | Worktrees of agents that get one per task |
| `/var/lib/figment-projects` | Projects you add on the page, a folder each |
| `/var/lib/figment-plugins` | Skills and plugins you add or write on the page |
| `/var/lib/figment-avatars` | Pictures of the crew that you added or replaced |
| `journalctl -u figment` | The log |

Put `ANTHROPIC_API_KEY` into the settings file, or sign in with a Claude Console account from the page itself.

The key is billed per token, so it is used only where there is no login. As soon as Claude is signed in, new sessions use the login and the key is ignored; Settings says which of the two is in use. Only Claude sessions and the correction of dictation get the key. Terminals, git and other programs never see it. A session that finds a key somewhere else, such as in the settings of its folder, although there is a login, is stopped with an error.

## Projects

One installation is one fixed copy of Figment that works on any number of projects. A project is a folder with its own crew, mission, board, standing orders, reports and log. Settings, sign-in, session slots and the daily limit are shared.

The first project is the folder in `FIGMENT_DEFAULT_CWD`, or the first of `FIGMENT_ROOTS`. Add others with the project button at the top left: an empty one or a clone goes into `/var/lib/figment-projects`; a folder inside `FIGMENT_ROOTS` can be used where it is. A new project offers a small crew to begin with, or starts with a copy of another project's. Removing a project from the page keeps its folder and records; adding the same folder again brings them back.

An installation from before projects goes on as it was: all it has becomes its first project.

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
