#!/bin/bash
# Installs or updates Figment as a systemd service. Run it as root from a checkout where `npm ci` has run.
#
#   sudo FIGMENT_USER=alice FIGMENT_ROOTS=/home/alice/code ops/install.sh
#
# FIGMENT_USER    the account whose Claude sessions and projects it works with (default: who called sudo)
# FIGMENT_ROOTS   folders it may open (default: that account's home folder)
# FIGMENT_PORT, FIGMENT_HOSTNAME, FIGMENT_CERTS, FIGMENT_TITLE go into the settings file the first time.
# FIGMENT_NAME    another installation beside the first, for example figment2 (docs/deploy.md)
#
# Safe to run again: settings in /etc and data in /var/lib are kept.
set -euo pipefail
cd "$(dirname "$0")/.."; . ops/name.sh
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
command -v systemctl >/dev/null || { echo "This installer needs systemd. Elsewhere, run 'npm start' under your own service manager." >&2; exit 1; }
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)' 2>/dev/null || { echo "Node 22.18 or later is needed on root's PATH." >&2; exit 1; }
exec 9>"/run/$name-install.lock"; flock 9 # one installation at a time: by hand, or by the updater
[ -d node_modules ] || { echo "Run 'npm ci' first." >&2; exit 1; }
user=${FIGMENT_USER:-${SUDO_USER:-root}}; home=$(getent passwd "$user" | cut -d: -f6); group=$(id -gn "$user")
[ -d "$home" ] || { echo "The account $user has no home folder." >&2; exit 1; }

node node_modules/typescript/bin/tsc -p .
node node_modules/vite/bin/vite.js build --logLevel warn

install -d -m 700 /etc/$name
install -d -m 700 -o "$user" -g "$group" /var/lib/$name /var/lib/$name-worktrees /var/lib/$name-projects /var/lib/$name-plugins /var/lib/$name-avatars
if [ ! -e $f ]; then
  install -m 600 /dev/null $f; sed "s|/var/lib/figment|/var/lib/$name|; s|/etc/figment/figment.env|$f|" ops/figment.env.example > $f
  set_() { v=$(printf %s "$2" | sed 's/[&|\\]/\\&/g'); sed -i "s|^$1=.*|$1=$v|" $f; }
  set_ FIGMENT_ROOTS "${FIGMENT_ROOTS:-$home}"; set_ FIGMENT_PORT "${FIGMENT_PORT:-8790}"
  set_ FIGMENT_HOSTNAME "${FIGMENT_HOSTNAME:-}"; set_ FIGMENT_CERTS "${FIGMENT_CERTS:-}"; set_ FIGMENT_TITLE "${FIGMENT_TITLE:-Figment}"
  set_ FIGMENT_MOBILE_ORIGIN "${FIGMENT_MOBILE_ORIGIN:-}"
  for k in KEEP_FREE_MB DEFAULT_CWD SESSIONS; do v=FIGMENT_$k; [ -z "${!v:-}" ] || set_ $v "${!v}"; done
fi
port=$(sed -n "s/^${p}_PORT=//p" $f)

