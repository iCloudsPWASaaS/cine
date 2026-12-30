"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { canonicalLanguage } from "@/lib/languages";
import {
  ensureDefaultProvidersInRegistry,
  grabAndSaveHindiSourcesFromPage,
  grabAndSaveMovieSources,
} from "@/lib/source-grabber";
import { buildSeoMetadata, mergeSeoMetadata } from "@/lib/seo";
import { createAdminClient } from "@/lib/db/client";
import type { MovieMetadata, MovieSubtitle } from "@/lib/types";
import {
  detectSourceProvider,
  slugify,
  upgradeLegacyGatewayUrl,
  youtubeEmbed,
} from "@/lib/utils";

const ALLOWED_TYPES = ["hls", "mp4", "embed", "youtube", "external"];

function text(formData: FormData, key: string) {
  return String(formData.get(key) || "").trim();
}

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

function done(path: string, message: string): never {
  redirect(`${path}?ok=${encodeURIComponent(message)}`);
}

async function uniqueSlug(base: string, excludeId?: string) {
  const db = createAdminClient();
  const root = slugify(base) || `title-${Date.now().toString(36)}`;
  let candidate = root;

  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const { data } = await db
      .from("movies")
      .select("id")
      .eq("slug", candidate)
      .maybeSingle();
    if (!data || data.id === excludeId) return candidate;
    candidate = `${root}-${attempt + 1}`;
  }

  return `${root}-${Date.now().toString(36)}`;
}

async function hasUpcomingColumn(
  db: ReturnType<typeof createAdminClient>,
) {
  const { error } = await db.from("movies").select("upcoming").limit(1);
  return !error;
}

async function hasCarouselColumn(
  db: ReturnType<typeof createAdminClient>,
) {
  const { error } = await db.from("movies").select("carousel").limit(1);
  return !error;
}

async function parseMovie(formData: FormData, excludeId?: string) {
  const title = text(formData, "title");
  if (!title) throw new Error("Title is required.");

  const slug = await uniqueSlug(text(formData, "slug") || title, excludeId);
  const type = text(formData, "type") === "series" ? "series" : "movie";
  const trailer = text(formData, "trailer_url");
  const categoryIds = Array.from(
    new Set(
      formData
        .getAll("category_ids")
        .map((value) => String(value))
        .filter(Boolean),
    ),
  );

  return {
    payload: {
      title,
      slug,
      type,
      original_title: text(formData, "original_title") || null,
      tagline: text(formData, "tagline") || null,
      overview: text(formData, "overview") || null,
      release_date: text(formData, "release_date") || null,
      runtime: Number(formData.get("runtime")) || null,
      status: text(formData, "status") || null,
      vote_average: formData.get("vote_average")
        ? Number(formData.get("vote_average"))
        : null,
      imdb_id: text(formData, "imdb_id") || null,
      poster_url: text(formData, "poster_url") || null,
      backdrop_url: text(formData, "backdrop_url") || null,
      trailer_url: trailer ? youtubeEmbed(trailer) : null,
      category_id: categoryIds[0] || null,
      featured: formData.get("featured") === "on",
      trending: formData.get("trending") === "on",
      upcoming: formData.get("upcoming") === "on",
      carousel: formData.get("carousel") === "on",
      published: formData.get("published") === "on",
    },
    categoryIds,
    genreIds: formData
      .getAll("genre_ids")
      .map((value) => String(value))
      .filter(Boolean),
  };
}

function metadataWithCategories(
  base: MovieMetadata | null | undefined,
  categoryIds: string[],
): MovieMetadata {
  const metadata: MovieMetadata = { ...(base || {}) };
  if (categoryIds.length > 0) {
    metadata.category_ids = categoryIds;
  } else {
    delete metadata.category_ids;
  }
  return metadata;
}


