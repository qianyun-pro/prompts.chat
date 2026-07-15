import { afterEach, describe, expect, it } from "vitest";
import robots from "@/app/robots";

const originalNextAuthUrl = process.env.NEXTAUTH_URL;

afterEach(() => {
  if (originalNextAuthUrl === undefined) {
    delete process.env.NEXTAUTH_URL;
  } else {
    process.env.NEXTAUTH_URL = originalNextAuthUrl;
  }
});

describe("robots sitemap", () => {
  it.each([
    "https://wucodex.bbroot.com/prompts",
    "https://wucodex.bbroot.com/prompts/",
  ])("appends the sitemap once to NEXTAUTH_URL %s", (baseUrl) => {
    process.env.NEXTAUTH_URL = baseUrl;

    expect(robots().sitemap).toBe(
      "https://wucodex.bbroot.com/prompts/sitemap.xml"
    );
  });

  it("uses the production fallback when NEXTAUTH_URL is unset", () => {
    delete process.env.NEXTAUTH_URL;

    expect(robots().sitemap).toBe(
      "https://prompts.chat/prompts/sitemap.xml"
    );
  });
});
