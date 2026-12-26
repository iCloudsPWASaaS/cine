import { createAdminClient } from "@/lib/db/client";
import { buildSeoMetadata, mergeSeoMetadata } from "@/lib/seo";
import { SPECIAL_CATEGORIES } from "@/lib/special-categories";
import type {
  BrowseFilters,
  Category,
  Genre,
  Movie,
  MovieSource,
  MovieMetadata,
  MovieWithTaxonomy,
  SiteSettings,
} from "@/lib/types";

function relevanceScore(movie: Movie, query: string): number {
  const term = query.trim().toLowerCase();
  if (!term) return 0;
  const title = String(movie.title || "").toLowerCase();
  const original = String(movie.original_title || "").toLowerCase();
  const overview = String(movie.overview || "").toLowerCase();
  const meta = (movie as unknown as { metadata?: { keywords_text?: string; hashtags_text?: string } }).metadata;
  const keywords = String(meta?.keywords_text || "").toLowerCase();
  const hashtags = String(meta?.hashtags_text || "").toLowerCase();
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const nTerm = norm(term);

  if (title === term || original === term) return 120;
  if (title.startsWith(term) || original.startsWith(term)) return 95;
  if (title.includes(term) || original.includes(term)) return 75;
  if (keywords.includes(nTerm) || hashtags.includes(nTerm)) return 55;
  if (overview.includes(term)) return 20;
  return 0;
}

const CARD_FIELDS = [
  "id",
  "slug",
  "title",
  "original_title",
  "type",
  "poster_url",
  "backdrop_url",
  "release_date",
  "runtime",
  "vote_average",
  "view_count",
  "featured",
  "trending",
  "upcoming",
  "carousel",
  "published",
  "overview",
  "category_id",
  "created_at",
].join(",");

const DEFAULT_SETTINGS: SiteSettings = {
  name: "Cinewood",
  tagline: "Cinema, curated.",
  description:
    "A beautifully organised home for films and series. Built for people who love the movies.",
  logo_text: "CINEWOOD",
  player: { autoplay: false, default_quality: "auto" },
  tmdb: { region: process.env.TMDB_REGION || "BD" },
};

