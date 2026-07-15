import { describe, expect, it } from "vitest";

describe("import-managed account classification", () => {
  it.each([
    ["a new author", "new_author", null, false],
    [
      "a current unclaimed author",
      "community_author",
      { email: " COMMUNITY_AUTHOR@UNCLAIMED.PROMPTS.CHAT " },
      true,
    ],
    ["a same-username real-domain administrator", "admin", { email: "admin@prompts.chat" }, false],
    [
      "a same-username real-domain author",
      "community_author",
      { email: "community_author@prompts.chat" },
      false,
    ],
    ["a claimed OAuth account", "community_author", { email: "author@example.test" }, false],
    ["a local credential account", "community_author", { email: "local@example.test" }, false],
  ])("classifies %s", async (_label, username, account, expected) => {
    const { isImportManagedAccount } = await import("../../../prisma/seed-helpers");

    expect(isImportManagedAccount(username, account)).toBe(expected);
  });
});
