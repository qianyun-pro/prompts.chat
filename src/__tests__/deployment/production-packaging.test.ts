import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

function readSource(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

describe("isolated production Compose package", () => {
  it("defines only the private prompts database and loopback-bound web service", () => {
    const compose = parse(readSource("compose.production.yml")) as {
      name: string;
      services: Record<string, { ports?: string[]; networks?: string[] }>;
      volumes: Record<string, { name?: string }>;
      networks: Record<string, { driver?: string }>;
    };

    expect(compose.name).toBe("prompts-chat");
    expect(Object.keys(compose.services).sort()).toEqual(["db", "web"]);
    expect(compose.services.db.ports).toBeUndefined();
    expect(compose.services.web.ports).toEqual(["127.0.0.1:4444:3000"]);
    expect(compose.services.db.networks).toEqual(["prompts_internal"]);
    expect(compose.services.web.networks).toEqual(["prompts_internal"]);
    expect(compose.networks.prompts_internal.driver).toBe("bridge");
    expect(compose.volumes.prompts_chat_postgres_data.name).toBe(
      "prompts_chat_postgres_data"
    );
  });

  it("builds and checks the application under /prompts", () => {
    const dockerfile = readSource("docker/Dockerfile");
    const nextConfig = readSource("next.config.ts");

    expect(nextConfig).toContain("skipTrailingSlashRedirect: true");
    expect(dockerfile).toContain("ARG NEXT_PUBLIC_BASE_PATH=/prompts");
    expect(dockerfile).toContain("ENV NEXT_PUBLIC_BASE_PATH=$NEXT_PUBLIC_BASE_PATH");
    expect(dockerfile).toContain("COPY --from=builder --chown=nextjs:nodejs /app/scripts/init-admin.mjs ./scripts/init-admin.mjs");
    expect(dockerfile).toContain("npm install --no-save prisma@6.19 dotenv tsx@4.21.0");
    expect(dockerfile).toContain("sed -i 's/\\r$//' ./entrypoint.sh");
    expect(dockerfile).toContain("ENV NEXT_PUBLIC_BASE_PATH=/prompts");
    expect(dockerfile).toContain(
      "CMD curl -fsS http://localhost:3000/prompts/api/health || exit 1"
    );
  });
});

describe("project-scoped operational scripts", () => {
  it("backs up only the prompts database with private permissions", () => {
    const backup = readSource("ops/backup-db.sh");

    expect(backup).toContain("OUT=/opt/prompts-chat/backups");
    expect(backup).toContain("umask 077");
    expect(backup).toContain("docker compose -p prompts-chat");
    expect(backup).toContain("exec -T db pg_dump -U prompts -d prompts -Fc");
    expect(backup).toContain('PARTIAL=$(mktemp "$OUT/.prompts-$STAMP.XXXXXX.partial")');
    expect(backup).toContain("trap cleanup EXIT");
    expect(backup).toContain("trap 'exit 1' HUP INT TERM");
    expect(backup).toContain('mv "$PARTIAL" "$FINAL"');
    expect(backup).toContain('chmod 600 "$OUT/prompts-$STAMP.dump"');
    expect(backup).not.toContain('> "$OUT/prompts-$STAMP.dump"');
    expect(backup).not.toMatch(/\bdocker\s+volume\b/);
  });

  it("checks the subpath routes, registration guard, root isolation, and assets", () => {
    const smoke = readSource("ops/smoke-test.sh");

    expect(smoke).toContain('BASE=${1:-https://wucodex.bbroot.com/prompts}');
    expect(smoke).toContain('"$BASE/api/health"');
    expect(smoke).toContain("'\"database\":\"connected\"'");
    expect(smoke).toContain('"$BASE/login"');
    expect(smoke).toContain('register_headers=$(curl -ksS -D - -o /dev/null "$BASE/register"');
    expect(smoke).toContain('"/prompts/"|"$ORIGIN/prompts/")');
    expect(smoke).toContain("grep -Eq '^HTTP/[^ ]+ 30[12378]'");
    expect(smoke).toContain("--max-redirs 1");
    expect(smoke).toContain('"$ORIGIN/prompts/login"');
    expect(smoke).toContain("registration_disabled");
    expect(smoke).toContain('"$ORIGIN/api/health"');
    expect(smoke).toContain("/prompts/_next/static/[A-Za-z0-9_./-]+\\.(js|css)");
    expect(smoke).toContain("asset_code=$(curl -ksS -o /dev/null -w '%{http_code}'");
    expect(smoke).toContain('[ "$asset_code" = 200 ]');
  });

  it("reloads the website nginx master and stops only this Compose project on rollback", () => {
    const rollback = readSource("ops/rollback.sh");

    expect(rollback).toContain("nginx: master process /usr/sbin/nginx");
    expect(rollback).toContain('kill -HUP "$WEB_NGINX_MASTER"');
    expect(rollback).not.toContain("nginx -s reload");
    expect(rollback).toContain("docker compose -p prompts-chat");
    expect(rollback).not.toMatch(/docker\s+(?:compose\s+)?(?:down|rm|volume)/);
  });
});
