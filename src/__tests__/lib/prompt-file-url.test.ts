import { describe, expect, it } from "vitest";
import { buildPromptFileUrl } from "@/lib/prompt-file-url";

describe("buildPromptFileUrl", () => {
  it("builds a public prompt file URL with deployment and business paths", () => {
    expect(
      buildPromptFileUrl(
        "https://wucodex.bbroot.com",
        "42_slug",
        "prompt",
        "md"
      )
    ).toBe(
      "https://wucodex.bbroot.com/prompts/prompts/42_slug.prompt.md"
    );
  });

  it("normalizes a trailing slash on the origin", () => {
    expect(
      buildPromptFileUrl(
        "https://wucodex.bbroot.com/",
        "42_slug",
        "SKILL",
        "yml"
      )
    ).toBe(
      "https://wucodex.bbroot.com/prompts/prompts/42_slug.SKILL.yml"
    );
  });
});
