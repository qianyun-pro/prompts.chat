import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { APP_BASE_PATH } from "@/lib/base-path";

function createBasePathRequest(pathname: string): NextRequest {
  return new NextRequest(`https://host${APP_BASE_PATH}${pathname}`, {
    nextConfig: { basePath: APP_BASE_PATH },
  });
}

describe("deployment proxy", () => {
  it.each(["prompt.md", "prompt.yml"])(
    "rewrites %s routes exactly once when NextURL has a base path",
    (extension) => {
      const id = `42_x.${extension}`;
      const request = createBasePathRequest(`/prompts/${id}`);

      expect(request.nextUrl.basePath).toBe(APP_BASE_PATH);
      expect(request.nextUrl.pathname).toBe(`/prompts/${id}`);

      const response = proxy(request);

      expect(response.headers.get("x-middleware-rewrite")).toBe(
        `https://host${APP_BASE_PATH}/api/prompts/${id}/raw`
      );
    }
  );

  it("keeps the stripped pathname for normal base-path routes", () => {
    const response = proxy(createBasePathRequest("/embed"));

    expect(response.headers.get("x-middleware-request-x-pathname")).toBe(
      "/embed"
    );
  });

  it("supports prefixed pathnames when NextURL has no base path metadata", () => {
    const request = new NextRequest(
      `https://host${APP_BASE_PATH}/prompts/legacy.prompt.md`
    );

    const response = proxy(request);

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      `https://host${APP_BASE_PATH}/api/prompts/legacy.prompt.md/raw`
    );
  });
});
