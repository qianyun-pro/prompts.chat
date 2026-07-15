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

  it("uses the complete safe author state for new and import-managed accounts", () => {
    const source = readSource("prisma/seed.ts");
    const sourceFile = ts.createSourceFile(
      "prisma/seed.ts",
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );
    let importedAuthorData: ts.ObjectLiteralExpression | undefined;
    const mutationData = new Map<string, string>();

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
        && ["prisma.user.create", "prisma.user.update"].includes(
          node.expression.getText(sourceFile)
        )
        && node.arguments[0]
        && ts.isObjectLiteralExpression(node.arguments[0])
      ) {
        const dataProperty = node.arguments[0].properties.find(
          (property): property is ts.PropertyAssignment =>
            ts.isPropertyAssignment(property)
            && property.name.getText(sourceFile) === "data"
        );
        mutationData.set(
          node.expression.getText(sourceFile),
          dataProperty?.initializer.getText(sourceFile) ?? ""
        );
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
    expect(Object.fromEntries(mutationData)).toEqual({
      "prisma.user.create": "importedAuthorData",
      "prisma.user.update": "importedAuthorData",
    });
  });

  it("sanitizes import-managed accounts without overwriting claimed accounts", () => {
    const source = readSource("prisma/seed.ts");

    expect(source).toContain(
      'import { isImportManagedAccount } from "./seed-helpers";'
    );
    expect(source).toContain("const existingUser = await prisma.user.findUnique(");
    expect(source).toContain("if (!existingUser)");
    expect(source).toContain("else if (isImportManagedAccount(username, existingUser))");
    expect(source).toContain("authorId = existingUser.id;");
    expect(source).not.toContain("prisma.user.upsert(");
  });

  it("creates prompts and initial versions in the same transaction", () => {
    const source = readSource("prisma/seed.ts");
    const sourceFile = ts.createSourceFile(
      "prisma/seed.ts",
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );
    let transactionCallback: ts.ArrowFunction | undefined;

    function visit(node: ts.Node): void {
      if (
        ts.isCallExpression(node)
        && node.expression.getText(sourceFile) === "prisma.$transaction"
        && node.arguments[0]
        && ts.isArrowFunction(node.arguments[0])
      ) {
        transactionCallback = node.arguments[0];
      }

      ts.forEachChild(node, visit);
    }

    visit(sourceFile);

    expect(transactionCallback, "missing interactive transaction").toBeDefined();
    const callbackSource = transactionCallback!.body.getText(sourceFile);
    expect(callbackSource.match(/tx\.prompt\.create\(/g)).toHaveLength(1);
    expect(callbackSource.match(/tx\.promptVersion\.create\(/g)).toHaveLength(1);
    expect(source).not.toContain("prisma.prompt.create(");
    expect(source).not.toContain("prisma.promptVersion.create(");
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

    expect(source).toContain('import { z } from "zod"');
    expect(source).toContain('requireEnv("ADMIN_EMAIL")');
    expect(source).toContain('requireEnv("ADMIN_USERNAME")');
    expect(source).toContain('requireEnv("ADMIN_PASSWORD")');
    expect(source).toMatch(/password\.length\s*<\s*16/);
    expect(source).toContain(".email()");
    expect(source).toContain("bcrypt.truncates(password)");
    expect(source).toMatch(/toLowerCase\(\)/);
    expect(source).toMatch(/\^\[a-z0-9_\]\{3,30\}\$/);
  });

  it("never passes a password to console.log", () => {
    const source = readSource("scripts/init-admin.mjs");
    const logCalls = source.match(/console\.log\([\s\S]*?\);/g) ?? [];

    expect(logCalls.join("\n")).not.toMatch(/password/i);
  });

  it("rejects a short password before accessing the database", () => {
    const result = runInitAdmin({
      ADMIN_EMAIL: "owner@example.test",
      ADMIN_USERNAME: "owner_admin",
      ADMIN_PASSWORD: "too-short",
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/invalid administrator input/i);
    expect(`${result.stdout}\n${result.stderr}`).not.toContain("too-short");
  });

  it("rejects an invalid normalized username before accessing the database", () => {
    const result = runInitAdmin({
      ADMIN_EMAIL: "owner@example.test",
      ADMIN_USERNAME: "Not Allowed",
      ADMIN_PASSWORD: "long-enough-test-passphrase",
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/invalid administrator input/i);
    expect(`${result.stdout}\n${result.stderr}`).not.toContain("Not Allowed");
  });

  it("rejects a consecutive-dot email without echoing administrator input", () => {
    const email = "owner..admin@example.test";
    const password = "long-enough-test-passphrase";
    const result = runInitAdmin({
      ADMIN_EMAIL: email,
      ADMIN_USERNAME: "owner_admin",
      ADMIN_PASSWORD: password,
    });
    const output = `${result.stdout}\n${result.stderr}`;

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/invalid administrator input/i);
    expect(output).not.toContain(email);
    expect(output).not.toContain(password);
  });

  it("rejects ASCII control characters without echoing administrator input", () => {
    const email = "owner\u0007@example.test";
    const password = "long-enough-test-passphrase";
    const result = runInitAdmin({
      ADMIN_EMAIL: email,
      ADMIN_USERNAME: "owner_admin",
      ADMIN_PASSWORD: password,
    });
    const output = `${result.stdout}\n${result.stderr}`;

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/invalid administrator input/i);
    expect(output).not.toContain(email);
    expect(output).not.toContain(password);
  });

  it("rejects passwords that bcrypt would truncate without echoing them", () => {
    const password = "x".repeat(73);
    const result = runInitAdmin({
      ADMIN_EMAIL: "owner@example.test",
      ADMIN_USERNAME: "owner_admin",
      ADMIN_PASSWORD: password,
    });
    const output = `${result.stdout}\n${result.stderr}`;

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/invalid administrator input/i);
    expect(output).not.toContain(password);
  });
});
