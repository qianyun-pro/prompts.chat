# prompts.chat deployment runbook

This runbook deploys the pinned upstream revision `4632325a40f018cd4ae611f3a66b913b7d95e7b0` at <https://wucodex.bbroot.com/prompts/>. The deployment is isolated under `/opt/prompts-chat`: Compose project `prompts-chat` contains only the `db` and `web` services, PostgreSQL has no host port, and the web service listens only on `127.0.0.1:4444`.

Do not restart, rebuild, stop, or reconfigure any existing container. Stop immediately if port `4444` is occupied, Nginx validation fails, an old container changes ID or `StartedAt`, or an old virtual host regresses.

## 1. Preflight and baseline

Run these commands on the server as the deployment operator:

```sh
hostname
uname -m
df -h /
free -h
sudo -n true
sudo docker compose version
sudo nginx -t
if sudo ss -lntp | grep -E '[:.]4444[[:space:]]'; then
  echo 'port 4444 is already occupied' >&2
  exit 1
fi
```

Create the project directories without touching another `/opt` project, upload `ops/capture-baseline.sh`, and capture the pre-deployment state:

```sh
sudo install -d -o root -g root -m 0755 /opt/prompts-chat
sudo install -d -o root -g root -m 0700 /opt/prompts-chat/baseline
sudo install -o root -g root -m 0755 ./ops/capture-baseline.sh /opt/prompts-chat/capture-baseline.sh
sudo /opt/prompts-chat/capture-baseline.sh /opt/prompts-chat/baseline/pre
```

Back up only the existing `wucodex` site outside `sites-enabled`. Record the printed path; it is the rollback argument used later.

```sh
stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup=/etc/nginx/backups/prompts-chat/wucodex.$stamp
sudo install -d -o root -g root -m 0700 /etc/nginx/backups/prompts-chat
sudo install -o root -g root -m 0644 /etc/nginx/sites-enabled/wucodex "$backup"
printf '%s\n' "$backup" | sudo tee /opt/prompts-chat/baseline/nginx-backup-path >/dev/null
sudo chown root:root /opt/prompts-chat/baseline/nginx-backup-path
sudo chmod 0600 /opt/prompts-chat/baseline/nginx-backup-path
printf '%s\n' "$backup"
```

## 2. Install the pinned source and secrets

Create a Git archive from the annotated deployment tag whose history contains the pinned revision. Run the first block in the local implementation clone:

```sh
git merge-base --is-ancestor \
  4632325a40f018cd4ae611f3a66b913b7d95e7b0 \
  deploy-wucodex-prompts-20260715
git archive --format=tar.gz \
  --output=prompts-chat-deploy.tar.gz \
  deploy-wucodex-prompts-20260715
sha256sum prompts-chat-deploy.tar.gz > prompts-chat-deploy.tar.gz.sha256
```

Transfer the archive and checksum to `/tmp`, then verify and extract them on the server. Refuse to reuse an existing source directory:

```sh
cd /tmp
sha256sum -c prompts-chat-deploy.tar.gz.sha256
if sudo test -e /opt/prompts-chat/source; then
  echo '/opt/prompts-chat/source already exists; stop for manual review' >&2
  exit 1
fi
sudo install -d -o root -g root -m 0755 /opt/prompts-chat/source
sudo tar -xzf prompts-chat-deploy.tar.gz -C /opt/prompts-chat/source
cd /opt/prompts-chat/source
```

The archive intentionally contains no `.git` directory. Record the deployment tag, pinned upstream revision, and verified archive checksum in the release report.

Generate secrets on the server without printing them. Both secret files must remain root-owned and mode `0600`.

```sh
sudo sh -c 'umask 077; db=$(openssl rand -hex 32); auth=$(openssl rand -hex 32); printf "POSTGRES_PASSWORD=%s\nAUTH_SECRET=%s\n" "$db" "$auth" > /opt/prompts-chat/.env.production'
sudo chown root:root /opt/prompts-chat/.env.production
sudo chmod 0600 /opt/prompts-chat/.env.production
sudo stat -c '%U:%G %a %n' /opt/prompts-chat/.env.production
```

The expected result is `root:root 600 /opt/prompts-chat/.env.production`.

## 3. Render, build, and start only the private stack

