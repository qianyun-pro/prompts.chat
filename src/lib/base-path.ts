export const APP_BASE_PATH = "/prompts";

function hasBasePath(value: string): boolean {
  return value === APP_BASE_PATH
    || value.startsWith(`${APP_BASE_PATH}/`)
    || value.startsWith(`${APP_BASE_PATH}?`)
    || value.startsWith(`${APP_BASE_PATH}#`);
}

export function withBasePath(value: string): string {
  if (!value.startsWith("/") || value.startsWith("//")) return value;
  if (hasBasePath(value)) return value;
  return `${APP_BASE_PATH}${value}`;
}

export function withoutBasePath(value: string): string {
  if (value === APP_BASE_PATH) return "/";
  if (value.startsWith(`${APP_BASE_PATH}/`)) return value.slice(APP_BASE_PATH.length);
  if (value.startsWith(`${APP_BASE_PATH}?`) || value.startsWith(`${APP_BASE_PATH}#`)) {
    return `/${value.slice(APP_BASE_PATH.length)}`;
  }
  return value;
}

export function appFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  return fetch(typeof input === "string" ? withBasePath(input) : input, init);
}