export async function getSiteSettings(): Promise<SiteSettings> {
  try {
    const db = createAdminClient();
    const { data } = await db
      .from("site_settings")
      .select("key, value");

    const map = new Map<string, Record<string, unknown>>(
      (data || []).map((row) => [row.key, row.value as Record<string, unknown>]),
    );
    const site = (map.get("site") || {}) as Record<string, unknown>;
    const player = (map.get("player") || {}) as Record<string, unknown>;
    const tmdb = (map.get("tmdb") || {}) as Record<string, unknown>;

    return {
      name: (site.name as string) || DEFAULT_SETTINGS.name,
      tagline: (site.tagline as string) || DEFAULT_SETTINGS.tagline,
      description: (site.description as string) || DEFAULT_SETTINGS.description,
      logo_text: (site.logo_text as string) || DEFAULT_SETTINGS.logo_text,
      player: {
        autoplay: Boolean(player.autoplay),
        default_quality: (player.default_quality as string) || "auto",
      },
      tmdb: {
        region:
          (tmdb.region as string) ||
          process.env.TMDB_REGION ||
          DEFAULT_SETTINGS.tmdb.region,
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function getCategories(activeOnly = true): Promise<Category[]> {
  const db = createAdminClient();
  await db.from("categories").upsert(
    SPECIAL_CATEGORIES.map((category) => ({ ...category, is_active: true })),
    { onConflict: "slug", ignoreDuplicates: true },
  );

  let query = db
    .from("categories")
    .select("id, name, slug, description, image_url, sort_order, is_active")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (activeOnly) query = query.eq("is_active", true);
  const { data } = await query;
  return (data || []) as unknown as Category[];
}

export async function getGenres(): Promise<Genre[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("genres")
    .select("id, tmdb_id, name, slug")
    .order("name", { ascending: true });
  return (data || []) as Genre[];
}

export async function getGenresWithCounts(): Promise<
  (Genre & { count: number })[]
> {
  const db = createAdminClient();
  const [genresResult, linksResult] = await Promise.all([
    db.from("genres").select("id, tmdb_id, name, slug").order("name"),
    db.from("movie_genres").select("genre_id"),
  ]);

  const counts = new Map<string, number>();
  for (const row of linksResult.data || []) {
    counts.set(row.genre_id, (counts.get(row.genre_id) || 0) + 1);
  }

  return ((genresResult.data || []) as Genre[])
    .map((genre) => ({ ...genre, count: counts.get(genre.id) || 0 }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export async function getMovieYears(): Promise<number[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select("release_date")
    .eq("published", true)
    .not("release_date", "is", null)
    .order("release_date", { ascending: false })
    .limit(2000);

  const years = new Set<number>();
  for (const row of data || []) {
    const year = Number(String(row.release_date).slice(0, 4));
    if (Number.isFinite(year) && year >= 1900) years.add(year);
  }
  return Array.from(years).sort((a, b) => b - a).slice(0, 40);
}

export async function getMovieCountries(): Promise<string[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select("metadata")
    .eq("published", true)
    .limit(2000);

  const countries = new Set<string>();
  for (const row of data || []) {
    const metadata = row.metadata as MovieMetadata;
    if (typeof metadata?.country === "string" && metadata.country.trim()) {
      countries.add(metadata.country.trim());
    }
    for (const country of metadata?.countries || []) {
      if (typeof country === "string" && country.trim()) {
        countries.add(country.trim());
      }
    }
  }
  return Array.from(countries)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 40);
}

export async function getMovieYearsWithCounts(): Promise<
  { year: number; count: number }[]
> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select("release_date")
    .eq("published", true)
    .not("release_date", "is", null)
    .limit(5000);

  const counts = new Map<number, number>();
  for (const row of data || []) {
    const year = Number(String(row.release_date).slice(0, 4));
    if (!Number.isFinite(year) || year < 1900) continue;
    counts.set(year, (counts.get(year) || 0) + 1);
  }

  return Array.from(counts, ([year, count]) => ({ year, count }))
    .sort((a, b) => b.year - a.year)
    .slice(0, 60);
}

export async function getMovieCountriesWithCounts(): Promise<
  { country: string; count: number }[]
> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select("metadata")
    .eq("published", true)
    .limit(5000);

  const counts = new Map<string, number>();
  for (const row of data || []) {
    const metadata = row.metadata as MovieMetadata;
    const names = new Set<string>();
    if (typeof metadata?.country === "string" && metadata.country.trim()) {
      names.add(metadata.country.trim());
    }
    for (const country of metadata?.countries || []) {
      if (typeof country === "string" && country.trim()) {
        names.add(country.trim());
      }
    }
    for (const name of names) {
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }

  return Array.from(counts, ([country, count]) => ({ country, count }))
    .sort((a, b) => b.count - a.count || a.country.localeCompare(b.country))
    .slice(0, 60);
}

export async function getFeatured(limit = 5): Promise<Movie[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .or("featured.eq.true,trending.eq.true")
    .order("featured", { ascending: false })
    .order("popularity", { ascending: false })
    .limit(limit);

  if (data && data.length > 0) return data as unknown as Movie[];

  const { data: fallback } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (fallback || []) as unknown as Movie[];
}

export async function getCarousel(limit = 20): Promise<Movie[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .eq("carousel", true)
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (error) return [];
  return (data || []) as unknown as Movie[];
}

export async function getTrending(limit = 12): Promise<Movie[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .eq("trending", true)
    .order("popularity", { ascending: false })
    .limit(limit);
  return (data || []) as unknown as Movie[];
}

export async function getUpcoming(limit = 12): Promise<Movie[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .eq("upcoming", true)
    .order("release_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data || []) as unknown as Movie[];
}

export async function getLatest(limit = 12): Promise<Movie[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data || []) as unknown as Movie[];
}

export async function getTopRated(limit = 12): Promise<Movie[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .order("vote_average", { ascending: false, nullsFirst: false })
    .limit(limit);
  return (data || []) as unknown as Movie[];
}

export async function getPopularByType(
  type: "movie" | "series",
  limit = 12,
): Promise<Movie[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .eq("type", type)
    .order("popularity", { ascending: false, nullsFirst: false })
    .order("view_count", { ascending: false })
    .limit(limit);
  return (data || []) as unknown as Movie[];
}

export async function getAiringToday(limit = 12): Promise<Movie[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .eq("type", "series")
    .order("popularity", { ascending: false, nullsFirst: false })
    .limit(limit);
  return (data || []) as unknown as Movie[];
}

export async function getNowPlaying(limit = 12): Promise<Movie[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .eq("type", "movie")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data || []) as unknown as Movie[];
}

async function movieIdsForCategory(
  db: ReturnType<typeof createAdminClient>,
  categoryId: string,
): Promise<string[]> {
  const [byPrimary, byMetadata] = await Promise.all([
    db.from("movies").select("id").eq("category_id", categoryId).limit(5000),
    db
      .from("movies")
      .select("id")
      .contains("metadata", { category_ids: [categoryId] })
      .limit(5000),
  ]);
  const ids = new Set<string>();
  for (const row of [...(byPrimary.data || []), ...(byMetadata.data || [])]) {
    if (row.id) ids.add(String(row.id));
  }
  return Array.from(ids);
}

export async function getCategoriesWithMovies(
  limitPerCategory = 12,
): Promise<{ category: Category; movies: Movie[] }[]> {
  const categories = await getCategories();
  const db = createAdminClient();

  const rows = await Promise.all(
    categories
      .slice(0, 6)
      .filter((category) => category.slug !== "latest-movies")
      .map(async (category) => {
        const ids = await movieIdsForCategory(db, category.id);
        if (ids.length === 0) {
          return { category, movies: [] as Movie[] };
        }
        const { data } = await db
          .from("movies")
          .select(CARD_FIELDS)
          .eq("published", true)
          .in("id", ids)
          .order("created_at", { ascending: false })
          .limit(limitPerCategory);
        return { category, movies: (data || []) as unknown as Movie[] };
      }),
  );

  return rows.filter((row) => row.movies.length > 0);
}

export async function getMovieBySlug(
  slug: string,
): Promise<MovieWithTaxonomy | null> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select(
      `*, category:categories(id, name, slug, description, image_url, sort_order, is_active), movie_genres(genres(id, tmdb_id, name, slug))`,
    )
    .eq("slug", slug)
    .eq("published", true)
    .maybeSingle();

  if (!data) return null;

  const sourceRows = await getMovieSources(data.id);
  const genres = ((data.movie_genres || []) as { genres: Genre | null }[])
    .map((row) => row.genres)
    .filter((genre): genre is Genre => Boolean(genre));

  const categoryIds = new Set<string>();
  if (data.category_id) categoryIds.add(String(data.category_id));
  for (const id of (data.metadata as MovieMetadata | null)?.category_ids || []) {
    categoryIds.add(id);
  }
  let categories: Category[] = [];
  if (categoryIds.size > 0) {
    const { data: categoryRows } = await db
      .from("categories")
      .select("id, name, slug, description, image_url, sort_order, is_active")
      .in("id", Array.from(categoryIds));
    categories = (categoryRows || []) as unknown as Category[];
  }

  const movie = { ...data, genres, sources: sourceRows, categories } as MovieWithTaxonomy;
  const meta = (movie.metadata || {}) as MovieMetadata;
  if (!meta.keywords_text || !meta.hashtags_text) {
    const seo = buildSeoMetadata({
      title: movie.title,
      originalTitle: movie.original_title,
      overview: movie.overview,
      type: movie.type === "series" ? "series" : "movie",
      releaseDate: movie.release_date,
      genres: genres.map((g) => g.name),
      countries: [...(meta.countries || []), ...(meta.country ? [meta.country] : [])],
      languages: meta.languages || (meta.original_language ? [meta.original_language] : []),
      cast: (meta.cast || []).map((c) => c.name),
      director: meta.director || null,
      productionCompanies: meta.production_companies || [],
    });
    movie.metadata = mergeSeoMetadata(meta as unknown as Record<string, unknown>, seo) as unknown as MovieMetadata;
  }
  return movie;
}

export async function getMovieSources(movieId: string): Promise<MovieSource[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movie_sources")
    .select(
      "id, movie_id, source_id, label, url, type, quality, language, priority, is_active",
    )
    .eq("movie_id", movieId)
    .eq("is_active", true)
    .order("priority", { ascending: false });
  return (data || []) as MovieSource[];
}

export async function getRelatedMovies(
  movie: MovieWithTaxonomy,
  limit = 12,
): Promise<Movie[]> {
  const db = createAdminClient();
  const genreIds = movie.genres.map((genre) => genre.id);
  const ids = new Set<string>();

  if (genreIds.length > 0) {
    const { data: links } = await db
      .from("movie_genres")
      .select("movie_id")
      .in("genre_id", genreIds)
      .neq("movie_id", movie.id)
      .limit(200);
    for (const row of links || []) ids.add(row.movie_id);
  }

  if (ids.size > 0) {
    const { data } = await db
      .from("movies")
      .select(CARD_FIELDS)
      .eq("published", true)
      .in("id", Array.from(ids))
      .order("popularity", { ascending: false })
      .limit(limit);
    if (data && data.length > 0) return data as unknown as Movie[];
  }

  const { data } = await db
    .from("movies")
    .select(CARD_FIELDS)
    .eq("published", true)
    .neq("id", movie.id)
    .order("popularity", { ascending: false })
    .limit(limit);
  return (data || []) as unknown as Movie[];
}

export interface BrowseResult {
  movies: Movie[];
  count: number;
  page: number;
  perPage: number;
}

export async function getCastMember(id: number) {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select("metadata")
    .eq("published", true)
    .contains("metadata", { cast: [{ id }] })
    .limit(12);

  for (const row of data || []) {
    const members = (row.metadata?.cast || []) as {
      id?: number;
      name?: string;
      profile_path?: string | null;
    }[];
    const person = members.find((member) => Number(member.id) === id);
    if (person?.name) {
      return {
        id,
        name: person.name as string,
        profile_path: person.profile_path || null,
      };
    }
  }

  return null;
}

export async function browseMovies(
  filters: BrowseFilters,
  perPage = 24,
): Promise<BrowseResult> {
  const db = createAdminClient();
  const page = Math.max(1, Number(filters.page) || 1);

  let restrictedIds: string[] | null = null;

  if (filters.genre) {
    const { data: genre } = await db
      .from("genres")
      .select("id")
      .eq("slug", filters.genre)
      .maybeSingle();
    if (!genre) return { movies: [], count: 0, page, perPage };

    const { data: links } = await db
      .from("movie_genres")
      .select("movie_id")
      .eq("genre_id", genre.id)
      .limit(5000);
    restrictedIds = (links || []).map((row) => row.movie_id);
    if (restrictedIds.length === 0) {
      return { movies: [], count: 0, page, perPage };
    }
  }

  if (filters.category) {
    const { data: category } = await db
      .from("categories")
      .select("id")
      .eq("slug", filters.category)
      .maybeSingle();
    if (!category) return { movies: [], count: 0, page, perPage };
    const ids = await movieIdsForCategory(db, category.id);
    if (ids.length === 0) return { movies: [], count: 0, page, perPage };
    const idSet = new Set(ids);
    restrictedIds = restrictedIds
      ? restrictedIds.filter((id) => idSet.has(id))
      : ids;
    if (restrictedIds.length === 0) {
      return { movies: [], count: 0, page, perPage };
    }
  }

  if (filters.country) {
    const country = filters.country.trim();
    const [byCountry, byCountries] = await Promise.all([
      db.from("movies").select("id").eq("metadata->>country", country),
      db
        .from("movies")
        .select("id")
        .contains("metadata", { countries: [country] }),
    ]);
    const ids = new Set(
      [...(byCountry.data || []), ...(byCountries.data || [])].map(
        (row) => row.id as string,
      ),
    );
    if (ids.size === 0) return { movies: [], count: 0, page, perPage };
    restrictedIds = restrictedIds
      ? restrictedIds.filter((id) => ids.has(id))
      : Array.from(ids);
    if (restrictedIds.length === 0) {
      return { movies: [], count: 0, page, perPage };
    }
  }

  if (filters.cast && /^\d+$/.test(filters.cast)) {
    const { data: castLinks } = await db
      .from("movies")
      .select("id")
      .eq("published", true)
      .contains("metadata", { cast: [{ id: Number(filters.cast) }] })
      .limit(5000);
    const ids = new Set((castLinks || []).map((row) => row.id as string));
    if (ids.size === 0) return { movies: [], count: 0, page, perPage };
    restrictedIds = restrictedIds
      ? restrictedIds.filter((id) => ids.has(id))
      : Array.from(ids);
    if (restrictedIds.length === 0) {
      return { movies: [], count: 0, page, perPage };
    }
  }

  let query = db
    .from("movies")
    .select(CARD_FIELDS, { count: "exact" })
    .eq("published", true);

  if (restrictedIds) query = query.in("id", restrictedIds);
  if (filters.upcoming === "1") query = query.eq("upcoming", true);
  if (filters.trending === "1") query = query.eq("trending", true);
  if (filters.type === "movie" || filters.type === "series") {
    query = query.eq("type", filters.type);
  }

  if (filters.year && /^\d{4}$/.test(filters.year)) {
    query = query
      .gte("release_date", `${filters.year}-01-01`)
      .lte("release_date", `${filters.year}-12-31`);
  }

  if (filters.q) {
    const clean = filters.q.replace(/[(),*]/g, " ").trim();
    if (clean) {
      const keyword = clean.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const ors = [
        `title.ilike.%${clean}%`,
        `original_title.ilike.%${clean}%`,
        `overview.ilike.%${clean}%`,
        `metadata->>keywords_text.ilike.%${keyword || clean}%`,
        `metadata->>hashtags_text.ilike.%${keyword || clean}%`,
      ];
      query = query.or(ors.join(","));
    }
  }

  const relevanceSort = filters.sort === "relevance" && Boolean(filters.q);

  switch (filters.sort) {
    case "latest":
      query = query.order("created_at", { ascending: false });
      break;
    case "relevance":
      query = query.order("release_date", {
        ascending: false,
        nullsFirst: false,
      });
      break;
    case "oldest":
      query = query.order("release_date", { ascending: true, nullsFirst: false });
      break;
    case "rating":
      query = query.order("vote_average", {
        ascending: false,
        nullsFirst: false,
      });
      break;
    case "title":
      query = query.order("title", { ascending: true });
      break;
    case "newest":
    default:
      query = query.order("release_date", {
        ascending: false,
        nullsFirst: false,
      });
      break;
  }

  const from = (page - 1) * perPage;
  if (!relevanceSort) query = query.range(from, from + perPage - 1);

  const { data, count, error } = await query;
  if (error) {
    console.error("browseMovies", error.message);
  }

  let movies = (data || []) as unknown as Movie[];
  if (relevanceSort && filters.q) {
    const term = filters.q.trim().toLowerCase();
    movies = movies
      .slice()
      .sort(
        (a, b) =>
          relevanceScore(b, term) - relevanceScore(a, term) ||
          String(b.release_date || "").localeCompare(String(a.release_date || "")),
      )
      .slice(from, from + perPage);
  }

  return {
    movies,
    count: count || 0,
    page,
    perPage,
  };
}

export async function getAdminStats() {
  const db = createAdminClient();
  const [
    movies,
    published,
    categories,
    genres,
    sources,
    profiles,
    viewCounts,
    recent,
  ] = await Promise.all([
      db.from("movies").select("id", { count: "exact", head: true }),
      db
        .from("movies")
        .select("id", { count: "exact", head: true })
        .eq("published", true),
      db.from("categories").select("id", { count: "exact", head: true }),
      db.from("genres").select("id", { count: "exact", head: true }),
      db.from("sources").select("id", { count: "exact", head: true }),
      db.from("profiles").select("id", { count: "exact", head: true }),
      db.from("movies").select("view_count").limit(5000),
      db
        .from("movies")
        .select("id, slug, title, poster_url, type, published, created_at")
        .order("created_at", { ascending: false })
        .limit(6),
    ]);

  return {
    movies: movies.count || 0,
    published: published.count || 0,
    categories: categories.count || 0,
    genres: genres.count || 0,
    sources: sources.count || 0,
    profiles: profiles.count || 0,
    views: (viewCounts.data || []).reduce(
      (sum, row) => sum + Number(row.view_count || 0),
      0,
    ),
    recent: recent.data || [],
  };
}

export interface ViewReportMovie {
  id: string;
  title: string;
  slug: string;
  poster_url: string | null;
  type: string;
  view_count: number;
  published: boolean;
  featured: boolean;
  trending: boolean;
  upcoming: boolean;
  category: { name: string } | null;
  recentViews: number;
}

export interface ViewReportData {
  totalViews: number;
  views7Days: number;
  views30Days: number;
  viewedTitles: number;
  averageViews: number;
  topMovie: ViewReportMovie | null;
  movies: ViewReportMovie[];
  daily: { date: string; label: string; count: number }[];
  byType: { label: string; count: number }[];
  byCategory: { label: string; count: number }[];
  flags: { label: string; count: number }[];
}

export async function getViewReport(): Promise<ViewReportData> {
  const db = createAdminClient();
  const dayMs = 24 * 60 * 60 * 1000;
  const now = new Date();
  const since7 = new Date(now.getTime() - 7 * dayMs);
  const since30 = new Date(now.getTime() - 30 * dayMs);

  const [moviesResult, eventsResult, upcomingResult] = await Promise.all([
    db
      .from("movies")
      .select(
        "id, title, slug, poster_url, type, view_count, published, featured, trending, category:categories(name)",
      )
      .order("view_count", { ascending: false })
      .limit(5000),
    db
      .from("movie_view_events")
      .select("movie_id, viewed_at")
      .gte("viewed_at", since30.toISOString())
      .order("viewed_at", { ascending: false })
      .limit(20000),
    db.from("movies").select("id").eq("upcoming", true).limit(5000),
  ]);

  const upcomingIds = new Set(
    (upcomingResult.data || []).map((row) => row.id as string),
  );
  type ReportRow = Omit<ViewReportMovie, "recentViews">;
  const movies = ((moviesResult.data || []) as unknown as ReportRow[]).map(
    (movie) => ({ ...movie, upcoming: upcomingIds.has(movie.id) }),
  );
  const events = eventsResult.data || [];

  const recentByMovie = new Map<string, number>();
  const dailyCounts = new Map<string, number>();
  let views7Days = 0;

  for (const event of events) {
    const viewedAt = new Date(event.viewed_at);
    const day = viewedAt.toISOString().slice(0, 10);
    dailyCounts.set(day, (dailyCounts.get(day) || 0) + 1);
    if (viewedAt >= since7) {
      views7Days += 1;
      recentByMovie.set(
        event.movie_id,
        (recentByMovie.get(event.movie_id) || 0) + 1,
      );
    }
  }

  const rows: ViewReportMovie[] = movies.map((movie) => ({
    ...movie,
    recentViews: recentByMovie.get(movie.id) || 0,
  }));

  const totalViews = rows.reduce(
    (sum, movie) => sum + Number(movie.view_count || 0),
    0,
  );
  const typeTotals = new Map<string, number>();
  const categoryTotals = new Map<string, number>();
  const flagTotals = new Map<string, number>();

  for (const movie of rows) {
    const views = Number(movie.view_count || 0);
    const type = movie.type === "series" ? "Series" : "Movies";
    typeTotals.set(type, (typeTotals.get(type) || 0) + views);
    const category = movie.category?.name || "Uncategorised";
    categoryTotals.set(category, (categoryTotals.get(category) || 0) + views);
    if (movie.featured) {
      flagTotals.set("Featured", (flagTotals.get("Featured") || 0) + views);
    }
    if (movie.trending) {
      flagTotals.set("Trending", (flagTotals.get("Trending") || 0) + views);
    }
    if (movie.upcoming) {
      flagTotals.set("Upcoming", (flagTotals.get("Upcoming") || 0) + views);
    }
  }

  const daily = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now.getTime() - (6 - index) * dayMs)
      .toISOString()
      .slice(0, 10);
    return {
      date,
      label: new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
        weekday: "short",
        timeZone: "UTC",
      }),
      count: dailyCounts.get(date) || 0,
    };
  });

  const toBreakdown = (map: Map<string, number>) =>
    Array.from(map, ([label, count]) => ({ label, count })).sort(
      (a, b) => b.count - a.count,
    );

  return {
    totalViews,
    views7Days,
    views30Days: events.length,
    viewedTitles: rows.filter((movie) => Number(movie.view_count || 0) > 0)
      .length,
    averageViews: rows.length > 0 ? Math.round(totalViews / rows.length) : 0,
    topMovie: rows[0] && Number(rows[0].view_count || 0) > 0 ? rows[0] : null,
    movies: rows,
    daily,
    byType: toBreakdown(typeTotals),
    byCategory: toBreakdown(categoryTotals),
    flags: toBreakdown(flagTotals),
  };
}

