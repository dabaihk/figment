#!/bin/bash
# Removes the service and the installed copy. Settings, data, worktrees and pictures stay; the last line says where they are.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
for u in lonevoyager-tunnel lonevoyager; do systemctl disable --now --quiet $u 2>/dev/null || true; rm -f /etc/systemd/system/$u.service; done
systemctl daemon-reload; rm -rf /opt/lonevoyager /opt/lonevoyager.old /opt/lonevoyager.new
echo "Removed. Kept: /etc/lonevoyager, /var/lib/lonevoyager, /var/lib/lonevoyager-worktrees and /var/lib/lonevoyager-avatars. With a tunnel, run 'ops/cloudflare.py remove' too."
