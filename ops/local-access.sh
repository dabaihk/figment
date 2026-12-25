#!/bin/bash
# on: makes a new token that opens the site on this machine, also through an SSH tunnel. off: closes that way in.
set -euo pipefail
cd "$(dirname "$0")/.."; . ops/name.sh
case "${1:-}" in
  on) t=$(openssl rand -hex 24); h=$(printf %s "$t" | sha256sum | cut -d' ' -f1) ;;
  off) t=; h= ;;
  *) sed -n 2p "$0"; exit 1 ;;
esac
sed -i "s/^${p}_LOCAL_SHA256=.*/${p}_LOCAL_SHA256=$h/" $f; systemctl restart $name
if [ -z "$t" ]; then
  echo "Local access is off."
  ! grep -q "^${p}_HOSTNAME=\$" $f || echo "No host name is set either, so the service makes a token at every start: journalctl -u $name"
  exit 0
fi
port=$(sed -n "s/^${p}_PORT=//p" $f)
echo "From another computer first run:  ssh -N -L $port:127.0.0.1:$port <this server>"
echo "Open:                             http://localhost:$port/local"
echo "Token (shown once):               $t"
