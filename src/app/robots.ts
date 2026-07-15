import { MetadataRoute } from "next";
import { withBasePath } from "@/lib/base-path";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (process.env.NEXTAUTH_URL || "https://prompts.chat").replace(/\/+$/, "");

  return {
    rules: [
      {
        userAgent: "*",
        allow: withBasePath("/"),
        disallow: [
          withBasePath("/api/"),
          withBasePath("/admin/"),
          withBasePath("/settings/"),
          withBasePath("/login"),
          withBasePath("/register"),
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