Render first and confirm that the services are exactly `db` and `web`, the database has no published port, and the only web binding is `127.0.0.1:4444`.

```sh
cd /opt/prompts-chat/source
sudo docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f compose.production.yml config
sudo docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f compose.production.yml build web
sudo docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f compose.production.yml up -d db web
sudo docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f compose.production.yml ps
curl -fsS http://127.0.0.1:4444/prompts/api/health
curl -fsSI http://127.0.0.1:4444/prompts/
```

Do not publish Nginx until both private endpoint checks pass.

## 4. Seed, initialize the administrator, and back up

Import the public prompt data:

```sh
cd /opt/prompts-chat/source
sudo docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f compose.production.yml run --rm --no-deps \
  --entrypoint npx web prisma db seed
```

Create a one-time administrator credential file without printing the password, then run the initializer:

```sh
sudo sh -c 'umask 077; pass=$(openssl rand -hex 24); printf "ADMIN_EMAIL=admin@wucodex.local\nADMIN_USERNAME=site_admin\nADMIN_PASSWORD=%s\n" "$pass" > /opt/prompts-chat/.admin.env'
sudo chown root:root /opt/prompts-chat/.admin.env
sudo chmod 0600 /opt/prompts-chat/.admin.env
sudo stat -c '%U:%G %a %n' /opt/prompts-chat/.admin.env
sudo sh -c 'set -a; . /opt/prompts-chat/.admin.env; set +a; cd /opt/prompts-chat/source; docker compose -p prompts-chat --env-file /opt/prompts-chat/.env.production -f compose.production.yml run --rm --no-deps -e ADMIN_EMAIL -e ADMIN_USERNAME -e ADMIN_PASSWORD --entrypoint node web scripts/init-admin.mjs'
sudo docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f /opt/prompts-chat/source/compose.production.yml \
  exec -T db psql -U prompts -d prompts -Atc \
  "SELECT role FROM \"User\" WHERE email = 'admin@wucodex.local';" | grep -qx ADMIN
```

The final command must confirm the database role is `ADMIN`. Hand the credential to the owner once through the agreed secure channel. After the owner confirms it is saved, delete the one-time file:

```sh
sudo rm -f /opt/prompts-chat/.admin.env
```

Create and validate the project-only PostgreSQL backup:

```sh
dump=$(sudo /opt/prompts-chat/source/ops/backup-db.sh)
sudo cat "$dump" | sudo docker compose -p prompts-chat \
  --env-file /opt/prompts-chat/.env.production \
  -f /opt/prompts-chat/source/compose.production.yml \
  exec -T db pg_restore --list >/dev/null
sudo stat -c '%U:%G %a %s %n' "$dump"
```

The dump must be non-empty, list successfully, and have mode `0600`.

## 5. Prepare and atomically install the Nginx candidate

Insert this block immediately before the existing root location:

```nginx
location = /prompts {
    return 308 /prompts/;
}

location ^~ /prompts/ {
    proxy_pass http://127.0.0.1:4444;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
}
```

If `sudo nginx -T 2>&1 | grep -q 'connection_upgrade'` does not find an existing definition, use `proxy_set_header Connection "upgrade";` for the final line instead.

Run the following block as one shell operation. It reloads the recorded backup path from disk, resolves it, requires it to remain inside `/etc/nginx/backups/prompts-chat`, and checks that it is a regular file. The candidate is a random, root-owned mode-`0600` file in the protected backup directory; no predictable file is created under `/tmp`. After editing, review the displayed diff and type `INSTALL` only if it contains exactly the location block above. The final `mv` is atomic because candidate, backup, and live file are on the same `/etc/nginx` filesystem.

