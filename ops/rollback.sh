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

install -o root -g root -m 0644 "$BACKUP" /etc/nginx/sites-enabled/wucodex
nginx -t
nginx -s reload
docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f /opt/prompts-chat/source/compose.production.yml stop
