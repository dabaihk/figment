#!/bin/bash
# Updates an installed Figment from this checkout. Safe to start from a terminal or session inside Figment:
# the work is done by systemd, so it goes on when the service restarts and that terminal closes.
set -euo pipefail
cd "$(dirname "$0")/.."; . ops/name.sh
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
user=$(systemctl show $name -p User --value); [ -n "$user" ] || user=root
node=$(dirname "$(command -v node || true)"); PATH="/opt/$name:$node:$PATH" # the installed copy brings a Node that fits
systemd-run --quiet --collect --unit=$name-update --working-directory="$PWD" --setenv=PATH="$PATH" --setenv=FIGMENT_USER="$user" --setenv=FIGMENT_NAME="$name" "$PWD/ops/install.sh"
echo "Updating. The page loses contact for a few seconds and comes back by itself. Progress: journalctl -u $name-update"
