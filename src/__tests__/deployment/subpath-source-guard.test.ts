import { existsSync, readFileSync, readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SCOPED_FILES = [
  "src/lib/auth/index.ts",
  "src/components/providers/index.tsx",
  "src/components/auth/oauth-button.tsx",
  "src/components/layout/header.tsx",
  "src/app/layout.tsx",
  "src/app/manifest.ts",
  "src/app/robots.ts",
  "src/proxy.ts",
  "src/app/(auth)/login/page.tsx",
  "src/app/embed/page.tsx",
  "src/app/brand/page.tsx",
  "src/app/book/page.tsx",
  "src/app/page.tsx",
  "src/app/docs/self-hosting/page.tsx",
  "src/lib/config/index.ts",
  "src/lib/plugins/widgets/book.tsx",
  "src/lib/plugins/widgets/commandcode.ts",
  "src/lib/plugins/widgets/coderabbit.ts",
  "src/lib/plugins/media-generators/fal.ts",
  "src/lib/plugins/media-generators/wiro.ts",
] as const;

const ROOT_RELATIVE_RESOURCE_PATTERNS = [
  /\bsrc\s*=\s*["'`]\/(?!\/)/,
  /\bsrc\s*=\s*\{\s*(?!withBasePath\()[^}\r\n]*["'`]\/(?!\/)/,
  /\bdownloadUrl\s*=\s*["'`]\/(?!\/)/,
  /\bcallbackUrl\s*:\s*["'`]\/(?!\/)/,
  /<a\b[^>]*\bhref\s*=\s*["'`]\/(?!\/)/,
  /\b(?:icon|apple|shortcut|manifest|url|logo|logoDark|favicon|cover)\s*:\s*["'`]\/(?!\/)/,
  /\bimages\s*:\s*(?:["'`]\/(?!\/)|\[\s*["'`]\/(?!\/))/,
] as const;

function readSource(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

function componentSourceFiles(directory = resolve(process.cwd(), "src/components")): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);

    if (entry.isDirectory()) return componentSourceFiles(path);
    if (!/\.tsx?$/.test(entry.name)) return [];

    const relativePath = relative(process.cwd(), path).replaceAll("\\", "/");
    return relativePath === "src/components/developers/embed-examples.ts"
      ? []
      : [relativePath];
  });
}

describe("subpath source guard", () => {
  it("configures NextAuth and SessionProvider with the application base path", () => {
    const authSource = readSource("src/lib/auth/index.ts");

    expect(authSource).toContain(
      'basePath: withBasePath("/api/auth")'
    );
    expect(authSource).toContain('signIn: withBasePath("/login")');
    expect(authSource).toContain('signUp: withBasePath("/register")');
    expect(authSource).toContain('error: withBasePath("/login")');
    expect(readSource("src/components/providers/index.tsx")).toContain(
      '<SessionProvider basePath={`${APP_BASE_PATH}/api/auth`}>'
    );
  });

  it("passes dynamic provider logos through the base path helper", () => {
    expect(readSource("src/components/auth/oauth-button.tsx")).toContain(
      "src={withBasePath(iconUrl)}"
    );
  });

  it("passes configured sponsor logos through the base path helper", () => {
    const source = readSource("src/app/page.tsx");

    expect(source).toContain("logo={withBasePath(sponsor.logo)}");
    expect(source).toContain("withBasePath(sponsor.darkLogo)");
  });

  it("uses the canonical asset helper for every structured-data logo", () => {
    const source = readSource("src/components/seo/structured-data.tsx");

    expect(
      source.match(
        /toCanonicalAssetUrl\(baseUrl, config\.branding\.logo\)/g
      )
    ).toHaveLength(3);
  });

  it("normalizes proxy paths before classification and rewrites", () => {
    const source = readSource("src/proxy.ts");

    expect(source).toContain(
      "const hasNextBasePath = request.nextUrl.basePath.length > 0;"
    );
    expect(source).toContain(
      ": withoutBasePath(request.nextUrl.pathname);"
    );
    expect(source).toContain(
      "? `/api/prompts/${id}/raw`"
    );
    expect(source).toContain(
      ": withBasePath(`/api/prompts/${id}/raw`);"
    );
    expect(source).toContain('requestHeaders.set("x-pathname", pathname);');
  });

  it("hides registration when credentials registration is disabled", () => {
    expect(readSource("src/app/(auth)/login/page.tsx")).toContain(
      "hasCredentials && config.auth.allowRegistration"
    );
  });

  it("prefixes robots application paths and resolved branding resources", () => {
    const robotsSource = readSource("src/app/robots.ts");
    const configSource = readSource("src/lib/config/index.ts");

    expect(robotsSource).toContain('allow: withBasePath("/")');
    expect(robotsSource).toContain('withBasePath("/api/")');
    expect(robotsSource).toContain('withBasePath("/register")');
    expect(robotsSource).toContain('sitemap: `${baseUrl}/sitemap.xml`');
    expect(robotsSource).not.toMatch(/sitemap:[^\n]*withBasePath/);
    expect(configSource).toMatch(/logo:\s*withBasePath\(/);
    expect(configSource).toMatch(/logoDark:\s*[^\n]*withBasePath\(/);
    expect(configSource).toMatch(/favicon:\s*withBasePath\(/);
  });

  it("defines a subpath-aware web app manifest", () => {
    const manifestPath = "src/app/manifest.ts";

    expect(existsSync(resolve(process.cwd(), manifestPath))).toBe(true);
    const source = readSource(manifestPath);
    expect(source).toContain('start_url: withBasePath("/")');
    expect(source).toContain(
      'src: withBasePath("/favicon/web-app-manifest-192x192.png")'
    );
    expect(source).toContain(
      'src: withBasePath("/favicon/web-app-manifest-512x512.png")'
    );
  });

  it("does not expose root-relative browser resources or auth callbacks", () => {
    const violations = SCOPED_FILES.flatMap((relativePath) =>
      readSource(relativePath)
        .split(/\r?\n/)
        .flatMap((line, index) =>
          ROOT_RELATIVE_RESOURCE_PATTERNS.some((pattern) => pattern.test(line))
            ? [`${relativePath}:${index + 1}: ${line.trim()}`]
            : []
        )
    );

    expect(violations, violations.join("\n")).toEqual([]);
  });

  it("does not use root-relative paths in raw HTML anchors", () => {
    const violations = SCOPED_FILES.flatMap((relativePath) => {
      const source = readSource(relativePath);
      return Array.from(source.matchAll(/<a\b[^>]*\bhref\s*=\s*["'`]\/(?!\/)/g)).map(
        (match) => {
          const line = source.slice(0, match.index).split(/\r?\n/).length;
          return `${relativePath}:${line}`;
        }
      );
    });

    expect(violations, violations.join("\n")).toEqual([]);
  });

  it("does not use root-relative browser API URLs in components", () => {
    const rootApiUrl = `["'\\\`]\\/api(?:\\/|\\?|["'\\\`])`;
    const patterns = [
      new RegExp(`\\bfetch\\s*\\(\\s*${rootApiUrl}`, "g"),
      new RegExp(`\\bnew\\s+EventSource\\s*\\(\\s*${rootApiUrl}`, "g"),
      new RegExp(
        `\\b(?:const|let|var)\\s+\\w+\\s*=\\s*(?:${rootApiUrl}|[^;?()]+?\\?\\s*${rootApiUrl})`,
        "g"
      ),
    ];
    const violations = componentSourceFiles().flatMap((relativePath) => {
      const source = readSource(relativePath);
      return patterns.flatMap((pattern) =>
        Array.from(source.matchAll(pattern), (match) => {
          const lineNumber = source.slice(0, match.index).split(/\r?\n/).length;
          const line = source.split(/\r?\n/)[lineNumber - 1];
          return `${relativePath}:${lineNumber}: ${line.trim()}`;
        })
      );
    });

    expect(violations, violations.join("\n")).toEqual([]);
  });
});
