#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
OUT=/opt/prompts-chat/backups
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
umask 077
mkdir -p "$OUT"
FINAL="$OUT/prompts-$STAMP.dump"
PARTIAL=$(mktemp "$OUT/.prompts-$STAMP.XXXXXX.partial")
chmod 600 "$PARTIAL"
cleanup() {
  [ -z "${PARTIAL:-}" ] || rm -f "$PARTIAL"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f "$ROOT/compose.production.yml" \
  exec -T db pg_dump -U prompts -d prompts -Fc > "$PARTIAL"
mv "$PARTIAL" "$FINAL"
PARTIAL=
trap - EXIT HUP INT TERM
chmod 600 "$OUT/prompts-$STAMP.dump"
printf '%s\n' "$OUT/prompts-$STAMP.dump"
