import { describe, expect, it } from "vitest";
import { toCanonicalAssetUrl } from "@/lib/site-url";

describe("toCanonicalAssetUrl", () => {
  it.each([
    "https://host/prompts",
    "https://host/prompts/",
  ])("uses the URL origin for local root-relative assets with %s", (baseUrl) => {
    expect(toCanonicalAssetUrl(baseUrl, "/prompts/logo.svg")).toBe(
      "https://host/prompts/logo.svg"
    );
  });

  it.each([
    "https://cdn.example.com/logo.svg",
    "//cdn.example.com/logo.svg",
    "data:image/svg+xml;base64,PHN2Zy8+",
  ])("preserves external asset URL %s", (assetUrl) => {
    expect(toCanonicalAssetUrl("https://host/prompts", assetUrl)).toBe(
      assetUrl
    );
  });
});
