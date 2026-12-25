# Sourced by the other scripts. A machine can hold several installations: `figment`, and for example `figment2` to build
# Figment with Figment. FIGMENT_NAME, or the file .instance in this folder, says which one this folder belongs to.
# `lonevoyager` is the name from before; an installation under it keeps its folders and its settings as they are.
name=${FIGMENT_NAME:-$(cat .instance 2>/dev/null || true)}; name=${name:-figment}
[[ $name =~ ^[a-z][a-z0-9-]{0,30}$ ]] || { echo "An installation name uses small letters, digits and dashes." >&2; exit 1; }
f=/etc/$name/$name.env; p=FIGMENT; [ "$name" != lonevoyager ] || p=LONEVOYAGER