# The running copy belongs to root and lies outside the folders agents work in, so they cannot rewrite the site that
# supervises them. It brings its own Node, so a system upgrade cannot break it.
new=/opt/$name.new; rm -rf $new; mkdir $new
# Only server sources belong in the installation. Leave local provisioning secrets such as server/.env behind.
mkdir "$new/server"
cp -r server/*.ts server/drivers "$new/server/"
cp -r dist ops package.json node_modules $new/; cp "$(node -p process.execPath)" $new/node
# Which commit this is, so that the updater knows what is newer. Empty when this folder is not a checkout, or holds changes that are not committed.
g() { git -c safe.directory='*' -c core.fsmonitor=false "$@" 2>/dev/null; }
commit=; changed=false
if [ "$(g rev-parse --show-toplevel || true)" = "$(pwd -P)" ]; then commit=$(g rev-parse HEAD || true); [ -z "$(g status --porcelain --untracked-files=no || true)" ] || changed=true; fi
printf '{"commit":"%s","date":"%s","changed":%s}\n' "$commit" "$([ -z "$commit" ] || g log -1 --format=%cI)" "$changed" > $new/version.json
# The updater needs npm. A copy of it, because the one on the PATH may belong to an account that must not run things as root.
# Where npm keeps its parts elsewhere, as on Debian, a copy does not work; then the system's own is used in its place.
npm=$(readlink -f "$(command -v npm || true)" || true); npm=${npm%/bin/npm-cli.js}; works() { "$new/node" "$new/npm/bin/npm-cli.js" --version >/dev/null 2>&1; }
if [ -f "$npm/bin/npm-cli.js" ]; then cp -r "$npm" $new/npm; works || { rm -rf $new/npm; [ "$(stat -c %u "$npm/bin/npm-cli.js")" != 0 ] || ln -s "$npm" $new/npm; }; fi
works || { rm -rf $new/npm; [ ! -e /opt/$name/npm ] || cp -a /opt/$name/npm $new/npm; }
works || echo "npm was not found, so this installation cannot update itself." >&2
rm -rf /opt/$name.old; [ ! -d /opt/$name ] || mv /opt/$name /opt/$name.old
mv $new /opt/$name

cat > /etc/systemd/system/$name.service <<UNIT
[Unit]
Description=Figment: web interface for Claude sessions and agents
After=network-online.target
Wants=network-online.target

[Service]
User=$user
WorkingDirectory=/opt/$name
EnvironmentFile=$f
Environment=HOME=$home USER=$user LANG=C.UTF-8 SHELL=/bin/bash PATH=$home/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ExecStart=/opt/$name/node --no-warnings server/main.ts
Restart=always
RestartSec=3
# Jobs that agents left running in the background outlive an update. The service ends its Claude sessions itself.
KillMode=process
TimeoutStopSec=15
# One session running out of memory must not take the others and the interface with it.
OOMPolicy=continue

[Install]
WantedBy=multi-user.target
UNIT
# New releases. The service may not touch its own program, so root looks for them; the page asks by putting a file into the data folder.
data=$(sed -n "s/^${p}_DATA=//p" $f); data=${data:-/var/lib/$name}; install -d -m 755 /opt/$name-updates
cat > /etc/systemd/system/$name-updater.service <<UNIT
[Unit]
Description=Looks for a new release of Figment, and installs it when asked
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
WorkingDirectory=/
Environment=HOME=/root FIGMENT_NAME=$name FIGMENT_USER=$user
ExecStart=/opt/$name/node --no-warnings /opt/$name/ops/updater.ts
TimeoutStartSec=45min
UNIT
cat > /etc/systemd/system/$name-updater.timer <<UNIT
[Unit]
Description=Looks for a new release of Figment every few hours

[Timer]
OnBootSec=10min
OnUnitActiveSec=6h
RandomizedDelaySec=30min

[Install]
WantedBy=timers.target
UNIT
cat > /etc/systemd/system/$name-updater.path <<UNIT
[Unit]
Description=Looks for or installs a new release of Figment when its page asks

[Path]
PathExists=$data/update-now
PathExists=$data/update-check

[Install]
WantedBy=paths.target
UNIT
if [ -x /usr/local/bin/cloudflared ] || command -v cloudflared >/dev/null; then cat > /etc/systemd/system/$name-tunnel.service <<UNIT
[Unit]
Description=Cloudflare tunnel for Figment
After=network-online.target $name.service
Wants=network-online.target
ConditionPathExists=/etc/$name/tunnel.env

[Service]
EnvironmentFile=/etc/$name/tunnel.env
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
systemctl daemon-reload; systemctl enable --quiet $name $name-updater.timer $name-updater.path; systemctl restart $name-updater.timer $name-updater.path
if grep -q "^${p}_HOSTNAME=\$" $f && grep -q "^${p}_LOCAL_SHA256=\$" $f; then ops/local-access.sh on; else systemctl restart $name; fi
for _ in $(seq 40); do [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/")" = 403 ] && { echo "$name is up on 127.0.0.1:$port, as $user."; exit 0; }; sleep 0.25; done
journalctl -u $name -n 20 --no-pager
[ ! -d /opt/$name.old ] || echo "The previous copy is in /opt/$name.old." >&2
exit 1
