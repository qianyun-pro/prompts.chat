export function toCanonicalAssetUrl(baseUrl: string, assetUrl: string): string {
  if (!assetUrl.startsWith("/") || assetUrl.startsWith("//")) {
    return assetUrl;
  }

  return `${new URL(baseUrl).origin}${assetUrl}`;
}
