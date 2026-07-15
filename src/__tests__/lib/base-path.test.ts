import { describe, expect, it } from "vitest";
import { withBasePath, withoutBasePath } from "@/lib/base-path";

describe("base-path helpers", () => {
  it("prefixes root-relative application paths", () => {
    expect(withBasePath("/api/health")).toBe("/prompts/api/health");
    expect(withBasePath("/")).toBe("/prompts/");
  });
  it("does not double-prefix paths", () => {
    expect(withBasePath("/prompts/api/health")).toBe("/prompts/api/health");
  });
  it("leaves external, anchor, and relative values unchanged", () => {
    expect(withBasePath("https://example.com/a")).toBe("https://example.com/a");
    expect(withBasePath("#section")).toBe("#section");
    expect(withBasePath("image.png")).toBe("image.png");
  });
  it("strips the prefix exactly once", () => {
    expect(withoutBasePath("/prompts/embed")).toBe("/embed");
    expect(withoutBasePath("/embed")).toBe("/embed");
  });
});
