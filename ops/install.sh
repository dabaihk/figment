#!/bin/bash
# Installs or updates Lone Voyager as a systemd service. Run it as root from a checkout where `npm ci` has run.
#
#   sudo LONEVOYAGER_USER=alice LONEVOYAGER_ROOTS=/home/alice/code ops/install.sh
#
# LONEVOYAGER_USER    the account whose Claude sessions and projects it works with (default: who called sudo)
# LONEVOYAGER_ROOTS   folders it may open (default: that account's home folder)
# LONEVOYAGER_PORT, LONEVOYAGER_HOSTNAME, LONEVOYAGER_CERTS go into the settings file the first time.
#
# Safe to run again: settings in /etc/lonevoyager and data in /var/lib/lonevoyager are kept.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
command -v systemctl >/dev/null || { echo "This installer needs systemd. Elsewhere, run 'npm start' under your own service manager." >&2; exit 1; }
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)' 2>/dev/null || { echo "Node 22.18 or later is needed on root's PATH." >&2; exit 1; }
[ -d node_modules ] || { echo "Run 'npm ci' first." >&2; exit 1; }
user=${LONEVOYAGER_USER:-${SUDO_USER:-root}}; home=$(getent passwd "$user" | cut -d: -f6); group=$(id -gn "$user")
[ -d "$home" ] || { echo "The account $user has no home folder." >&2; exit 1; }

node node_modules/typescript/bin/tsc -p .
node node_modules/vite/bin/vite.js build --logLevel warn

install -d -m 700 /etc/lonevoyager
install -d -m 700 -o "$user" -g "$group" /var/lib/lonevoyager /var/lib/lonevoyager-worktrees /var/lib/lonevoyager-avatars
f=/etc/lonevoyager/lonevoyager.env
if [ ! -e $f ]; then
  install -m 600 ops/lonevoyager.env.example $f
  set_() { v=$(printf %s "$2" | sed 's/[&|\\]/\\&/g'); sed -i "s|^$1=.*|$1=$v|" $f; }
  set_ LONEVOYAGER_ROOTS "${LONEVOYAGER_ROOTS:-$home}"; set_ LONEVOYAGER_PORT "${LONEVOYAGER_PORT:-8790}"
  set_ LONEVOYAGER_HOSTNAME "${LONEVOYAGER_HOSTNAME:-}"; set_ LONEVOYAGER_CERTS "${LONEVOYAGER_CERTS:-}"
fi
port=$(sed -n 's/^LONEVOYAGER_PORT=//p' $f)

# The running copy belongs to root and lies outside the folders agents work in, so they cannot rewrite the site that
# supervises them. It brings its own Node, so a system upgrade cannot break it.
new=/opt/lonevoyager.new; rm -rf $new; mkdir $new
cp -r server dist package.json node_modules $new/; cp "$(node -p process.execPath)" $new/node
rm -rf /opt/lonevoyager.old; [ ! -d /opt/lonevoyager ] || mv /opt/lonevoyager /opt/lonevoyager.old
mv $new /opt/lonevoyager

cat > /etc/systemd/system/lonevoyager.service <<UNIT
[Unit]
Description=Lone Voyager: web interface for Claude sessions and agents
After=network-online.target
Wants=network-online.target

[Service]
User=$user
WorkingDirectory=/opt/lonevoyager
EnvironmentFile=$f
Environment=HOME=$home USER=$user LANG=C.UTF-8 SHELL=/bin/bash PATH=$home/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ExecStart=/opt/lonevoyager/node --no-warnings server/main.ts
Restart=always
RestartSec=3
KillMode=mixed
TimeoutStopSec=15
# One session running out of memory must not take the others and the interface with it.
OOMPolicy=continue

[Install]
WantedBy=multi-user.target
UNIT
if [ -x /usr/local/bin/cloudflared ] || command -v cloudflared >/dev/null; then cat > /etc/systemd/system/lonevoyager-tunnel.service <<UNIT
[Unit]
Description=Cloudflare tunnel for Lone Voyager
After=network-online.target lonevoyager.service
Wants=network-online.target
ConditionPathExists=/etc/lonevoyager/tunnel.env

[Service]
EnvironmentFile=/etc/lonevoyager/tunnel.env
ExecStart=$(command -v cloudflared || echo /usr/local/bin/cloudflared) tunnel --no-autoupdate --metrics 127.0.0.1:0 run
DynamicUser=yes
NoNewPrivileges=yes
ProtectHome=yes
ProtectSystem=strict
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
fi
systemctl daemon-reload; systemctl enable --quiet lonevoyager
if grep -q '^LONEVOYAGER_HOSTNAME=$' $f && grep -q '^LONEVOYAGER_LOCAL_SHA256=$' $f; then ops/local-access.sh on; else systemctl restart lonevoyager; fi
for _ in $(seq 40); do [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/")" = 403 ] && { echo "Lone Voyager is up on 127.0.0.1:$port, as $user."; exit 0; }; sleep 0.25; done
journalctl -u lonevoyager -n 20 --no-pager
[ ! -d /opt/lonevoyager.old ] || echo "The previous copy is in /opt/lonevoyager.old." >&2
exit 1