export async function getAdminMovies(filters: {
  q?: string;
  type?: string;
  page?: number;
}): Promise<BrowseResult> {
  const db = createAdminClient();
  const page = Math.max(1, Number(filters.page) || 1);
  const perPage = 30;

  let restrictedIds: string[] | null = null;
  if (filters.type === "18plus") {
    const { data: adultGenre } = await db
      .from("genres")
      .select("id")
      .eq("slug", "18-plus")
      .maybeSingle();
    if (!adultGenre?.id) {
      return { movies: [], count: 0, page, perPage };
    }
    const { data: links } = await db
      .from("movie_genres")
      .select("movie_id")
      .eq("genre_id", adultGenre.id)
      .limit(5000);
    restrictedIds = Array.from(
      new Set((links || []).map((row) => row.movie_id as string).filter(Boolean)),
    );
    if (restrictedIds.length === 0) {
      return { movies: [], count: 0, page, perPage };
    }
  } else if (filters.type?.startsWith("category:")) {
    const slug = filters.type.slice("category:".length).trim();
    if (slug) {
      const { data: category } = await db
        .from("categories")
        .select("id")
        .eq("slug", slug)
        .maybeSingle();
      if (!category?.id) {
        return { movies: [], count: 0, page, perPage };
      }
      restrictedIds = await movieIdsForCategory(db, category.id as string);
      if (restrictedIds.length === 0) {
        return { movies: [], count: 0, page, perPage };
      }
    }
  }

  let query = db
    .from("movies")
    .select(`${CARD_FIELDS}, category:categories(name)`, { count: "exact" });

  if (filters.type === "movie" || filters.type === "series") {
    query = query.eq("type", filters.type);
  }
  if (restrictedIds) {
    query = query.in("id", restrictedIds);
  }
  if (filters.q) {
    const clean = filters.q.replace(/[(),*]/g, " ").trim();
    if (clean) {
      const keyword = clean.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      query = query.or(
        [
          `title.ilike.%${clean}%`,
          `original_title.ilike.%${clean}%`,
          `metadata->>keywords_text.ilike.%${keyword || clean}%`,
          `metadata->>hashtags_text.ilike.%${keyword || clean}%`,
        ].join(","),
      );
    }
  }

  query = query
    .order("created_at", { ascending: false })
    .range((page - 1) * perPage, page * perPage - 1);

  const [result, upcomingResult] = await Promise.all([
    query,
    db.from("movies").select("id").eq("upcoming", true).limit(5000),
  ]);
  const upcomingIds = new Set(
    (upcomingResult.data || []).map((row) => row.id as string),
  );

  return {
    movies: ((result.data || []) as unknown as Movie[]).map((movie) => ({
      ...movie,
      upcoming: upcomingIds.has(movie.id),
    })),
    count: result.count || 0,
    page,
    perPage,
  };
}

