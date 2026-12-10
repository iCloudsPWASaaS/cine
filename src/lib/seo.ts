export function uniqueStrings(values: Array<string | null | undefined>, limit = 24) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const cleaned = String(value || "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

export function normalizeKeyword(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function toHashtag(value: string) {
  const token = normalizeKeyword(value).replace(/\s+/g, "");
  return token ? `#${token}` : null;
}

export function buildSeoMetadata(input: {
  title: string;
  originalTitle?: string | null;
  overview?: string | null;
  type: "movie" | "series" | string;
  releaseDate?: string | null;
  genres?: string[];
  countries?: string[];
  languages?: string[];
  cast?: string[];
  director?: string | null;
  productionCompanies?: string[];
  keywords?: string[];
}) {
  const year = input.releaseDate?.slice(0, 4) || null;
  const genres = uniqueStrings(input.genres || [], 8);
  const countries = uniqueStrings(input.countries || [], 6);
  const languages = uniqueStrings(input.languages || [], 6);
  const cast = uniqueStrings(input.cast || [], 8);
  const companies = uniqueStrings(input.productionCompanies || [], 4);
  const extraKeywords = uniqueStrings(input.keywords || [], 16);

  const keywordParts = uniqueStrings(
    [
      input.title,
      input.originalTitle,
      year,
      input.type === "series" ? "series" : "movie",
      input.type === "series" ? "tv series" : "full movie",
      ...genres,
      ...countries,
      ...languages,
      ...cast,
      input.director,
      ...companies,
      `${input.title} ${year || ""}`.trim(),
      `${input.title} ${input.type === "series" ? "series" : "movie"}`.trim(),
      "watch online",
      "cinewood",
      ...extraKeywords,
    ],
    40,
  );

  const hashtags = uniqueStrings(
    [
      toHashtag(input.title),
      toHashtag(input.originalTitle || ""),
      year ? `#${year}` : null,
      input.type === "series" ? "#series" : "#movie",
      ...genres.map((g) => toHashtag(g)),
      ...countries.map((c) => toHashtag(c)),
      ...languages.map((l) => toHashtag(l)),
      ...cast.slice(0, 4).map((c) => toHashtag(c)),
      "#watchonline",
      "#cinewood",
    ].filter((v): v is string => Boolean(v)),
    20,
  );

  const keywordsText = keywordParts.map(normalizeKeyword).filter(Boolean).join(" | ");
  const hashtagsText = hashtags.map((h) => h.replace(/^#/, "")).join(" ");

  return {
    keywords: keywordParts,
    keywords_text: keywordsText,
    hashtags,
    hashtags_text: hashtagsText,
    seo_title: `${input.title}${year ? ` (${year})` : ""} - Watch on Cinewood`,
    seo_description:
      (input.overview || "").replace(/\s+/g, " ").trim().slice(0, 160) ||
      `Watch ${input.title}${year ? ` (${year})` : ""} on Cinewood.`,
  };
}

export function mergeSeoMetadata<T extends object>(
  metadata: T,
  seo: ReturnType<typeof buildSeoMetadata>,
): T & ReturnType<typeof buildSeoMetadata> {
  const m = metadata as Record<string, unknown>;
  const existingKeywords = Array.isArray(m.keywords)
    ? (m.keywords as unknown[]).map((v) => String(v))
    : [];
  const existingHashtags = Array.isArray(m.hashtags)
    ? (m.hashtags as unknown[]).map((v) => String(v))
    : [];
  const keywords = uniqueStrings([...existingKeywords, ...seo.keywords], 50);
  const hashtags = uniqueStrings([...existingHashtags, ...seo.hashtags], 30);
  return {
    ...metadata,
    ...seo,
    keywords,
    hashtags,
    keywords_text: uniqueStrings(
      [...String(m.keywords_text || "").split("|"), ...keywords].map((v) => normalizeKeyword(v)),
      60,
    ).join(" | "),
    hashtags_text: uniqueStrings(
      [...String(m.hashtags_text || "").split(/\s+/), ...hashtags.map((h) => h.replace(/^#/, ""))].map((v) => normalizeKeyword(v)),
      40,
    ).join(" "),
  };
}
