#!/bin/bash
# on: makes a new token that opens the site on this machine, also through an SSH tunnel. off: closes that way in.
set -euo pipefail
f=/etc/lonevoyager/lonevoyager.env
case "${1:-}" in
  on) t=$(openssl rand -hex 24); h=$(printf %s "$t" | sha256sum | cut -d' ' -f1) ;;
  off) t=; h= ;;
  *) sed -n 2p "$0"; exit 1 ;;
esac
sed -i "s/^LONEVOYAGER_LOCAL_SHA256=.*/LONEVOYAGER_LOCAL_SHA256=$h/" $f; systemctl restart lonevoyager
if [ -z "$t" ]; then
  echo "Local access is off."
  ! grep -q '^LONEVOYAGER_HOSTNAME=$' $f || echo "No host name is set either, so the service makes a token at every start: journalctl -u lonevoyager"
  exit 0
fi
port=$(sed -n 's/^LONEVOYAGER_PORT=//p' $f)
echo "From another computer first run:  ssh -N -L $port:127.0.0.1:$port <this server>"
echo "Open:                             http://localhost:$port/local"
echo "Token (shown once):               $t"
