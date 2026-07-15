import { afterEach, describe, expect, it, vi } from "vitest";
import { appFetch, withBasePath, withoutBasePath } from "@/lib/base-path";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("base-path helpers", () => {
  it("prefixes root-relative application paths", () => {
    expect(withBasePath("/api/health")).toBe("/prompts/api/health");
    expect(withBasePath("/")).toBe("/prompts/");
  });
  it("does not double-prefix paths", () => {
    expect(withBasePath("/prompts/api/health")).toBe("/prompts/api/health");
  });
  it("does not double-prefix a query on the base path", () => {
    expect(withBasePath("/prompts?tab=all")).toBe("/prompts?tab=all");
  });
  it("does not double-prefix a hash on the base path", () => {
    expect(withBasePath("/prompts#top")).toBe("/prompts#top");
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
  it("strips the prefix from a query on the base path", () => {
    expect(withoutBasePath("/prompts?tab=all")).toBe("/?tab=all");
  });
  it("strips the prefix from a hash on the base path", () => {
    expect(withoutBasePath("/prompts#top")).toBe("/#top");
  });

  it("prefixes string fetch inputs and forwards init", async () => {
    const response = new Response();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    const init: RequestInit = { method: "POST" };

    await expect(appFetch("/api/health", init)).resolves.toBe(response);
    expect(fetchMock).toHaveBeenCalledWith("/prompts/api/health", init);
  });

  it("passes URL and Request fetch inputs unchanged", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const url = new URL("https://example.com/api/health");
    const request = new Request("https://example.com/api/health");

    await appFetch(url);
    await appFetch(request);

    expect(fetchMock).toHaveBeenNthCalledWith(1, url, undefined);
    expect(fetchMock).toHaveBeenNthCalledWith(2, request, undefined);
  });
});