async function buildManualSeoMetadata(args: {
  db: ReturnType<typeof createAdminClient>;
  payload: {
    title: string;
    original_title: string | null;
    overview: string | null;
    type: "movie" | "series" | string;
    release_date: string | null;
  };
  categoryIds: string[];
  genreIds: string[];
  baseMetadata?: MovieMetadata | null;
}) {
  const [categoryResult, genreResult] = await Promise.all([
    args.categoryIds.length > 0
      ? args.db.from("categories").select("name").in("id", args.categoryIds)
      : Promise.resolve({ data: [] as { name: string }[] }),
    args.genreIds.length > 0
      ? args.db.from("genres").select("name").in("id", args.genreIds)
      : Promise.resolve({ data: [] as { name: string }[] }),
  ]);

  const categoryNames = (categoryResult.data || []).map((row) => row.name);
  const genreNames = (genreResult.data || []).map((row) => row.name);
  const base = (args.baseMetadata || {}) as MovieMetadata;
  return buildSeoMetadata({
    title: args.payload.title,
    originalTitle: args.payload.original_title,
    overview: args.payload.overview,
    type: args.payload.type,
    releaseDate: args.payload.release_date,
    genres: genreNames,
    countries: [...(base.countries || []), ...(base.country ? [base.country] : [])],
    languages: base.languages || (base.original_language ? [base.original_language] : []),
    cast: (base.cast || []).map((member) => member.name),
    director: base.director || null,
    productionCompanies: base.production_companies || [],
    keywords: categoryNames,
  });
}
function revalidateAll(slug?: string) {
  revalidatePath("/", "layout");
  revalidatePath("/movies");
  revalidatePath("/series");
  revalidatePath("/genres");
  if (slug) revalidatePath(`/watch/${slug}`);
}

export async function createMovieAction(formData: FormData) {
  await requireAdmin();
  const back = "/admin/movies/new";

  let parsed;
  try {
    parsed = await parseMovie(formData);
  } catch (error) {
    fail(back, error instanceof Error ? error.message : "Invalid form data.");
  }

  const db = createAdminClient();
  const payload = { ...parsed.payload };
  if (!(await hasUpcomingColumn(db))) {
    delete (payload as { upcoming?: boolean }).upcoming;
  }
  if (!(await hasCarouselColumn(db))) {
    delete (payload as { carousel?: boolean }).carousel;
  }
  const seo = await buildManualSeoMetadata({
    db,
    payload: parsed.payload,
    categoryIds: parsed.categoryIds,
    genreIds: parsed.genreIds,
    baseMetadata: null,
  });
  const metadata = mergeSeoMetadata(
    { ...metadataWithCategories(null, parsed.categoryIds), manual: true },
    seo,
  );
  const { data: saved, error } = await db
    .from("movies")
    .insert({ ...payload, metadata })
    .select("id, slug")
    .single();

  if (error || !saved) fail(back, error?.message || "Could not create movie.");

  if (parsed.genreIds.length > 0) {
    await db.from("movie_genres").insert(
      parsed.genreIds.map((genreId) => ({
        movie_id: saved.id,
        genre_id: genreId,
      })),
    );
  }

  if (parsed.payload.trailer_url) {
    await db.from("movie_sources").insert({
      movie_id: saved.id,
      label: "Official Trailer",
      url: parsed.payload.trailer_url,
      type: "youtube",
      quality: "HD",
      priority: 1,
      is_active: true,
    });
  }

  revalidateAll(saved.slug);
  done(`/admin/movies/${saved.id}`, "Movie created.");
}

export async function updateMovieAction(formData: FormData) {
  await requireAdmin();
  const id = text(formData, "id");
  const back = id ? `/admin/movies/${id}` : "/admin/movies";
  if (!id) fail(back, "Missing movie id.");

  let parsed;
  try {
    parsed = await parseMovie(formData, id);
  } catch (error) {
    fail(back, error instanceof Error ? error.message : "Invalid form data.");
  }

  const db = createAdminClient();
  const { data: existing } = await db
    .from("movies")
    .select("metadata")
    .eq("id", id)
    .maybeSingle();
  const existingMetadata = (existing?.metadata as MovieMetadata | null) || null;
  const seo = await buildManualSeoMetadata({
    db,
    payload: parsed.payload,
    categoryIds: parsed.categoryIds,
    genreIds: parsed.genreIds,
    baseMetadata: existingMetadata,
  });
  const payload = {
    ...parsed.payload,
    metadata: mergeSeoMetadata(
      metadataWithCategories(existingMetadata, parsed.categoryIds),
      seo,
    ),
  };
  if (!(await hasUpcomingColumn(db))) {
    delete (payload as { upcoming?: boolean }).upcoming;
  }
  if (!(await hasCarouselColumn(db))) {
    delete (payload as { carousel?: boolean }).carousel;
  }
  const { error } = await db
    .from("movies")
    .update(payload)
    .eq("id", id);

  if (error) fail(back, error.message);

  await db.from("movie_genres").delete().eq("movie_id", id);
  if (parsed.genreIds.length > 0) {
    await db.from("movie_genres").insert(
      parsed.genreIds.map((genreId) => ({
        movie_id: id,
        genre_id: genreId,
      })),
    );
  }

  revalidateAll(parsed.payload.slug);
  done(back, "Movie updated.");
}

