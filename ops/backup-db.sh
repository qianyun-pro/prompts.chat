#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
OUT=/opt/prompts-chat/backups
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
umask 077
mkdir -p "$OUT"
docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f "$ROOT/compose.production.yml" \
  exec -T db pg_dump -U prompts -d prompts -Fc > "$OUT/prompts-$STAMP.dump"
chmod 600 "$OUT/prompts-$STAMP.dump"
printf '%s\n' "$OUT/prompts-$STAMP.dump"
