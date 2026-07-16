#!/bin/sh
set -eu

fail() {
  printf 'prompts sync error: %s\n' "$*" >&2
  exit 1
}

APP_ROOT=${PROMPTS_CHAT_ROOT:-/opt/prompts-chat}
SOURCE_ROOT="$APP_ROOT/source"
ENV_FILE="$APP_ROOT/.env.production"
COMPOSE_FILE="$SOURCE_ROOT/compose.production.yml"
LOCK_FILE=${PROMPTS_CHAT_SYNC_LOCK:-/run/lock/prompts-chat-sync.lock}

[ -r "$ENV_FILE" ] || fail "missing readable environment file: $ENV_FILE"
[ -r "$COMPOSE_FILE" ] || fail "missing readable Compose file: $COMPOSE_FILE"
command -v docker >/dev/null 2>&1 || fail 'docker is not installed'
command -v flock >/dev/null 2>&1 || fail 'flock is not installed'

umask 077
exec 9>"$LOCK_FILE"
if flock -n -E 75 9; then
  :
else
  status=$?
  if [ "$status" -eq 75 ]; then
    printf '%s\n' 'sync already running; skipping'
    exit 0
  fi
  exit "$status"
fi

compose() {
  docker compose -p prompts-chat \
    --env-file "$ENV_FILE" \
    -f "$COMPOSE_FILE" \
    "$@"
}

db_id=$(compose ps -q db)
[ -n "$db_id" ] || fail 'database container is not running'
db_health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$db_id")
[ "$db_health" = healthy ] || fail "database health is $db_health"

count_prompts() {
  raw_count=$(compose exec -T db psql -U prompts -d prompts -tA -c 'SELECT count(*) FROM prompts;')
  count=$(printf '%s' "$raw_count" | tr -d '[:space:]')
  case "$count" in
    ''|*[!0-9]*) fail "invalid prompt count: $count" ;;
  esac
  printf '%s\n' "$count"
}

before=$(count_prompts)
printf 'starting add-only prompt sync: before=%s\n' "$before"

compose run --rm --no-deps --entrypoint npx web prisma db seed

after=$(count_prompts)
if [ "$after" -lt "$before" ]; then
  fail "prompt count decreased: before=$before after=$after"
fi
added=$((after - before))
printf 'sync complete: before=%s after=%s added=%s\n' "$before" "$after" "$added"
