import { NextRequest, NextResponse } from "next/server";
import { withBasePath, withoutBasePath } from "@/lib/base-path";

export function proxy(request: NextRequest) {
  const hasNextBasePath = request.nextUrl.basePath.length > 0;
  const pathname = hasNextBasePath
    ? request.nextUrl.pathname
    : withoutBasePath(request.nextUrl.pathname);

  // Rewrite .prompt.md and .prompt.yml requests to the raw API route
  if (pathname.startsWith("/prompts/") && (pathname.endsWith(".prompt.md") || pathname.endsWith(".prompt.yml"))) {
    const id = pathname.slice("/prompts/".length);
    const url = request.nextUrl.clone();
    url.pathname = hasNextBasePath
      ? `/api/prompts/${id}/raw`
      : withBasePath(`/api/prompts/${id}/raw`);
    return NextResponse.rewrite(url);
  }

  // Add pathname header for layout detection
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", pathname);

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
