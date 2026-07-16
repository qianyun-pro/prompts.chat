#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
SCRIPT="$ROOT/ops/sync-new-prompts.sh"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

APP="$TMP/app"
BIN="$TMP/bin"
LOG="$TMP/docker.log"
COUNT_STATE="$TMP/count-state"
mkdir -p "$APP/source" "$BIN"
: > "$APP/.env.production"
: > "$APP/source/compose.production.yml"

cat > "$BIN/flock" <<'EOF'
#!/bin/sh
[ "${FAKE_LOCK_BUSY:-0}" -eq 0 ]
EOF

cat > "$BIN/docker" <<'EOF'
#!/bin/sh
set -eu
printf '%s\n' "$*" >> "$FAKE_DOCKER_LOG"

case "$1" in
  inspect)
    printf '%s\n' "${FAKE_DB_HEALTH:-healthy}"
    ;;
  compose)
    case "$*" in
      *" ps -q db")
        printf '%s\n' db-container-id
        ;;
      *" exec -T db psql "*)
        index=0
        [ ! -f "$FAKE_COUNT_STATE" ] || index=$(cat "$FAKE_COUNT_STATE")
        if [ "$index" -eq 0 ]; then
          printf '%s\n' "$FAKE_BEFORE_COUNT"
        else
          printf '%s\n' "$FAKE_AFTER_COUNT"
        fi
        printf '%s\n' "$((index + 1))" > "$FAKE_COUNT_STATE"
        ;;
      *" run --rm --no-deps --entrypoint npx web prisma db seed")
        exit "${FAKE_SEED_EXIT:-0}"
        ;;
      *)
        printf 'unexpected docker compose call: %s\n' "$*" >&2
        exit 64
        ;;
    esac
    ;;
  *)
    printf 'unexpected docker call: %s\n' "$*" >&2
    exit 64
    ;;
esac
EOF
chmod +x "$BIN/flock" "$BIN/docker"

reset_fixture() {
  : > "$LOG"
  rm -f "$COUNT_STATE"
}

run_sync() {
  FAKE_BEFORE_COUNT=$1 \
  FAKE_AFTER_COUNT=$2 \
  FAKE_DB_HEALTH=$3 \
  FAKE_LOCK_BUSY=$4 \
  FAKE_SEED_EXIT=${5:-0} \
  FAKE_DOCKER_LOG="$LOG" \
  FAKE_COUNT_STATE="$COUNT_STATE" \
  PROMPTS_CHAT_ROOT="$APP" \
  PROMPTS_CHAT_SYNC_LOCK="$TMP/sync.lock" \
  PATH="$BIN:$PATH" \
    "$SCRIPT"
}

[ -x "$SCRIPT" ] || {
  echo "missing executable: $SCRIPT" >&2
  exit 1
}

reset_fixture
output=$(run_sync 2028 2031 healthy 0)
printf '%s\n' "$output" | grep -q 'sync complete: before=2028 after=2031 added=3'
[ "$(grep -c 'run --rm --no-deps --entrypoint npx web prisma db seed' "$LOG")" -eq 1 ]
if grep -Eq 'compose .* (up|restart|down)( |$)' "$LOG"; then
  echo 'sync invoked a lifecycle-changing Compose command' >&2
  exit 1
fi

reset_fixture
if output=$(run_sync 2028 2028 unhealthy 0 2>&1); then
  echo 'unhealthy database was accepted' >&2
  exit 1
fi
printf '%s\n' "$output" | grep -q 'database health is unhealthy'
if grep -q 'prisma db seed' "$LOG"; then
  echo 'seed ran with an unhealthy database' >&2
  exit 1
fi

reset_fixture
if output=$(run_sync 2028 2028 healthy 0 23 2>&1); then
  echo 'seed failure was accepted' >&2
  exit 1
fi
[ "$(grep -c 'run --rm --no-deps --entrypoint npx web prisma db seed' "$LOG")" -eq 1 ]
[ "$(cat "$COUNT_STATE")" -eq 1 ]

reset_fixture
if output=$(run_sync 2028 2027 healthy 0 2>&1); then
  echo 'decreased prompt count was accepted' >&2
  exit 1
fi
printf '%s\n' "$output" | grep -q 'prompt count decreased: before=2028 after=2027'

reset_fixture
output=$(run_sync 2028 2031 healthy 1)
printf '%s\n' "$output" | grep -q 'sync already running; skipping'
[ ! -s "$LOG" ]

printf '%s\n' 'daily sync behavior tests: PASS'
