import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/db/client";

export const dynamic = "force-dynamic";

async function siteUrl() {
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") || h.get("host");
    const proto = h.get("x-forwarded-proto") || "https";
    if (host) return `${proto}://${host}`.replace(/\/+$/, "");
  } catch {
    // fall through
  }
  const env = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (env) return env.replace(/\/+$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercel) return `https://${vercel.replace(/\/+$/, "")}`;
  return "http://localhost:3000";
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = await siteUrl();
  const now = new Date();

  const staticRoutes: MetadataRoute.Sitemap = [
    "",
    "/movies",
    "/series",
    "/genres",
    "/trending",
    "/top-rated",
    "/new-releases",
    "/new-release",
    "/collections",
    "/upcoming",
    "/now-playing",
    "/airing-today",
    "/years",
    "/countries",
    "/networks",
  ].map((path) => ({
    url: `${base}${path || "/"}`,
    lastModified: now,
    changeFrequency: path === "" ? "daily" : "weekly",
    priority: path === "" ? 1 : path === "/movies" || path === "/series" ? 0.9 : 0.7,
  }));

  try {
    const db = createAdminClient();
    const [{ data: movies }, { data: genres }, { data: categories }] = await Promise.all([
      db.from("movies").select("slug, updated_at").eq("published", true).limit(5000),
      db.from("genres").select("slug").limit(500),
      db.from("categories").select("slug").eq("is_active", true).limit(200),
    ]);

    const movieRoutes: MetadataRoute.Sitemap = (movies || [])
      .filter((m) => m.slug)
      .map((m) => ({
        url: `${base}/watch/${m.slug}`,
        lastModified: m.updated_at ? new Date(m.updated_at) : now,
        changeFrequency: "weekly",
        priority: 0.8,
      }));

    const genreRoutes: MetadataRoute.Sitemap = (genres || [])
      .filter((g) => g.slug)
      .map((g) => ({
        url: `${base}/genre/${g.slug}`,
        lastModified: now,
        changeFrequency: "weekly",
        priority: 0.6,
      }));

    const categoryRoutes: MetadataRoute.Sitemap = (categories || [])
      .filter((c) => c.slug)
      .map((c) => ({
        url: `${base}/movies?category=${encodeURIComponent(c.slug)}`,
        lastModified: now,
        changeFrequency: "weekly",
        priority: 0.6,
      }));

    return [...staticRoutes, ...movieRoutes, ...genreRoutes, ...categoryRoutes];
  } catch {
    return staticRoutes;
  }
}
