# Security

## What this program can do

It runs Claude sessions, terminals and a file editor as the account it runs under. Anyone who gets past its access check can do whatever that account can. Do not run it as root unless you accept that, and do not put it behind anything weaker than the access check described in [docs/deploy.md](docs/deploy.md).

## What it checks

- It listens on 127.0.0.1 only.
- On the certificate admin hostname, a request needs a client certificate whose fingerprint is on your list and a secret header that only your Cloudflare rule adds. The server keeps the hash of that secret.
- The optional [mobile hostname](docs/mobile-api.md) uses a separate device credential. Only a trusted admin can issue a five-minute invitation. The first scan consumes it. A paired device has full control of the server account for up to 90 days, including the power to run commands. Use **Settings → Phones** to revoke a lost phone immediately. Revocation ends its API, browser and live connections. Inspect the host for commands, jobs and credentials left behind if a device was compromised.
- Cloudflare terminates TLS for Cloudflare Tunnel. Treat it as a trusted party. Keep tunnel credentials and management API tokens out of the repository and agent environment. Avoid logging authorization headers, cookies, QR codes and pairing responses.
- On the machine itself, a request needs the local token, if you opened that way in at all.
- Requests that another site starts are refused, for reading as well as for changing, because browsers send certificates along with them.
- The file browser stays inside the folders you name and hides files that usually hold keys.
- A repository can bring its own Claude settings, whose hooks run without asking. They load only after you trust the folder.
- A session cannot hand work to an agent that may do more than itself. Text from events reaches agents marked as data.

## Updates

An installation takes new releases from the `release` branch of this repository and builds and installs them as root. The service can only ask for that; it cannot choose what is installed, and never moves to something that is not a later release. Turning it off on the page stops it from installing by itself. `FIGMENT_UPDATES=off` in the settings file stops it altogether.

## What it cannot do

These checks guard against mistakes and against text that tries to give orders. They do not hold back an agent that may run any command: it has the full power of the account. It can approve its own requests, read this program's database if the account can, and spend past a budget through other means. Allow `Bash` without a pattern, or Auto mode, only for agents you would give a shell.

## Reporting a problem

Please report privately, through **Security > Report a vulnerability** on the GitHub page of this repository, and not in a public issue. Say what you did, what happened, and which version you used.
