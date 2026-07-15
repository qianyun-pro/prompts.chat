#!/bin/sh
set -eu

OUT=${1:?usage: capture-baseline.sh OUTPUT_DIR}
umask 077
mkdir -p "$OUT"
chmod 700 "$OUT"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

docker ps -q > "$tmp/container-ids.txt"
: > "$tmp/containers.tsv"
while IFS= read -r id; do
  [ -n "$id" ] || continue
  docker inspect --format '{{.Id}}{{"\t"}}{{.Name}}{{"\t"}}{{.State.Status}}{{"\t"}}{{.State.StartedAt}}{{"\t"}}{{json .NetworkSettings.Ports}}' "$id" >> "$tmp/containers.tsv"
done < "$tmp/container-ids.txt"
awk -F '\t' 'BEGIN { OFS="\t" } { sub(/^\//, "", $2); print }' "$tmp/containers.tsv" > "$tmp/normalized-containers.tsv"
sort -k2 "$tmp/normalized-containers.tsv" > "$OUT/containers.tsv"

ss -lntp > "$OUT/listeners.txt"
nginx -t > "$OUT/nginx-test.txt" 2>&1
find -L /etc/nginx/sites-enabled -maxdepth 1 -type f -print0 > "$tmp/nginx-files"
sort -z "$tmp/nginx-files" > "$tmp/nginx-files.sorted"
xargs -0 -r sha256sum < "$tmp/nginx-files.sorted" > "$OUT/nginx-files.sha256"
nginx -T > "$tmp/nginx-dump.txt" 2>&1
awk '
  /^[[:space:]]*server_name[[:space:]]/ {
    for (i=2; i<=NF; i++) {
      gsub(/;/, "", $i)
      if ($i !~ /[_*$]/) print $i
    }
  }
' "$tmp/nginx-dump.txt" > "$tmp/vhosts.txt"
sort -u "$tmp/vhosts.txt" > "$OUT/vhosts.txt"

: > "$OUT/http.tsv"
while IFS= read -r host; do
  [ -n "$host" ] || continue
  code=$(curl -kLsS -o /dev/null -w '%{http_code}' --connect-timeout 5 --max-time 20 "https://$host/" || true)
  [ -n "$code" ] || code=000
  printf 'https\t%s\t%s\n' "$host" "$code" >> "$OUT/http.tsv"
done < "$OUT/vhosts.txt"
