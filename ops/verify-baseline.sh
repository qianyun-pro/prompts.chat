#!/bin/sh
set -eu

PRE=${1:?usage: verify-baseline.sh PRE_DIR POST_DIR}
POST=${2:?usage: verify-baseline.sh PRE_DIR POST_DIR}
failed=0
tab=$(printf '\t')
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

while IFS="$tab" read -r pre_id name pre_state pre_started pre_ports; do
  [ -n "$name" ] || continue
  post_line=$(awk -F '\t' -v name="$name" '$2 == name { print; exit }' "$POST/containers.tsv")
  if [ -z "$post_line" ]; then
    echo "missing old container: $name" >&2
    failed=1
    continue
  fi
  post_id=$(printf '%s\n' "$post_line" | awk -F '\t' '{print $1}')
  post_started=$(printf '%s\n' "$post_line" | awk -F '\t' '{print $4}')
  if [ "$pre_id" != "$post_id" ] || [ "$pre_started" != "$post_started" ]; then
    echo "old container changed: $name" >&2
    failed=1
  fi
done < "$PRE/containers.tsv"

while IFS="$tab" read -r scheme host pre_code; do
  [ -n "$host" ] || continue
  post_code=$(awk -F '\t' -v host="$host" '$2 == host { print $3; exit }' "$POST/http.tsv")
  post_code=${post_code:-000}
  case "$pre_code:$post_code" in
    000:000|5??:5??) ;;
    *:000|*:5??)
      echo "old virtual host regressed: $host ${pre_code}->$post_code" >&2
      failed=1
      ;;
  esac
done < "$PRE/http.tsv"

awk '$2 != "/etc/nginx/sites-enabled/wucodex" {print $2}' "$PRE/nginx-files.sha256" | sort > "$tmp/pre-nginx-files.txt"
awk '$2 != "/etc/nginx/sites-enabled/wucodex" {print $2}' "$POST/nginx-files.sha256" | sort > "$tmp/post-nginx-files.txt"
if ! cmp -s "$tmp/pre-nginx-files.txt" "$tmp/post-nginx-files.txt"; then
  echo "nginx site file set changed outside wucodex" >&2
  failed=1
fi

pre_wucodex=$(awk '$2 == "/etc/nginx/sites-enabled/wucodex" {print $1; exit}' "$PRE/nginx-files.sha256")
post_wucodex=$(awk '$2 == "/etc/nginx/sites-enabled/wucodex" {print $1; exit}' "$POST/nginx-files.sha256")
if [ -z "$pre_wucodex" ] || [ -z "$post_wucodex" ]; then
  echo "wucodex nginx site must exist in both baselines" >&2
  failed=1
fi

while read -r pre_hash file; do
  [ -n "$file" ] || continue
  [ "$file" = "/etc/nginx/sites-enabled/wucodex" ] && continue
  post_hash=$(awk -v file="$file" '$2 == file { print $1; exit }' "$POST/nginx-files.sha256")
  if [ -z "$post_hash" ] || [ "$pre_hash" != "$post_hash" ]; then
    echo "unapproved nginx file change: $file" >&2
    failed=1
  fi
done < "$PRE/nginx-files.sha256"

exit "$failed"
