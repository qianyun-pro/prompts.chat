#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
BIN="$TMP/bin"
mkdir -p "$BIN"

cat > "$BIN/docker" <<'EOF'
#!/bin/sh
case "$1" in
  ps) printf '%s\n' container-id ;;
  inspect)
    case "$3" in
      *'{{"\t"}}'*) printf 'id-old\t/old-app\trunning\t2026-01-01T00:00:00Z\t{"3000/tcp":null}\n' ;;
      *) printf '%s\n' 'id-old\t/old-app\trunning\t2026-01-01T00:00:00Z\t{"3000/tcp":null}' ;;
    esac
    ;;
  *) exit 64 ;;
esac
EOF
cat > "$BIN/ss" <<'EOF'
#!/bin/sh
printf '%s\n' 'LISTEN test-listener'
EOF
cat > "$BIN/nginx" <<'EOF'
#!/bin/sh
case "$1" in
  -t) printf '%s\n' 'syntax is ok' >&2 ;;
  -T) printf '%s\n' 'server_name old.example.com;' ;;
  *) exit 64 ;;
esac
EOF
cat > "$BIN/find" <<'EOF'
#!/bin/sh
printf '/etc/nginx/sites-enabled/wucodex\0'
EOF
cat > "$BIN/sha256sum" <<'EOF'
#!/bin/sh
for file do printf 'hash-wucodex  %s\n' "$file"; done
EOF
cat > "$BIN/curl" <<'EOF'
#!/bin/sh
printf 200
EOF
chmod +x "$BIN"/*

PATH="$BIN:$PATH" sh "$ROOT/ops/capture-baseline.sh" "$TMP/pre"
awk -F '\t' 'NF == 5 && $1 == "id-old" && $2 == "old-app" && $4 == "2026-01-01T00:00:00Z" { found=1 } END { exit !found }' "$TMP/pre/containers.tsv"

cp -R "$TMP/pre" "$TMP/post"
sh "$ROOT/ops/verify-baseline.sh" "$TMP/pre" "$TMP/post"

awk -F '\t' 'BEGIN { OFS="\t" } {$1="id-replaced"; print}' "$TMP/pre/containers.tsv" > "$TMP/post/containers.tsv"
if sh "$ROOT/ops/verify-baseline.sh" "$TMP/pre" "$TMP/post" 2> "$TMP/id-error"; then
  echo 'changed container ID was accepted' >&2
  exit 1
fi
grep -q 'old container changed: old-app' "$TMP/id-error"

awk -F '\t' 'BEGIN { OFS="\t" } {$4="2026-07-15T00:00:00Z"; print}' "$TMP/pre/containers.tsv" > "$TMP/post/containers.tsv"
if sh "$ROOT/ops/verify-baseline.sh" "$TMP/pre" "$TMP/post" 2> "$TMP/started-error"; then
  echo 'changed container StartedAt was accepted' >&2
  exit 1
fi
grep -q 'old container changed: old-app' "$TMP/started-error"

printf '%s\n' 'task 7 review fixture: PASS'
