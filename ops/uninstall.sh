#!/bin/bash
# Removes the service and the installed copy. Settings, data, projects, worktrees and pictures stay; the last line says where they are.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
cd "$(dirname "$0")/.."; . ops/name.sh
for u in $name-updater.timer $name-updater.path $name-updater.service $name-tunnel.service $name.service; do systemctl disable --now --quiet $u 2>/dev/null || true; rm -f /etc/systemd/system/$u; done
systemctl daemon-reload; rm -rf /opt/$name /opt/$name.old /opt/$name.new /opt/$name-updates
jobs=$(cat /sys/fs/cgroup/system.slice/$name.service/cgroup.procs 2>/dev/null | paste -sd, || true)
[ -z "$jobs" ] || { echo "Still running, left in the background by agents (stop them with kill <number>):"; ps -o pid=,args= -p "$jobs" | cut -c1-150; }
echo "Removed. Kept: /etc/$name, /var/lib/$name, /var/lib/$name-projects, /var/lib/$name-plugins, /var/lib/$name-worktrees and /var/lib/$name-avatars. With a tunnel, run 'ops/cloudflare.py remove' too."
