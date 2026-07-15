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

## 5. Prepare and install the Nginx candidate

Copy the exact live file to a candidate and edit only the candidate:

```sh
candidate=/tmp/wucodex.prompts.candidate
sudo cp /etc/nginx/sites-enabled/wucodex "$candidate"
sudoedit "$candidate"
```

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

If `sudo nginx -T 2>&1 | grep -q 'connection_upgrade'` does not find an existing definition, use `proxy_set_header Connection "upgrade";` for the final line instead. Require the diff to show only that location block:

```sh
sudo diff -u /etc/nginx/sites-enabled/wucodex "$candidate"
```

Use the `backup` path recorded in step 1. Install the candidate, validate the complete Nginx configuration, reload only after success, and immediately restore the backup if validation fails:

```sh
sudo install -o root -g root -m 0644 "$candidate" /etc/nginx/sites-enabled/wucodex
if sudo nginx -t; then
  sudo nginx -s reload
else
  sudo install -o root -g root -m 0644 "$backup" /etc/nginx/sites-enabled/wucodex
  sudo nginx -t
  exit 1
fi
sudo /opt/prompts-chat/source/ops/smoke-test.sh https://wucodex.bbroot.com/prompts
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

Pass the absolute timestamped backup path recorded in step 1:

```sh
sudo /opt/prompts-chat/source/ops/rollback.sh \
  /etc/nginx/backups/prompts-chat/wucodex.YYYYMMDDTHHMMSSZ
```

Rollback restores only `/etc/nginx/sites-enabled/wucodex`, validates and reloads Nginx, then stops only Compose project `prompts-chat`. It does not remove the database volume, images, networks, or any other Compose project.