```sh
set -eu
BACKUP=$(sudo cat /opt/prompts-chat/baseline/nginx-backup-path)
case "$BACKUP" in
  /*) ;;
  *) echo 'recorded Nginx backup path is not absolute' >&2; exit 1 ;;
esac
BACKUP=$(sudo realpath -- "$BACKUP")
case "$BACKUP" in
  /etc/nginx/backups/prompts-chat/*) ;;
  *) echo 'recorded Nginx backup escaped the protected directory' >&2; exit 1 ;;
esac
sudo test -f "$BACKUP"
[ "$(sudo stat -c %d /etc/nginx/backups/prompts-chat)" = "$(sudo stat -c %d /etc/nginx/sites-enabled)" ] || {
  echo 'Nginx backup and live directories are not on one filesystem' >&2
  exit 1
}
WEB_NGINX_MASTER=$(ps -eo pid=,ppid=,args= | awk '
  $2 == 1 && index($0, "nginx: master process /usr/sbin/nginx -g daemon on; master_process on;") { print $1 }
')
case "$WEB_NGINX_MASTER" in
  ""|*"
"*) echo 'could not identify exactly one website nginx master' >&2; exit 1 ;;
esac

CANDIDATE=
RESTORE=
cleanup_nginx_candidates() {
  [ -z "$CANDIDATE" ] || sudo rm -f -- "$CANDIDATE"
  [ -z "$RESTORE" ] || sudo rm -f -- "$RESTORE"
}
restore_recorded_nginx() {
  RESTORE=$(sudo mktemp /etc/nginx/backups/prompts-chat/.wucodex.restore.XXXXXX)
  sudo install -o root -g root -m 0644 "$BACKUP" "$RESTORE"
  sudo mv -fT -- "$RESTORE" /etc/nginx/sites-enabled/wucodex
  RESTORE=
  sudo nginx -t
  sudo kill -HUP "$WEB_NGINX_MASTER"
}
trap cleanup_nginx_candidates EXIT
trap 'exit 130' HUP INT TERM

CANDIDATE=$(sudo mktemp /etc/nginx/backups/prompts-chat/.wucodex.candidate.XXXXXX)
sudo install -o root -g root -m 0600 /etc/nginx/sites-enabled/wucodex "$CANDIDATE"
sudoedit "$CANDIDATE"
diff_status=0
sudo diff -u /etc/nginx/sites-enabled/wucodex "$CANDIDATE" || diff_status=$?
[ "$diff_status" -eq 1 ] || {
  echo 'candidate diff failed or contains no change' >&2
  exit 1
}
printf 'Type INSTALL only if the diff contains exactly the approved /prompts block: '
IFS= read -r approval
[ "$approval" = INSTALL ] || { echo 'candidate installation cancelled' >&2; exit 1; }

sudo chown root:root "$CANDIDATE"
sudo chmod 0644 "$CANDIDATE"
sudo mv -fT -- "$CANDIDATE" /etc/nginx/sites-enabled/wucodex
CANDIDATE=
if sudo nginx -t; then
  sudo kill -HUP "$WEB_NGINX_MASTER"
else
  restore_recorded_nginx
  exit 1
fi
if ! sudo /opt/prompts-chat/source/ops/smoke-test.sh https://wucodex.bbroot.com/prompts; then
  restore_recorded_nginx
  exit 1
fi
```

## 6. Prove old projects are unchanged

Capture the post-deployment state and compare it with the pre-deployment baseline:

```sh
sudo /opt/prompts-chat/source/ops/capture-baseline.sh /opt/prompts-chat/baseline/post
sudo /opt/prompts-chat/source/ops/verify-baseline.sh \
  /opt/prompts-chat/baseline/pre \
  /opt/prompts-chat/baseline/post
```

Success means every pre-existing container retains the same ID and `StartedAt`, previous sites have not regressed, and no Nginx site file except `wucodex` changed.

## 7. Scoped rollback

Reload the exact timestamped backup path recorded in step 1, then pass it to rollback. This block also works in a fresh shell:

```sh
BACKUP=$(sudo cat /opt/prompts-chat/baseline/nginx-backup-path)
sudo /opt/prompts-chat/source/ops/rollback.sh "$BACKUP"
```

Rollback restores only `/etc/nginx/sites-enabled/wucodex`, validates and reloads Nginx, then stops only Compose project `prompts-chat`. It does not remove the database volume, images, networks, or any other Compose project.

## 8. Daily add-only prompt sync

The optional host timer imports only upstream slugs that are not already in the local `prompts` table. Existing prompt rows, prompt versions, and prompt-tag relations are skipped. The seed may reuse or refresh shared categories, tags, and unclaimed import-managed author records.

Install and enable the timer without starting it:

