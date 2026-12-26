import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/client";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const slugs = (new URL(request.url).searchParams.get("slugs") || "")
    .split(",")
    .map((slug) => slug.trim())
    .filter(Boolean)
    .slice(0, 50);

  if (slugs.length === 0) return NextResponse.json({ dates: {} });

  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select("id, slug, release_date")
    .in("slug", slugs);

  const dates: Record<string, string> = {};
  for (const row of data || []) {
    if (row.release_date) {
      dates[String(row.slug)] = String(row.release_date);
      dates[String(row.id)] = String(row.release_date);
    }
  }

  return NextResponse.json({ dates });
}
