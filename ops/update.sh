#!/bin/bash
# Updates an installed Lone Voyager from this checkout. Safe to start from a terminal or session inside Lone Voyager:
# the work is done by systemd, so it goes on when the service restarts and that terminal closes.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
user=$(systemctl show lonevoyager -p User --value); [ -n "$user" ] || user=root
node=$(dirname "$(command -v node || true)"); PATH="/opt/lonevoyager:$node:$PATH" # the installed copy brings a Node that fits
systemd-run --quiet --collect --unit=lonevoyager-update --working-directory="$PWD" --setenv=PATH="$PATH" --setenv=LONEVOYAGER_USER="$user" "$PWD/ops/install.sh"
echo "Updating. The page loses contact for a few seconds and comes back by itself. Progress: journalctl -u lonevoyager-update"