export async function deleteMovieAction(formData: FormData) {
  await requireAdmin();
  const id = text(formData, "id");
  if (!id) fail("/admin/movies", "Missing movie id.");

  const db = createAdminClient();
  const { error } = await db.from("movies").delete().eq("id", id);
  if (error) fail(`/admin/movies/${id}`, error.message);

  revalidateAll();
  done("/admin/movies", "Movie deleted.");
}

export async function toggleMovieFieldAction(formData: FormData) {
  await requireAdmin();
  const id = text(formData, "id");
  const field = text(formData, "field");
  const value = text(formData, "value") === "true";
  const redirectTo = text(formData, "redirect_to") || "/admin/movies";
  const back = redirectTo.startsWith("/admin") ? redirectTo : "/admin/movies";

  if (!id) fail(back, "Missing movie id.");
  if (!["published", "featured", "trending", "upcoming", "carousel"].includes(field)) {
    fail(back, "Invalid field.");
  }

  const db = createAdminClient();
  if (field === "upcoming" && !(await hasUpcomingColumn(db))) {
    fail(back, "Run the database setup to enable upcoming titles.");
  }
  if (field === "carousel" && !(await hasCarouselColumn(db))) {
    fail(back, "Run the database setup to enable homepage carousel.");
  }
  const { error } = await db
    .from("movies")
    .update({ [field]: value })
    .eq("id", id);

  if (error) fail(back, error.message);
  revalidateAll();
  done(back, "Updated.");
}

export async function addMovieSourceAction(formData: FormData) {
  await requireAdmin();
  const movieId = text(formData, "movie_id");
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  if (!movieId) fail(back, "Missing movie id.");

  const rawUrl = text(formData, "url");
  if (!rawUrl) fail(back, "Source URL is required.");

  const detected = detectSourceProvider(rawUrl);
  const url = upgradeLegacyGatewayUrl(detected ? detected.url : rawUrl);
  const rawLanguage = text(formData, "language");
  const language = canonicalLanguage(rawLanguage) || null;
  const rawLabel = text(formData, "label");
  const label =
    rawLabel ||
    (detected
      ? `${detected.name}${detected.quality ? ` • ${detected.quality}` : ""}`
      : "Stream");
  const rawType = text(formData, "type");
  const type =
    rawType && rawType !== "auto" && ALLOWED_TYPES.includes(rawType)
      ? rawType
      : detected?.type || "embed";
  if (!ALLOWED_TYPES.includes(type)) fail(back, "Invalid source type.");

  const db = createAdminClient();
  let sourceId = text(formData, "source_id") || null;

  if (!sourceId && detected?.slug) {
    await ensureDefaultProvidersInRegistry();
    const { data: reg } = await db
      .from("sources")
      .select("id")
      .eq("slug", detected.slug)
      .maybeSingle();
    if (reg?.id) sourceId = reg.id as string;
  }

  const { error } = await db.from("movie_sources").upsert(
    {
      movie_id: movieId,
      source_id: sourceId,
      label,
      url,
      type,
      quality: text(formData, "quality") || detected?.quality || null,
      language,
      priority:
        Number(formData.get("priority")) || detected?.priority || 10,
      is_active: formData.get("is_active") === "on",
    },
    { onConflict: "movie_id,url" },
  );

  if (error) fail(back, error.message);
  revalidateAll();
  done(back, `Source "${label}" added.`);
}

export async function grabMovieSourcesAction(formData: FormData) {
  await requireAdmin();
  const movieId = text(formData, "movie_id");
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  if (!movieId) fail(back, "Missing movie id.");

  const sourceInput = text(formData, "source_input");
  const rawLanguage = text(formData, "language");
  const language = canonicalLanguage(rawLanguage) || null;

  let result: { count: number; newCount: number; labels: string[] };
  try {
    result = await grabAndSaveMovieSources(movieId, sourceInput, {
      language,
      autoDiscover: true,
    });
  } catch (error) {
    fail(
      back,
      error instanceof Error ? error.message : "Could not grab sources.",
    );
  }

  if (result.count === 0 || (!sourceInput && result.newCount === 0)) {
    fail(
      back,
      "No new verified sources found. All reachable streams are already attached, or paste a direct stream/embed URL in the input box.",
    );
  }

  revalidateAll();
  const addedCount = result.newCount || result.count;
  done(
    back,
    `Imported ${addedCount} source${addedCount === 1 ? "" : "s"} (${result.labels.slice(0, 3).join(", ")}).`,
  );
}

