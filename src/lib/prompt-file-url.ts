import { APP_BASE_PATH } from "@/lib/base-path";

export function buildPromptFileUrl(
  origin: string,
  promptKey: string,
  filePrefix: "SKILL" | "prompt",
  format: "md" | "yml"
): string {
  const normalizedOrigin = origin.replace(/\/+$/, "");
  return `${normalizedOrigin}${APP_BASE_PATH}/prompts/${promptKey}.${filePrefix}.${format}`;
}
