#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
SCRIPT="$ROOT/ops/sync-new-prompts.sh"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' 0

APP="$TMP/app"
BIN="$TMP/bin"
LOG="$TMP/docker.log"
COUNT_STATE="$TMP/count-state"
SEED_STATE="$TMP/seed-state"
mkdir -p "$APP/source" "$BIN"
: > "$APP/.env.production"
: > "$APP/source/compose.production.yml"

cat > "$BIN/flock" <<'EOF'
#!/bin/sh
if [ "$#" -ne 4 ] || [ "$1" != -n ] || [ "$2" != -E ] || [ "$3" != 75 ] || [ "$4" != 9 ]; then
  printf 'unexpected flock call: %s\n' "$*" >&2
  exit 64
fi
if [ "${FAKE_FLOCK_ERROR:-0}" -ne 0 ]; then
  exit "$FAKE_FLOCK_ERROR"
fi
if [ "${FAKE_LOCK_BUSY:-0}" -ne 0 ]; then
  exit 75
fi
exit 0
EOF

cat > "$BIN/docker" <<'EOF'
#!/bin/sh
set -eu
printf '%s\n' "$*" >> "$FAKE_DOCKER_LOG"

is_prompt_count_call() {
  [ "$#" -eq 18 ] &&
    [ "$1" = compose ] &&
    [ "$2" = -p ] &&
    [ "$3" = prompts-chat ] &&
    [ "$4" = --env-file ] &&
    [ -n "$5" ] &&
    [ "$6" = -f ] &&
    [ -n "$7" ] &&
    [ "$8" = exec ] &&
    [ "$9" = -T ] &&
    [ "${10}" = db ] &&
    [ "${11}" = psql ] &&
    [ "${12}" = -U ] &&
    [ "${13}" = prompts ] &&
    [ "${14}" = -d ] &&
    [ "${15}" = prompts ] &&
    [ "${16}" = -tA ] &&
    [ "${17}" = -c ] &&
    [ "${18}" = 'SELECT count(*) FROM prompts;' ]
}

if is_prompt_count_call "$@"; then
  index=0
  [ ! -f "$FAKE_COUNT_STATE" ] || index=$(cat "$FAKE_COUNT_STATE")
  if [ "$index" -eq 0 ]; then
    if [ -f "$FAKE_SEED_STATE" ]; then
      echo 'prompt count ran after seed without a before count' >&2
      exit 64
    fi
    printf '%s\n' "$FAKE_BEFORE_COUNT"
  elif [ "$index" -eq 1 ] && [ -f "$FAKE_SEED_STATE" ]; then
    printf '%s\n' "$FAKE_AFTER_COUNT"
  else
    printf 'prompt count ran out of order at count %s\n' "$index" >&2
    exit 64
  fi
  printf '%s\n' "$((index + 1))" > "$FAKE_COUNT_STATE"
  if [ "$index" -eq 0 ]; then
    exit "${FAKE_COUNT_EXIT:-0}"
  fi
  exit 0
fi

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
        echo 'unexpected psql call; expected strict prompt count invocation' >&2
        exit 64
        ;;
      *" run --rm --no-deps --entrypoint npx web prisma db seed")
        index=0
        [ ! -f "$FAKE_COUNT_STATE" ] || index=$(cat "$FAKE_COUNT_STATE")
        if [ "$index" -ne 1 ] || [ -f "$FAKE_SEED_STATE" ]; then
          echo 'seed ran out of order or more than once' >&2
          exit 64
        fi
        : > "$FAKE_SEED_STATE"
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
  rm -f "$COUNT_STATE" "$SEED_STATE"
}

assert_no_lifecycle_commands() {
  if grep -Eq "$LIFECYCLE_PATTERN" "$LOG"; then
    echo 'sync invoked a lifecycle-changing Compose command' >&2
    exit 1
  fi
}

assert_lifecycle_pattern_matches() {
  for call in 'compose up' 'compose -f file restart db'; do
    if ! printf '%s\n' "$call" | grep -Eq "$LIFECYCLE_PATTERN"; then
      printf 'lifecycle pattern failed to match: %s\n' "$call" >&2
      exit 1
    fi
  done
}

