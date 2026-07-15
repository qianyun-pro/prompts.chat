import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

function readSource(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

function runInitAdmin(overrides: Record<string, string | undefined>) {
  const env = { ...process.env };

  for (const key of ["ADMIN_EMAIL", "ADMIN_USERNAME", "ADMIN_PASSWORD"] as const) {
    delete env[key];
  }

  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }

  return spawnSync(process.execPath, [resolve(process.cwd(), "scripts/init-admin.mjs")], {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
  });
}

describe("production seed security", () => {
  it("contains no seeded login credentials", () => {
    const source = readSource("prisma/seed.ts");

    expect(source).not.toContain("password123");
    expect(source).not.toContain("admin@prompts.chat");
  });

  it("imports authors as unclaimed passwordless users", () => {
    const source = readSource("prisma/seed.ts");

    expect(source).toContain("@unclaimed.prompts.chat");
    expect(source).toMatch(/password:\s*null/);
    expect(source).not.toContain('username === "admin"');
    expect(source).not.toContain('from "bcryptjs"');
  });

  it("applies the full safe imported-author state to create and update", () => {
    const source = readSource("prisma/seed.ts");
    const sourceFile = ts.createSourceFile(
      "prisma/seed.ts",
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );
    let importedAuthorData: ts.ObjectLiteralExpression | undefined;
    let authorUpsert: ts.ObjectLiteralExpression | undefined;

    function visit(node: ts.Node): void {
      if (
        ts.isVariableDeclaration(node)
        && ts.isIdentifier(node.name)
        && node.name.text === "importedAuthorData"
        && node.initializer
        && ts.isObjectLiteralExpression(node.initializer)
      ) {
        importedAuthorData = node.initializer;
      }

      if (
        ts.isCallExpression(node)
        && node.expression.getText(sourceFile) === "prisma.user.upsert"
        && node.arguments[0]
        && ts.isObjectLiteralExpression(node.arguments[0])
      ) {
        authorUpsert = node.arguments[0];
      }

      ts.forEachChild(node, visit);
    }

    visit(sourceFile);

    expect(importedAuthorData, "missing importedAuthorData object").toBeDefined();
    const importedFields = Object.fromEntries(
      importedAuthorData!.properties
        .filter(ts.isPropertyAssignment)
        .map((property) => [property.name.getText(sourceFile), property.initializer.getText(sourceFile)])
    );

    expect(importedFields).toEqual({
      email: "`${username}@unclaimed.prompts.chat`",
      username: "author.username",
      name: "author.name",
      avatar: "author.avatar",
      password: "null",
      role: '"USER" as const',
      locale: '"en"',
    });

    expect(authorUpsert, "missing author upsert").toBeDefined();
    const upsertBranches = Object.fromEntries(
      authorUpsert!.properties
        .filter(ts.isPropertyAssignment)
        .filter((property) => ["update", "create"].includes(property.name.getText(sourceFile)))
        .map((property) => [property.name.getText(sourceFile), property.initializer.getText(sourceFile)])
    );

    expect(upsertBranches).toEqual({
      update: "importedAuthorData",
      create: "importedAuthorData",
    });
  });

  it("accepts repeat seeds and fails only when the database has no prompts", () => {
    const source = readSource("prisma/seed.ts");

    expect(source).toMatch(/await prisma\.prompt\.count\(\)/);
    expect(source).toMatch(/if \(promptCount === 0\)/);
    expect(source).not.toMatch(/promptsCreated\s*===\s*0/);
  });

  it("removes the legacy admin reset command and source", () => {
    const packageJson = JSON.parse(readSource("package.json")) as {
      scripts?: Record<string, string>;
    };

    expect(packageJson.scripts).not.toHaveProperty("db:resetadmin");
    expect(existsSync(resolve(process.cwd(), "prisma/reset-admin.ts"))).toBe(false);
  });
});

describe("one-time administrator initialization", () => {
  it("requires and validates administrator inputs", () => {
    const source = readSource("scripts/init-admin.mjs");

    expect(source).toContain('requireEnv("ADMIN_EMAIL")');
    expect(source).toContain('requireEnv("ADMIN_USERNAME")');
    expect(source).toContain('requireEnv("ADMIN_PASSWORD")');
    expect(source).toMatch(/password\.length\s*<\s*16/);
    expect(source).toMatch(/toLowerCase\(\)/);
    expect(source).toMatch(/\^\[a-z0-9_\]\{3,30\}\$/);
  });

  it("never passes a password to console.log", () => {
    const source = readSource("scripts/init-admin.mjs");
    const logCalls = source.match(/console\.log\([^;]*\);/gs) ?? [];

    expect(logCalls.join("\n")).not.toMatch(/password/i);
  });

  it("rejects a short password before accessing the database", () => {
    const result = runInitAdmin({
      ADMIN_EMAIL: "owner@example.test",
      ADMIN_USERNAME: "owner_admin",
      ADMIN_PASSWORD: "too-short",
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/at least 16 characters/i);
    expect(`${result.stdout}\n${result.stderr}`).not.toContain("too-short");
  });

  it("rejects an invalid normalized username before accessing the database", () => {
    const result = runInitAdmin({
      ADMIN_EMAIL: "owner@example.test",
      ADMIN_USERNAME: "Not Allowed",
      ADMIN_PASSWORD: "long-enough-test-passphrase",
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/username/i);
    expect(result.stderr).toMatch(/lowercase letters, digits, and underscores/i);
  });
});