export async function grabHindiMovieSourcesAction(formData: FormData) {
  await requireAdmin();
  const movieId = text(formData, "movie_id");
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  if (!movieId) fail(back, "Missing movie id.");

  const sourceUrl = text(formData, "source_url");
  if (!sourceUrl) fail(back, "Paste a page URL to grab Hindi audio sources.");
  try {
    const parsed = new URL(sourceUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      fail(back, "Enter a valid http(s) page URL.");
    }
    const host = parsed.hostname.toLowerCase();
    const allowedHosts = ["banglaplex", "moviesmela", "watchonline-movies"];
    if (!allowedHosts.some((allowed) => host.split(".").includes(allowed))) {
      fail(back, "Hindi page link must be from banglaplex, moviesmela, or watchonline-movies.");
    }
  } catch (error) {
    if (
      error instanceof Error &&
      /banglaplex|moviesmela|watchonline-movies|http\(s\)|valid page URL/i.test(error.message)
    ) {
      fail(back, error.message);
    }
    fail(back, "Enter a valid page URL.");
  }

  let result: { count: number; newCount: number; labels: string[]; existingCount?: number };
  try {
    result = await grabAndSaveHindiSourcesFromPage(movieId, sourceUrl);
  } catch (error) {
    fail(
      back,
      error instanceof Error ? error.message : "Could not grab Hindi sources.",
    );
  }

  if (result.count === 0) {
    if ((result.existingCount || 0) > 0) {
      fail(back, "Source already exists for this movie (already in main/grabbed sources).");
    }
    fail(
      back,
      "No playable video sources found on that page. Make sure the page has an embed/stream source.",
    );
  }

  revalidateAll();
  const addedCount = result.newCount || result.count;
  done(
    back,
    `Imported ${addedCount} Hindi source${addedCount === 1 ? "" : "s"} (${result.labels.slice(0, 3).join(", ")}).`,
  );
}

function isPlexStreamSourceRow(row: { url?: unknown; label?: unknown }): boolean {
  const url = String(row.url || "");
  const label = String(row.label || "");
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "plextream.work" || host.endsWith(".plextream.work")) return true;
  } catch {
    // ignore
  }
  return /\bplex\s*stream\b/i.test(label);
}

export async function deleteMovieSourceAction(formData: FormData) {
  await requireAdmin();
  const id = text(formData, "id");
  const movieId = text(formData, "movie_id");
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  if (!id) fail(back, "Missing source id.");

  const db = createAdminClient();
  const { data, error } = await db
    .from("movie_sources")
    .delete()
    .eq("id", id)
    .select("id");
  if (error) fail(back, error.message);
  if (!data || data.length === 0) fail(back, "Source not found.");
  revalidatePath(back);
  revalidatePath("/", "layout");
  revalidatePath("/movies");
  revalidatePath("/series");
  revalidatePath("/genres");
  if (movieId) {
    const { data: movie } = await db
      .from("movies")
      .select("slug")
      .eq("id", movieId)
      .maybeSingle();
    if (movie?.slug) revalidatePath(`/watch/${movie.slug}`);
  }
  done(back, "Source removed.");
}

export async function removeDuplicateHindiGlobalSourcesAction(formData: FormData) {
  await requireAdmin();
  const movieId = text(formData, "movie_id");
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  if (!movieId) fail(back, "Missing movie id.");

  const db = createAdminClient();
  const [{ data: movie }, { data, error }] = await Promise.all([
    db.from("movies").select("type").eq("id", movieId).maybeSingle(),
    db
      .from("movie_sources")
      .select("id, label, url, language")
      .eq("movie_id", movieId),
  ]);
  if (error) fail(back, error.message);

  const isSeries = movie?.type === "series";
  if (!isSeries) {
    fail(back, "This action is only available for web series.");
  }

  const ids = (data || [])
    .filter((row) => canonicalLanguage(String(row.language || "")) === "Hindi")
    .filter((row) => !isPlexStreamSourceRow(row))
    .map((row) => row.id as string)
    .filter(Boolean);

  if (ids.length === 0) {
    done(back, "No non-PlexStream Hindi sources to remove.");
  }

  const { error: deleteError } = await db
    .from("movie_sources")
    .delete()
    .in("id", ids);
  if (deleteError) fail(back, deleteError.message);

  revalidateAll();
  done(
    back,
    `Removed ${ids.length} non-PlexStream Hindi source${ids.length === 1 ? "" : "s"} from this web series.`,
  );
}

