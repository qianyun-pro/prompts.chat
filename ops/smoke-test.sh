#!/bin/sh
set -eu

BASE=${1:-https://wucodex.bbroot.com/prompts}
ORIGIN=$(printf '%s\n' "$BASE" | sed 's#/prompts/*$##')
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

[ "$(curl -ksS -o "$tmp/home" -w '%{http_code}' "$BASE/")" = 200 ]
[ "$(curl -ksS -o "$tmp/health" -w '%{http_code}' "$BASE/api/health")" = 200 ]
grep -q '"database":"connected"' "$tmp/health"
[ "$(curl -ksS -o /dev/null -w '%{http_code}' "$BASE/login")" = 200 ]
redirect_headers=$(curl -ksSI "$ORIGIN/prompts" | tr -d '\r')
printf '%s\n' "$redirect_headers" | grep -Eq '^HTTP/[^ ]+ 30[78]'
printf '%s\n' "$redirect_headers" | grep -Eiq '^location: /prompts/'

reg_code=$(curl -ksS -o "$tmp/register" -w '%{http_code}' \
  -H 'Content-Type: application/json' \
  -d '{"name":"Blocked User","username":"blocked_user","email":"blocked@example.com","password":"blocked-password-123"}' \
  "$BASE/api/auth/register")
[ "$reg_code" = 403 ]
grep -q 'registration_disabled' "$tmp/register"

if curl -ksS "$ORIGIN/api/health" | grep -q '"database":"connected"'; then
  echo "prompts.chat leaked onto root /api/health" >&2
  exit 1
fi

assets=$(grep -oE '/prompts/_next/static/[^" ]+' "$tmp/home" | sort -u)
[ -n "$assets" ]
printf '%s\n' "$assets" | while IFS= read -r asset; do
  curl -kfsS -o /dev/null "$ORIGIN$asset"
done