run_sync() {
  FAKE_BEFORE_COUNT=$1 \
  FAKE_AFTER_COUNT=$2 \
  FAKE_DB_HEALTH=$3 \
  FAKE_LOCK_BUSY=$4 \
  FAKE_SEED_EXIT=${5:-0} \
  FAKE_COUNT_EXIT=${6:-0} \
  FAKE_FLOCK_ERROR=${7:-0} \
  FAKE_DOCKER_LOG="$LOG" \
  FAKE_COUNT_STATE="$COUNT_STATE" \
  FAKE_SEED_STATE="$SEED_STATE" \
  PROMPTS_CHAT_ROOT="$APP" \
  PROMPTS_CHAT_SYNC_LOCK="$TMP/sync.lock" \
  PATH="$BIN:$PATH" \
    "$SCRIPT"
}

LIFECYCLE_PATTERN='compose( .*)? (up|restart|down)( |$)'
assert_lifecycle_pattern_matches

[ -x "$SCRIPT" ] || {
  echo "missing executable: $SCRIPT" >&2
  exit 1
}

reset_fixture
output=$(run_sync 2028 2031 healthy 0)
printf '%s\n' "$output" | grep -q 'sync complete: before=2028 after=2031 added=3'
[ "$(grep -c 'run --rm --no-deps --entrypoint npx web prisma db seed' "$LOG")" -eq 1 ]
[ "$(cat "$COUNT_STATE")" -eq 2 ]
assert_no_lifecycle_commands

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
assert_no_lifecycle_commands

reset_fixture
if output=$(run_sync 2028 2028 healthy 0 0 42 0 2>&1); then
  echo 'prompt count failure was accepted' >&2
  exit 1
else
  status=$?
fi
[ "$status" -eq 42 ] || {
  printf 'prompt count failure returned status %s instead of 42\n' "$status" >&2
  exit 1
}
if grep -q 'prisma db seed' "$LOG"; then
  echo 'seed ran after prompt count failure' >&2
  exit 1
fi
[ "$(cat "$COUNT_STATE")" -eq 1 ]
assert_no_lifecycle_commands

reset_fixture
if output=$(run_sync 2028 2028 healthy 0 23 2>&1); then
  echo 'seed failure was accepted' >&2
  exit 1
else
  status=$?
fi
[ "$status" -eq 23 ] || {
  printf 'seed failure returned status %s instead of 23\n' "$status" >&2
  exit 1
}
[ "$(grep -c 'run --rm --no-deps --entrypoint npx web prisma db seed' "$LOG")" -eq 1 ]
[ "$(cat "$COUNT_STATE")" -eq 1 ]
assert_no_lifecycle_commands

reset_fixture
if output=$(run_sync 2028 2027 healthy 0 2>&1); then
  echo 'decreased prompt count was accepted' >&2
  exit 1
fi
printf '%s\n' "$output" | grep -q 'prompt count decreased: before=2028 after=2027'
[ "$(cat "$COUNT_STATE")" -eq 2 ]
assert_no_lifecycle_commands

reset_fixture
output=$(run_sync 2028 2031 healthy 1)
printf '%s\n' "$output" | grep -q 'sync already running; skipping'
[ ! -s "$LOG" ]
assert_no_lifecycle_commands

reset_fixture
if output=$(run_sync 2028 2031 healthy 0 0 0 74 2>&1); then
  echo 'flock failure was accepted' >&2
  exit 1
else
  status=$?
fi
[ "$status" -eq 74 ] || {
  printf 'flock failure returned status %s instead of 74\n' "$status" >&2
  exit 1
}
if printf '%s\n' "$output" | grep -q 'sync already running; skipping'; then
  echo 'flock failure was reported as lock contention' >&2
  exit 1
fi
[ ! -s "$LOG" ]
assert_no_lifecycle_commands

SERVICE="$ROOT/ops/systemd/prompts-chat-sync.service"
TIMER="$ROOT/ops/systemd/prompts-chat-sync.timer"
[ -f "$SERVICE" ] || { echo "missing service unit: $SERVICE" >&2; exit 1; }
[ -f "$TIMER" ] || { echo "missing timer unit: $TIMER" >&2; exit 1; }
grep -Fqx 'Type=oneshot' "$SERVICE"
grep -Fqx 'ExecStart=/opt/prompts-chat/source/ops/sync-new-prompts.sh' "$SERVICE"
grep -Fqx 'TimeoutStartSec=30min' "$SERVICE"
grep -Fqx 'Restart=no' "$SERVICE"
grep -Fqx 'OnCalendar=*-*-* 03:30:00 Asia/Shanghai' "$TIMER"
grep -Fqx 'Persistent=true' "$TIMER"
grep -Fqx 'Unit=prompts-chat-sync.service' "$TIMER"

printf '%s\n' 'daily sync behavior tests: PASS'