export async function getAdminMovieById(
  id: string,
): Promise<MovieWithTaxonomy | null> {
  const db = createAdminClient();
  const { data } = await db
    .from("movies")
    .select(
      `*, category:categories(id, name, slug, description, image_url, sort_order, is_active), movie_genres(genres(id, tmdb_id, name, slug))`,
    )
    .eq("id", id)
    .maybeSingle();

  if (!data) return null;

  const { data: sources } = await db
    .from("movie_sources")
    .select(
      "id, movie_id, source_id, label, url, type, quality, language, priority, is_active",
    )
    .eq("movie_id", id)
    .order("priority", { ascending: false });

  const genres = ((data.movie_genres || []) as { genres: Genre | null }[])
    .map((row) => row.genres)
    .filter((genre): genre is Genre => Boolean(genre));

  return { ...data, genres, sources: (sources || []) as MovieSource[] } as MovieWithTaxonomy;
}

export async function getAdminCarouselMovies(): Promise<
  Pick<Movie, "id" | "title" | "slug" | "poster_url" | "type" | "release_date" | "updated_at">[]
> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("movies")
    .select("id, title, slug, poster_url, type, release_date, updated_at")
    .eq("carousel", true)
    .order("updated_at", { ascending: false })
    .limit(30);
  if (error) return [];
  return (data || []) as unknown as Pick<
    Movie,
    "id" | "title" | "slug" | "poster_url" | "type" | "release_date" | "updated_at"
  >[];
}

export async function getSources(): Promise<
  (import("@/lib/types").Source)[]
> {
  const db = createAdminClient();
  const { data } = await db
    .from("sources")
    .select("id, name, slug, type, base_url, region, is_active, notes")
    .order("name");
  return (data || []) as import("@/lib/types").Source[];
}

export async function getMovieGenres(movieId: string): Promise<string[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("movie_genres")
    .select("genre_id")
    .eq("movie_id", movieId);
  return (data || []).map((row) => row.genre_id);
}