```sh
sudo install -o root -g root -m 0644 \
  /opt/prompts-chat/source/ops/systemd/prompts-chat-sync.service \
  /etc/systemd/system/prompts-chat-sync.service
sudo install -o root -g root -m 0644 \
  /opt/prompts-chat/source/ops/systemd/prompts-chat-sync.timer \
  /etc/systemd/system/prompts-chat-sync.timer
sudo systemd-analyze verify \
  /etc/systemd/system/prompts-chat-sync.service \
  /etc/systemd/system/prompts-chat-sync.timer
sudo systemctl daemon-reload
sudo systemctl enable prompts-chat-sync.timer
```

Run one add-only sync manually and require a completed sync:

```sh
set -eu

since=$(date --iso-8601=seconds)
sudo systemctl start prompts-chat-sync.service

condition_result=$(sudo systemctl show prompts-chat-sync.service -p ConditionResult --value)
result=$(sudo systemctl show prompts-chat-sync.service -p Result --value)
exec_main_code=$(sudo systemctl show prompts-chat-sync.service -p ExecMainCode --value)
exec_main_status=$(sudo systemctl show prompts-chat-sync.service -p ExecMainStatus --value)

printf 'ConditionResult=%s\n' "$condition_result"
printf 'Result=%s\n' "$result"
printf 'ExecMainCode=%s\n' "$exec_main_code"
printf 'ExecMainStatus=%s\n' "$exec_main_status"

[ "$condition_result" = yes ]
[ "$result" = success ]
[ "$exec_main_code" = 1 ]
[ "$exec_main_status" = 0 ]

logs=$(sudo journalctl -u prompts-chat-sync.service --since "$since" -o cat --no-pager)
printf '%s\n' "$logs"
if ! grep -F 'sync complete:' >/dev/null <<EOF
$logs
EOF
then
  echo 'manual sync did not log sync complete' >&2
  exit 1
fi
```

`ExecMainCode=1` is systemd's numeric representation of `CLD_EXITED`, the normal exit type.

Only after that validation succeeds, start the daily schedule:

```sh
sudo systemctl enable --now prompts-chat-sync.timer
```

The final `enable --now` is idempotent because the timer is already enabled. The timer has `Persistent=true`, so its first start may execute one catch-up run. That start happens only after the controlled manual validation above, and the add-only sync is idempotent.

Inspect the schedule and recent logs:

```sh
systemctl list-timers prompts-chat-sync.timer --all
sudo systemctl status prompts-chat-sync.timer --no-pager
sudo journalctl -u prompts-chat-sync.service -n 100 --no-pager
```

Disable and remove only the sync schedule:

```sh
set -eu

sudo systemctl disable --now prompts-chat-sync.timer
while :; do
  state=$(sudo systemctl show prompts-chat-sync.service -p ActiveState --value)
  case "$state" in
    activating|active|reloading|deactivating)
      printf 'ActiveState=%s; waiting for the current prompt sync to finish\n' "$state" >&2
      sleep 5
      ;;
    inactive|failed)
      break
      ;;
    *)
      printf 'unexpected prompt sync ActiveState=%s\n' "$state" >&2
      exit 1
      ;;
  esac
done
printf 'ActiveState=%s\n' "$state"
if [ "$state" = failed ]; then
  sudo systemctl reset-failed prompts-chat-sync.service
fi

sudo rm -f /etc/systemd/system/prompts-chat-sync.timer
sudo rm -f /etc/systemd/system/prompts-chat-sync.service
sudo systemctl daemon-reload

service_load=$(systemctl show prompts-chat-sync.service -p LoadState --value)
timer_load=$(systemctl show prompts-chat-sync.timer -p LoadState --value)
printf 'prompts-chat-sync.service LoadState=%s\n' "$service_load"
printf 'prompts-chat-sync.timer LoadState=%s\n' "$timer_load"
[ "$service_load" = not-found ]
[ "$timer_load" = not-found ]

timers=$(systemctl list-timers prompts-chat-sync.timer --all --no-legend)
case "$timers" in
  *prompts-chat-sync.timer*)
    echo 'prompt sync timer is still listed after rollback' >&2
    exit 1
    ;;
esac
```

Waiting for the active oneshot to finish avoids interrupting the seed, which is not wrapped in one overall transaction. This rollback does not stop the prompts.chat Web or database containers and does not delete imported prompts or the PostgreSQL volume.
