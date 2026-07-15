#!/bin/sh
set -eu

BACKUP=${1:?usage: rollback.sh ABSOLUTE_NGINX_BACKUP}
case "$BACKUP" in
  /*) ;;
  *) echo "backup path must be absolute" >&2; exit 2 ;;
esac
BACKUP=$(realpath "$BACKUP")
case "$BACKUP" in
  /etc/nginx/backups/prompts-chat/*) ;;
  *) echo "backup path is outside /etc/nginx/backups/prompts-chat" >&2; exit 2 ;;
esac
[ -f "$BACKUP" ] || { echo "backup does not exist" >&2; exit 2; }

WEB_NGINX_MASTER=$(ps -eo pid=,ppid=,args= | awk '
  $2 == 1 && index($0, "nginx: master process /usr/sbin/nginx -g daemon on; master_process on;") { print $1 }
')
case "$WEB_NGINX_MASTER" in
  ""|*"
"*) echo "could not identify exactly one website nginx master" >&2; exit 2 ;;
esac

RESTORE=$(mktemp /etc/nginx/backups/prompts-chat/.wucodex.rollback.XXXXXX)
trap 'rm -f "$RESTORE"' EXIT HUP INT TERM
install -o root -g root -m 0644 "$BACKUP" "$RESTORE"
mv -fT -- "$RESTORE" /etc/nginx/sites-enabled/wucodex
RESTORE=
nginx -t
kill -HUP "$WEB_NGINX_MASTER"
docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f /opt/prompts-chat/source/compose.production.yml stop
