# Putting it on a server

`ops/install.sh` builds the project, copies it to `/opt/lonevoyager` with its own Node, writes a systemd service and starts it. To update, get the new version, run `npm ci`, then `sudo ops/update.sh`; settings and data stay.

```bash
npm ci
sudo LONEVOYAGER_USER=alice LONEVOYAGER_ROOTS=/home/alice/code ops/install.sh
```

The running copy belongs to root and lies outside the folders agents work in, so an agent cannot rewrite the site that supervises it. That only holds if `LONEVOYAGER_USER` is not root.

| Where | What |
| --- | --- |
| `/etc/lonevoyager/lonevoyager.env` | Settings, readable by root only. [The example](../ops/lonevoyager.env.example) explains each one. Restart the service after a change |
| `/var/lib/lonevoyager` | The database |
| `/var/lib/lonevoyager-worktrees` | Worktrees of agents that get one per task |
| `/var/lib/lonevoyager-avatars` | Pictures of the crew that you added or replaced |
| `journalctl -u lonevoyager` | The log |

Put `ANTHROPIC_API_KEY` into the settings file, or sign in with a Claude Console account from the page itself.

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
   sudo LONEVOYAGER_USER=alice LONEVOYAGER_HOSTNAME=bridge.example.com LONEVOYAGER_CERTS=<fingerprint>=alice ops/install.sh
   ```

4. Look at the plan, then apply it. The name starts to answer only after the certificate rule is in force.

   ```bash
   export CF_API_TOKEN=... CF_ZONE_ID=... CF_ACCOUNT_ID=...
   sudo -E ops/cloudflare.py plan
   sudo -E ops/cloudflare.py apply
   sudo systemctl restart lonevoyager
   sudo systemctl enable --now lonevoyager-tunnel
   ```

The script adds two firewall rules and one transform rule and leaves other rules alone. It backs up what was there to `/etc/lonevoyager/backup`. `ops/cloudflare.py remove` takes it all away.

To let another certificate in, add `fingerprint=name` to `LONEVOYAGER_CERTS`, run `apply` again and restart the service. Certificates expire; plan for the renewal.

## Removing it

`sudo ops/uninstall.sh` removes the service and the program, and keeps settings and data.