export async function toggleMovieSourceAction(formData: FormData) {
  await requireAdmin();
  const id = text(formData, "id");
  const movieId = text(formData, "movie_id");
  const active = text(formData, "active") === "true";
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  if (!id) fail(back, "Missing source id.");

  const db = createAdminClient();
  const { error } = await db
    .from("movie_sources")
    .update({ is_active: active })
    .eq("id", id);

  if (error) fail(back, error.message);
  revalidateAll();
  done(back, "Source updated.");
}

function subtitleList(metadata: unknown): MovieSubtitle[] {
  const list = (metadata as MovieMetadata | null)?.subtitles;
  return Array.isArray(list) ? list : [];
}

async function saveSubtitleList(
  movieId: string,
  subtitles: MovieSubtitle[],
): Promise<{ error: string | null; slug?: string }> {
  const db = createAdminClient();
  const { data: movie } = await db
    .from("movies")
    .select("slug, metadata")
    .eq("id", movieId)
    .maybeSingle();
  const metadata = (movie?.metadata || {}) as MovieMetadata;
  const { error } = await db
    .from("movies")
    .update({ metadata: { ...metadata, subtitles } })
    .eq("id", movieId);
  return { error: error?.message || null, slug: movie?.slug || undefined };
}

export async function addMovieSubtitleAction(formData: FormData) {
  await requireAdmin();
  const movieId = text(formData, "movie_id");
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  if (!movieId) fail(back, "Missing movie id.");

  const label = text(formData, "label");
  const url = text(formData, "url");
  if (!label || !url) fail(back, "Subtitle label and URL are required.");

  const db = createAdminClient();
  const { data: movie } = await db
    .from("movies")
    .select("metadata")
    .eq("id", movieId)
    .maybeSingle();
  const current = subtitleList(movie?.metadata);
  current.push({
    id: crypto.randomUUID(),
    label,
    url,
    language: canonicalLanguage(text(formData, "language")) || null,
    is_active: true,
  });
  const result = await saveSubtitleList(movieId, current);
  if (result.error) fail(back, result.error);
  revalidateAll(result.slug);
  done(back, `Subtitle "${label}" added.`);
}

export async function toggleMovieSubtitleAction(formData: FormData) {
  await requireAdmin();
  const movieId = text(formData, "movie_id");
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  const id = text(formData, "id");
  if (!movieId || !id) fail(back, "Missing subtitle id.");

  const db = createAdminClient();
  const { data: movie } = await db
    .from("movies")
    .select("metadata")
    .eq("id", movieId)
    .maybeSingle();
  const subtitles = subtitleList(movie?.metadata).map((item) =>
    item.id === id ? { ...item, is_active: !item.is_active } : item,
  );
  const result = await saveSubtitleList(movieId, subtitles);
  if (result.error) fail(back, result.error);
  revalidateAll(result.slug);
  done(back, "Subtitle updated.");
}

export async function deleteMovieSubtitleAction(formData: FormData) {
  await requireAdmin();
  const movieId = text(formData, "movie_id");
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  const id = text(formData, "id");
  if (!movieId || !id) fail(back, "Missing subtitle id.");

  const db = createAdminClient();
  const { data: movie } = await db
    .from("movies")
    .select("metadata")
    .eq("id", movieId)
    .maybeSingle();
  const subtitles = subtitleList(movie?.metadata).filter(
    (item) => item.id !== id,
  );
  const result = await saveSubtitleList(movieId, subtitles);
  if (result.error) fail(back, result.error);
  revalidateAll(result.slug);
  done(back, "Subtitle removed.");
}

export async function setMovieSourceLanguageAction(formData: FormData) {
  await requireAdmin();
  const id = text(formData, "id");
  const movieId = text(formData, "movie_id");
  const rawLanguage = text(formData, "language");
  const back = movieId ? `/admin/movies/${movieId}` : "/admin/movies";
  if (!id) fail(back, "Missing source id.");

  const language = canonicalLanguage(rawLanguage) || null;
  const db = createAdminClient();
  const { error } = await db
    .from("movie_sources")
    .update({ language })
    .eq("id", id);

  if (error) fail(back, error.message);
  revalidateAll();
  done(back, "Audio language updated.");
}
