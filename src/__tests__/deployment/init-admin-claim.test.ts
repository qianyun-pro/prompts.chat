import { describe, expect, it, vi } from "vitest";

const INPUT = {
  email: "owner@example.test",
  username: "owner_admin",
  password: "long-enough-test-passphrase",
};

async function loadInitializer() {
  return import("../../../scripts/init-admin.mjs");
}

describe("administrator username claiming", () => {
  it.each([
    ["owner_admin@unclaimed.prompts.chat", true],
    ["OWNER_ADMIN@UNCLAIMED.PROMPTS.CHAT", false],
    ["owner_admin@prompts.chat", false],
    ["owner@example.test", false],
  ])("classifies exact placeholder email %s", async (currentEmail, expected) => {
    const { isClaimableUnclaimedUsernameOwner } = await loadInitializer();

    expect(isClaimableUnclaimedUsernameOwner(INPUT.username, currentEmail)).toBe(expected);
  });

  it("claims the exact unclaimed username owner by id", async () => {
    const { initializeAdministrator } = await loadInitializer();
    const findUnique = vi.fn()
      .mockResolvedValueOnce({
        id: "unclaimed-user-id",
        email: "owner_admin@unclaimed.prompts.chat",
      })
      .mockResolvedValueOnce(null);
    const update = vi.fn().mockResolvedValue({
      email: INPUT.email,
      username: INPUT.username,
    });
    const upsert = vi.fn();
    const client = { user: { findUnique, update, upsert } };

    const administrator = await initializeAdministrator(client, INPUT);

    expect(findUnique).toHaveBeenNthCalledWith(1, {
      where: { username: INPUT.username },
      select: { id: true, email: true },
    });
    expect(findUnique).toHaveBeenNthCalledWith(2, {
      where: { email: INPUT.email },
      select: { id: true },
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: "unclaimed-user-id" },
      data: {
        email: INPUT.email,
        username: INPUT.username,
        name: "Site Administrator",
        password: expect.stringMatching(/^\$2[aby]\$12\$/),
        role: "ADMIN",
        locale: "zh",
      },
      select: { email: true, username: true },
    });
    expect(upsert).not.toHaveBeenCalled();
    expect(administrator).toEqual({ email: INPUT.email, username: INPUT.username });
  });

  it("preserves and rejects a same-username real-domain account", async () => {
    const { initializeAdministrator } = await loadInitializer();
    const update = vi.fn();
    const upsert = vi.fn();
    const client = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: "claimed-user-id",
          email: "owner_admin@prompts.chat",
        }),
        update,
        upsert,
      },
    };

    const initialization = initializeAdministrator(client, INPUT);

    await expect(initialization).rejects.toThrow("Administrator account conflicts with an existing user.");
    expect(update).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it("rejects an unclaimed username when the requested email belongs to another user", async () => {
    const { initializeAdministrator } = await loadInitializer();
    const update = vi.fn();
    const upsert = vi.fn();
    const client = {
      user: {
        findUnique: vi.fn()
          .mockResolvedValueOnce({
            id: "unclaimed-user-id",
            email: "owner_admin@unclaimed.prompts.chat",
          })
          .mockResolvedValueOnce({ id: "email-owner-id" }),
        update,
        upsert,
      },
    };

    const initialization = initializeAdministrator(client, INPUT);

    await expect(initialization).rejects.toThrow("Administrator account conflicts with an existing user.");
    expect(update).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });
});
