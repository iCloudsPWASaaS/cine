import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  canonicalLanguage,
  detectLanguageFromText,
  languageCode,
  LANGUAGES,
} from "@/lib/languages";
import { createAdminClient } from "@/lib/db/client";
import {
  getTmdbDetails,
  pickTmdbTrailer,
  searchTmdb,
  tmdbConfigured,
} from "@/lib/tmdb";
import type { SourceType } from "@/lib/types";
import {
  detectSourceProvider,
  upgradeLegacyGatewayUrl,
  type DetectedProvider,
} from "@/lib/utils";

const execFileAsync = promisify(execFile);

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface GrabbedSourceItem {
  label: string;
  url: string;
  type: SourceType;
  quality: string | null;
  language: string | null;
  priority: number;
  providerSlug: string;
  providerName: string;
  baseUrl: string | null;
  season?: number | null;
  episode?: number | null;
}

type EpisodeRef = { season: number; episode: number };

const MAX_EPISODES_PER_SEASON = 200;
const MAX_EPISODES_TOTAL = 1000;

const IGNORED_IFRAME_HOSTS =
  /(?:googletagmanager|google-analytics|doubleclick|facebook\.com|twitter\.com|instagram\.com|disqus\.com|recaptcha|cloudflare\.com\/cdn-cgi|ads\.|adservice|googlesyndication|histats\.com|llvpn\.com)/i;

const IGNORED_EXTENSIONS =
  /\.(?:js|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|json|xml)(?:$|\?)/i;

const DEAD_VIDEO_HTML_PATTERN =
  /(?:this\s+video\s+doesn't\s+exist|video\s+not\s+found|media\s+not\s+found|movie\s+not\s+found|episode\s+not\s+found|file\s+not\s+found|file\s+is\s+no\s+longer\s+available|file\s+was\s+deleted|this\s+video\s+is\s+unavailable|video\s+(?:is\s+)?(?:missing|unavailable|removed|deleted)|video\s+has\s+been\s+(?:removed|deleted)|video\s+was\s+(?:removed|deleted)|this\s+video\s+(?:no\s+longer\s+exists|is\s+no\s+longer\s+available)|content\s+not\s+(?:found|available)|media\s+(?:is\s+)?(?:missing|unavailable)|no\s+video\s+found|source\s+not\s+found|no\s+sources?\s+found|id="__next_error__"|404\s+not\s+found|sorry,\s+this\s+video\s+has\s+been\s+removed|we\s+are\s+offline\s+now|path\s+not\s+found)/i;

type TopGatewayProvider = {
  slug: string;
  name: string;
  label: string;
  quality: string;
  priority: number;
  baseUrl: string;
  movieUrl: (id: number) => string;
  tvUrl: (id: number, season: number, episode: number) => string;
};

const TOP_GATEWAY_PROVIDERS: TopGatewayProvider[] = [
  {
    slug: "movies111",
    name: "111 Movies",
    label: "111 Movies �?� 1080p",
    quality: "1080p",
    priority: 60,
    baseUrl: "https://111movies.net",
    movieUrl: (id) => `https://111movies.net/movie/${id}`,
    tvUrl: (id, season, episode) =>
      `https://111movies.net/tv/${id}/${season}/${episode}`,
  },
  {
    slug: "vidlink",
    name: "VidLink Pro",
    label: "VidLink Pro �?� 1080p HLS",
    quality: "1080p",
    priority: 59,
    baseUrl: "https://vidlink.pro",
    movieUrl: (id) => `https://vidlink.pro/movie/${id}`,
    tvUrl: (id, season, episode) =>
      `https://vidlink.pro/tv/${id}/${season}/${episode}`,
  },
  {
    slug: "vidsrcmov",
    name: "VidSrc.Mov",
    label: "VidSrc.Mov �?� 1080p",
    quality: "1080p",
    priority: 58,
    baseUrl: "https://vidsrc.mov",
    movieUrl: (id) => `https://vidsrc.mov/embed/movie/${id}`,
    tvUrl: (id, season, episode) =>
      `https://vidsrc.mov/embed/tv/${id}/${season}/${episode}`,
  },
  {
    slug: "streamwish",
    name: "MultiEmbed",
    label: "MultiEmbed �?� Multi HD",
    quality: "HD",
    priority: 57,
    baseUrl: "https://multiembed.mov",
    movieUrl: (id) => `https://multiembed.mov/?video_id=${id}&tmdb=1`,
    tvUrl: (id, season, episode) =>
      `https://multiembed.mov/?video_id=${id}&tmdb=1&s=${season}&e=${episode}`,
  },
  {
    slug: "vidcore",
    name: "VidCore",
    label: "VidCore �?� 4K Adaptive",
    quality: "4K",
    priority: 56,
    baseUrl: "https://vidcore.io",
    movieUrl: (id) => `https://vidcore.io/movie/${id}`,
    tvUrl: (id, season, episode) =>
      `https://vidcore.io/tv/${id}/${season}/${episode}`,
  },
  {
    slug: "vidzen",
    name: "VidZen",
    label: "VidZen �?� 4K Adaptive",
    quality: "4K",
    priority: 55,
    baseUrl: "https://vidzen.fun",
    movieUrl: (id) => `https://vidzen.fun/movie/${id}`,
    tvUrl: (id, season, episode) =>
      `https://vidzen.fun/tv/${id}/${season}/${episode}`,
  },
  {
    slug: "vidrock",
    name: "VidRock",
    label: "VidRock �?� 1080p",
    quality: "1080p",
    priority: 54,
    baseUrl: "https://vidrock.to",
    movieUrl: (id) => `https://vidrock.to/movie/${id}`,
    tvUrl: (id, season, episode) =>
      `https://vidrock.to/tv/${id}/${season}/${episode}`,
  },
];

type GrabMovieRow = {
  title?: string | null;
  type?: string | null;
  tmdb_id?: string | number | null;
  metadata?: unknown;
};

function movieMediaKind(movie: GrabMovieRow | null | undefined): "movie" | "tv" {
  return movie?.type === "series" ? "tv" : "movie";
}

async function resolveMovieTmdbId(
  movie: GrabMovieRow | null | undefined,
  mediaKind: "movie" | "tv",
): Promise<number | null> {
  const direct = movie?.tmdb_id ? Math.abs(Number(movie.tmdb_id)) : null;
  if (direct && Number.isFinite(direct)) return direct;
  if (!movie?.title || !tmdbConfigured()) return null;

  try {
    const matches = await searchTmdb(movie.title);
    const match =
      matches.find((m) => (m.media_type === "tv" ? "tv" : "movie") === mediaKind) ||
      matches[0];
    const id = match?.id ? Math.abs(Number(match.id)) : null;
    return id && Number.isFinite(id) ? id : null;
  } catch {
    return null;
  }
}

async function getTmdbEpisodeRefs(tmdbId: number): Promise<EpisodeRef[]> {
  if (!tmdbConfigured()) return [];

  try {
    const details = await getTmdbDetails("tv", tmdbId);
    const refs: EpisodeRef[] = [];
    const seasons = (details.seasons || [])
      .map((season) => ({
        season: Number(season.season_number),
        count: Number(season.episode_count),
      }))
      .filter(
        (season) =>
          Number.isFinite(season.season) &&
          season.season > 0 &&
          Number.isFinite(season.count) &&
          season.count > 0,
      )
      .sort((a, b) => a.season - b.season);

    for (const season of seasons) {
      const count = Math.min(season.count, MAX_EPISODES_PER_SEASON);
      for (let episode = 1; episode <= count; episode += 1) {
        if (refs.length >= MAX_EPISODES_TOTAL) return refs;
        refs.push({ season: season.season, episode });
      }
    }

    if (refs.length === 0) {
      const total = Math.min(
        Number(details.number_of_episodes) || 0,
        MAX_EPISODES_TOTAL,
      );
      for (let episode = 1; episode <= total; episode += 1) {
        refs.push({ season: 1, episode });
      }
    }

    return refs;
  } catch {
    return [];
  }
}

function expandTvSourceToEpisodes(
  item: GrabbedSourceItem,
  refs: EpisodeRef[],
): GrabbedSourceItem[] {
  if (/\bS\d{1,3}\s*E\d{1,4}\b/i.test(item.label)) return [item];

  const hasPath = /\/1\/1(?=$|[/?#])/.test(item.url);
  const hasQuery = /([?&])s=1&e=1(?=$|[&#])/.test(item.url);
  if (!hasPath && !hasQuery) return [item];

  return refs.map((ref) => {
    let url = item.url;
    if (hasPath) {
      url = url.replace(
        /\/1\/1(?=$|[/?#])/,
        `/${ref.season}/${ref.episode}`,
      );
    }
    if (hasQuery) {
      url = url.replace(
        /([?&])s=1&e=1(?=$|[&#])/,
        `$1s=${ref.season}&e=${ref.episode}`,
      );
    }
    return {
      ...item,
      label: `${item.label} • S${ref.season} E${ref.episode}`,
      url,
      season: ref.season,
      episode: ref.episode,
    };
  });
}

async function buildTopGatewaySources(
  tmdbId: number | null,
  mediaKind: "movie" | "tv",
  movieTitle: string,
): Promise<GrabbedSourceItem[]> {
  if (!tmdbId) return [];

  const makeItem = (
    provider: TopGatewayProvider,
    url: string,
    ref?: EpisodeRef,
    priorityOverride?: number,
  ): GrabbedSourceItem => ({
    label: ref
      ? `${provider.label} • S${ref.season} E${ref.episode}`
      : provider.label,
    url,
    type: "embed",
    quality: provider.quality,
    language: null,
    priority: priorityOverride ?? provider.priority,
    providerSlug: provider.slug,
    providerName: provider.name,
    baseUrl: provider.baseUrl,
    season: ref?.season || null,
    episode: ref?.episode || null,
  });

  if (mediaKind === "movie") {
    const candidates = TOP_GATEWAY_PROVIDERS.map((provider) =>
      makeItem(provider, provider.movieUrl(tmdbId)),
    );
    const verified = await Promise.all(
      candidates.map(async (item) =>
        (await verifySourcePlayable(item, movieTitle)) ? item : null,
      ),
    );
    return verified.filter((item): item is GrabbedSourceItem => Boolean(item));
  }

  const refs = await getTmdbEpisodeRefs(tmdbId);
  const episodeRefs = refs.length > 0 ? refs : [{ season: 1, episode: 1 }];
  const sample = episodeRefs[0];
  const samples = TOP_GATEWAY_PROVIDERS.map((provider) =>
    makeItem(provider, provider.tvUrl(tmdbId, sample.season, sample.episode), sample),
  );
  const verifiedSamples = await Promise.all(
    samples.map(async (item) =>
      (await verifySourcePlayable(item, movieTitle)) ? item : null,
    ),
  );
  const playable = verifiedSamples.filter(
    (item): item is GrabbedSourceItem => Boolean(item),
  );

  const providers = playable
    .map((item) =>
      TOP_GATEWAY_PROVIDERS.find(
        (candidate) => candidate.slug === item.providerSlug,
      ),
    )
    .filter((provider): provider is TopGatewayProvider => Boolean(provider));
  if (providers.length === 0) return [];

  return episodeRefs.flatMap((ref, index) => {
    const offset = index % providers.length;
    const rotated = [
      ...providers.slice(offset),
      ...providers.slice(0, offset),
    ];
    return rotated.map((provider, rank) =>
      makeItem(
        provider,
        provider.tvUrl(tmdbId, ref.season, ref.episode),
        ref,
        Math.max(1, provider.priority - rank),
      ),
    );
  });
}

function resolveUrl(candidate: string, baseUrl?: string): string | null {
  const cleaned = candidate
    .replace(/\\+/g, "")
    .replace(/&amp;/g, "&")
    .trim();
  if (!cleaned || cleaned.startsWith("javascript:") || cleaned.startsWith("about:") || cleaned.startsWith("data:")) {
    return null;
  }
  try {
    const resolved = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned.startsWith("//") ? `https:${cleaned}` : cleaned);
    if (!["http:", "https:"].includes(resolved.protocol)) return null;
    if (IGNORED_IFRAME_HOSTS.test(resolved.hostname)) return null;
    if (IGNORED_EXTENSIONS.test(resolved.pathname)) return null;
    return upgradeLegacyGatewayUrl(resolved.toString());
  } catch {
    return null;
  }
}

function toGrabbedItem(detected: DetectedProvider, index = 0): GrabbedSourceItem {
  const suffix = index > 0 ? ` #${index + 1}` : "";
  const base = {
    label: `${detected.name}${detected.quality ? ` �?� ${detected.quality}` : ""}${suffix}`,
    url: upgradeLegacyGatewayUrl(detected.url),
    type: detected.type,
    quality: detected.quality || "HD",
    language: null as string | null,
    priority: Math.max(1, detected.priority - index),
    providerSlug: detected.slug,
    providerName: detected.name,
    baseUrl: detected.baseUrl,
  };
  return { ...base, language: inferLanguageFromProvider(base) };
}

function extractCandidateUrlsFromHtml(html: string, pageUrl: string): string[] {
  const found: string[] = [];
  const unescaped = html.replace(/\\\//g, "/");

  // 1. <iframe src="..."> or data-src / data-lazy-src
  const iframeRegex =
    /<iframe[^>]+(?:src|data-src|data-lazy-src|data-url)=["']([^"']+)["']/gi;
  for (const match of unescaped.matchAll(iframeRegex)) {
    const url = resolveUrl(match[1], pageUrl);
    if (url) found.push(url);
  }

  // 2. Elements with data-src / data-link / data-video / data-embed / data-iframe / data-file
  const dataAttrRegex =
    /data-(?:src|url|link|embed|video|iframe|file|drive|source|player)=["']([^"']+)["']/gi;
  for (const match of unescaped.matchAll(dataAttrRegex)) {
    const raw = match[1].trim();
    if (raw.startsWith("http://") || raw.startsWith("https://") || raw.startsWith("//") || raw.startsWith("/embed") || raw.startsWith("/e/")) {
      const url = resolveUrl(raw, pageUrl);
      if (url && url !== pageUrl) found.push(url);
    }
  }

  // 3. <video src="..."> and <source src="...">
  const mediaTagRegex = /<(?:video|source)[^>]+src=["']([^"']+)["']/gi;
  for (const match of unescaped.matchAll(mediaTagRegex)) {
    const url = resolveUrl(match[1], pageUrl);
    if (url) found.push(url);
  }

  // 4. Direct .m3u8 or .mp4 links in scripts/markup
  const streamRegex =
    /https?:\/\/[^\s"'<>\\`]+\.(?:m3u8|mp4)(?:\?[^\s"'<>\\`]*)?/gi;
  for (const match of unescaped.matchAll(streamRegex)) {
    const url = resolveUrl(match[0], pageUrl);
    if (url) found.push(url);
  }

  // 5. Known host links anywhere in scripts/HTML
  const hostLinkRegex =
    /https?:\/\/(?:[a-z0-9-]+\.)*(?:streamwish|swdyu|wishembed|sfastwish|flaswish|obeywish|cdnwish|asnwish|jodwish|swish|hlswish|playerwish|embedwish|filemoon|moonmov|kerapoxy|1azayf9w|bymo|fmoonembed|vidhide|vidhidepro|vidhidevip|vidhidepre|vidhidefast|earnvids|smoothpre|dhtpre|peytonepre|callistanise|dood|doodstream|d000d|d0000d|ds2play|ds2video|doods|do7go|myvidplay|vide0|streamtape|strtape|strcloud|mixdrop|voe|vidguard|vgfplay|listeamed|lulustream|luluvdo|mp4upload|vidlink|vidfast|2embed|nontongo|moviesapi|autoembed|multiembed|vidsrc|111movies|vidcore|vidzen|vidrock|123movies|plextream)\.[a-z0-9.]+\/[^\s"'<>\\`]+/gi;
  for (const match of unescaped.matchAll(hostLinkRegex)) {
    const url = resolveUrl(match[0], pageUrl);
    if (url) found.push(url);
  }

  return Array.from(new Set(found));
}

function isTrailerUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (
      /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(host)
    ) {
      return true;
    }
    return /(?:^|[./_-])(?:trailer|teaser|preview|promo)(?:[./_?!#-]|$)/i.test(
      parsed.pathname + parsed.search,
    );
  } catch {
    return /youtu(?:\.be|be\.com)/i.test(url);
  }
}

async function extractIndStreamSourceFromPage(
  html: string,
  pageUrl: string,
): Promise<GrabbedSourceItem | null> {
  const configMatch = html.match(
    /IndStreamPlayerConfigs\s*=\s*\{([\s\S]*?)\}/i,
  );
  const sourceMatch = configMatch?.[1].match(/\bsrc\s*:\s*["']([^"']+)["']/i);
  const scriptMatch = html.match(
    /<script[^>]+src=["']([^"']*player\.js[^"']*)["']/i,
  );
  if (!sourceMatch?.[1] || !scriptMatch?.[1]) return null;

  const scriptUrl = resolveUrl(scriptMatch[1], pageUrl);
  if (!scriptUrl) return null;

  let domain: string | null = null;
  try {
    const response = await fetch(scriptUrl, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/javascript,text/javascript,*/*",
        Referer: `${new URL(pageUrl).origin}/`,
      },
      signal: AbortSignal.timeout(6000),
    });
    if (response.ok) {
      const script = await response.text();
      domain =
        script.match(/AwsIndStreamDomain\s*=\s*["']([^"']+)["']/i)?.[1] || null;
    }
  } catch {
    return null;
  }
  if (!domain) return null;

  const trMatch = configMatch?.[1].match(
    /\btr\s*:\s*(?:false|0|["'](?:0|false)["']|(\d+))/i,
  );
  const tr = trMatch?.[1] && Number(trMatch[1]) > 0 ? `?tr=${Number(trMatch[1])}` : "";
  const baseUrl = domain.replace(/\/+$/, "");

  return {
    label: "IndStream • Super Player • HD",
    url: `${baseUrl}/play/${encodeURIComponent(sourceMatch[1])}${tr}`,
    type: "embed",
    quality: "HD",
    language: null,
    priority: 26,
    providerSlug: "indstream",
    providerName: "IndStream",
    baseUrl,
  };
}

function titleFromPageUrl(pageUrl: string): string | null {
  try {
    const parsed = new URL(pageUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const last = segments[segments.length - 1] || "";
    const title = decodeURIComponent(last)
      .replace(/\.(?:html?|php|asp(?:x)?)$/i, "")
      .replace(/^\d+[-_.\s]+/, "")
      .replace(/[-_+]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!title || /^(?:watch|movie|movies|tv|series|film|show|video|embed)$/i.test(title)) {
      return null;
    }
    return title;
  } catch {
    return null;
  }
}

function normalizeTitleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !["the", "and", "for", "movie", "part"].includes(token));
}

function languagesFromMetadata(metadata: unknown): string[] {
  const data = (metadata || {}) as {
    original_language?: string | null;
    languages?: string[] | null;
  };
  const found = [
    canonicalLanguage(data.original_language),
    ...(data.languages || []).map((value) => canonicalLanguage(value)),
  ].filter((value): value is string => Boolean(value));
  return LANGUAGES.map((language) => language.name).filter((name) =>
    found.includes(name),
  );
}

function languageFromMetadata(metadata: unknown): string | null {
  const languages = languagesFromMetadata(metadata);
  return languages.includes("Hindi") ? "Hindi" : languages[0] || null;
}

function inferLanguageFromProvider(item: Pick<GrabbedSourceItem, "providerSlug" | "url" | "label">): string | null {
  const slug = item.providerSlug.toLowerCase();
  const url = item.url.toLowerCase();
  if (slug === "plextream") return "Hindi";
  if (/plextream\.[a-z0-9.]+/.test(url)) return "Hindi";
  if (/\b(hindi|hin)\b/i.test(item.label)) return "Hindi";
  return null;
}

const REGIONAL_HINDI_CATEGORY_SLUGS = new Set([
  "south-indian-movies",
  "korean-movies",
  "indonesian-movies",
]);

async function movieWantsHindiVariants(
  db: ReturnType<typeof createAdminClient>,
  categoryId: string | null | undefined,
): Promise<boolean> {
  if (!categoryId) return false;
  const { data } = await db
    .from("categories")
    .select("slug")
    .eq("id", categoryId)
    .maybeSingle();
  const slug = typeof data?.slug === "string" ? data.slug : "";
  return REGIONAL_HINDI_CATEGORY_SLUGS.has(slug);
}

function dedupeSourceItems(items: GrabbedSourceItem[]): GrabbedSourceItem[] {
  const byUrl = new Map<string, GrabbedSourceItem>();
  for (const item of items) {
    if (!byUrl.has(item.url)) byUrl.set(item.url, item);
  }
  return Array.from(byUrl.values());
}

function addLanguageVariants(
  items: GrabbedSourceItem[],
  language: string | null,
): GrabbedSourceItem[] {
  const code = languageCode(language);
  if (language !== "Hindi" || !code) return items;

  const variants: GrabbedSourceItem[] = [];
  for (const item of items) {
    if (
      item.type !== "embed" ||
      !/vidlink\.pro|vidfast\.|nontongo\.|moviesapi\.to|vidsrc\.|multiembed\.mov|superembed\.stream|embed\.su/i.test(
        item.url,
      ) ||
      item.url.includes(`lang=${code}`)
    ) {
      continue;
    }
    try {
      const url = new URL(item.url);
      url.searchParams.set("lang", code);
      variants.push({
        ...item,
        label: `${item.label} • ${language}`,
        url: url.toString(),
        language,
        priority: Math.max(1, item.priority - 1),
      });
    } catch {
      // keep the original item when the url cannot be parsed
    }
  }
  return [...items, ...variants];
}

function canBeFramed(response: Response): boolean {
  const xFrameOptions = (response.headers.get("x-frame-options") || "")
    .trim()
    .toUpperCase();
  if (xFrameOptions.includes("DENY") || xFrameOptions.includes("SAMEORIGIN")) {
    return false;
  }

  const csp = response.headers.get("content-security-policy") || "";
  const frameAncestors = csp
    .match(/frame-ancestors\s+([^;]+)/i)?.[1]
    ?.trim()
    .toLowerCase();
  if (frameAncestors && frameAncestors !== "*") return false;

  return true;
}

async function probeSourceDead(
  item: Pick<GrabbedSourceItem, "url" | "type">,
): Promise<boolean> {
  if (item.type === "external") return false;

  if (item.type === "youtube") {
    const idMatch = item.url.match(/\/embed\/([A-Za-z0-9_-]{6,})/i);
    if (!idMatch?.[1]) return true;
    try {
      const watchUrl = `https://www.youtube.com/watch?v=${idMatch[1]}`;
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
        { headers: { "User-Agent": BROWSER_UA }, signal: AbortSignal.timeout(4500) },
      );
      return res.status === 404 || res.status === 401 || res.status === 410;
    } catch {
      return false;
    }
  }

  if (item.type === "hls" || item.type === "mp4") {
    try {
      const origin = new URL(item.url).origin;
      const res = await fetch(item.url, {
        method: "GET",
        headers: { "User-Agent": BROWSER_UA, Range: "bytes=0-2047", Referer: `${origin}/` },
        signal: AbortSignal.timeout(5500),
      });
      return res.status === 404 || res.status === 410 || res.status === 451;
    } catch {
      return false;
    }
  }

  try {
    const parsed = new URL(item.url);
    const res = await fetch(item.url, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        Referer: `${parsed.origin}/`,
      },
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
    });
    if (res.status === 404 || res.status === 410 || res.status === 451) return true;
    if (res.status >= 500) return false;
    const html = await res.text();
    if (!html) return false;
    return DEAD_VIDEO_HTML_PATTERN.test(html);
  } catch {
    return false;
  }
}

export async function verifySourcePlayable(
  item: GrabbedSourceItem,
  movieTitle?: string,
): Promise<boolean> {
  if (item.type === "external") return true;

  // 1. Verify YouTube embed via oEmbed API
  if (item.type === "youtube") {
    const idMatch = item.url.match(/\/embed\/([A-Za-z0-9_-]{6,})/i);
    if (!idMatch?.[1]) return false;
    try {
      const watchUrl = `https://www.youtube.com/watch?v=${idMatch[1]}`;
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
        {
          headers: { "User-Agent": BROWSER_UA },
          signal: AbortSignal.timeout(4500),
        },
      );
      return res.ok;
    } catch {
      return false;
    }
  }

  // 2. Verify direct HLS (.m3u8) or MP4 stream reachability
  if (item.type === "hls" || item.type === "mp4") {
    try {
      const origin = new URL(item.url).origin;
      const res = await fetch(item.url, {
        method: "GET",
        headers: {
          "User-Agent": BROWSER_UA,
          Range: "bytes=0-2047",
          Referer: `${origin}/`,
        },
        signal: AbortSignal.timeout(5500),
      });
      if (!res.ok && res.status !== 206) return false;
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (item.type === "hls") {
        if (
          contentType.includes("mpegurl") ||
          contentType.includes("octet-stream") ||
          contentType.includes("audio/") ||
          contentType.includes("video/")
        ) {
          return true;
        }
        const sample = await res.text();
        return sample.includes("#EXTM3U");
      }
      return !contentType.includes("text/html");
    } catch {
      return false;
    }
  }

  // 3. Verify iframe embed provider (checks server is online + video exists)
  try {
    const parsed = new URL(item.url);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const res = await fetch(item.url, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        Referer: `${parsed.origin}/`,
      },
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
    });

    if (res.status === 404 || res.status === 410 || res.status === 451 || res.status >= 500) {
      return false;
    }
    if (!canBeFramed(res)) return false;

    const html = await res.text();
    if (!html || html.length < 120) return false;

    if (DEAD_VIDEO_HTML_PATTERN.test(html)) {
      return false;
    }

    // PlexStream (plextream.work/embed.php?id=...) is a hosted player page.
    // Unknown/invalid ids answer 404, so any other OK response is playable.
    if (/(?:^|\.)plextream\./.test(host)) {
      return res.ok;
    }

    if (movieTitle) {
      const lowerHtml = html.toLowerCase();
      if (
        normalizeTitleTokens(movieTitle).some((token) =>
          lowerHtml.includes(token),
        )
      ) {
        return res.ok;
      }
    }

    // Host-specific existence checks
    if (host.includes("multiembed.mov") || host.includes("streamingnow.mov")) {
      return res.ok && !html.includes("This video doesn't exist");
    }

    if (host.includes("2embed.")) {
      const pageTitle = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || "").trim();
      return Boolean(pageTitle) && !/^2embed\.cc\s*-\s*player$/i.test(pageTitle);
    }

    if (host.includes("vidlink.")) {
      return res.ok && !html.includes("__next_error__");
    }

    if (host.includes("vidfast.")) {
      return res.ok;
    }

    if (host.includes("nontongo.")) {
      const pageTitle = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || "").trim();
      return Boolean(pageTitle) && !/bad gateway|error|404/i.test(pageTitle);
    }

    return res.ok;
  } catch {
    return false;
  }
}

async function tryYtDlp(targetUrl: string): Promise<GrabbedSourceItem[]> {
  try {
    const { stdout } = await execFileAsync(
      "yt-dlp",
      ["-J", "--no-playlist", "--no-warnings", targetUrl],
      { timeout: 12000, maxBuffer: 16 * 1024 * 1024 },
    );
    const info = JSON.parse(stdout) as {
      url?: string;
      formats?: {
        url?: string;
        ext?: string;
        height?: number;
        protocol?: string;
        acodec?: string;
        vcodec?: string;
      }[];
    };

    const items: GrabbedSourceItem[] = [];
    const formats = Array.isArray(info.formats) ? info.formats : [];
    const playable = formats.filter(
      (f) =>
        f.url &&
        f.vcodec !== "none" &&
        (f.protocol?.includes("m3u8") || f.ext === "mp4" || f.url.includes(".m3u8")),
    );

    const best = playable.slice(-3).reverse();
    for (const f of best) {
      if (!f.url) continue;
      const isHls =
        Boolean(f.protocol?.includes("m3u8")) || f.url.includes(".m3u8");
      const quality = f.height ? `${f.height}p` : isHls ? "Auto" : "HD";
      items.push({
        label: `${isHls ? "Adaptive HLS" : "Direct MP4"} • ${quality}`,
        url: f.url,
        type: isHls ? "hls" : "mp4",
        quality,
        language: null,
        priority: isHls ? 30 : 28,
        providerSlug: isHls ? "adaptive-hls" : "open-cinema",
        providerName: isHls ? "Adaptive HLS" : "Open Cinema",
        baseUrl: null,
      });
    }

    if (items.length === 0 && info.url) {
      const detected = detectSourceProvider(info.url);
      if (detected) items.push(toGrabbedItem(detected));
    }

    return items;
  } catch {
    return [];
  }
}

async function inspectPageUrl(
  pageUrl: string,
  depth = 0,
): Promise<GrabbedSourceItem[]> {
  const results: GrabbedSourceItem[] = [];
  const nestedPages: string[] = [];

  try {
    const origin = new URL(pageUrl).origin;
    const response = await fetch(pageUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        Referer: `${origin}/`,
      },
      signal: AbortSignal.timeout(9000),
    });

    if (response.ok) {
      const contentType = response.headers.get("content-type") || "";
      if (
        contentType.includes("mpegurl") ||
        contentType.includes("apple.mpegurl")
      ) {
        const detected = detectSourceProvider(`${pageUrl}#.m3u8`);
        if (detected) {
          return [{ ...toGrabbedItem(detected), url: pageUrl }];
        }
      }
      if (contentType.startsWith("video/")) {
        return [
          {
            label: "Direct MP4 • HD",
            url: pageUrl,
            type: "mp4",
            quality: "HD",
            language: null,
            priority: 28,
            providerSlug: "open-cinema",
            providerName: "Open Cinema",
            baseUrl: origin,
          },
        ];
      }

      const html = await response.text();
      const indStreamSource = await extractIndStreamSourceFromPage(
        html,
        pageUrl,
      );
      if (indStreamSource) results.push(indStreamSource);

      const candidates = extractCandidateUrlsFromHtml(html, pageUrl);
      for (const candidate of candidates) {
        if (isTrailerUrl(candidate)) continue;
        const detected = detectSourceProvider(candidate);
        if (!detected) continue;

        if (detected.key !== "embed") {
          results.push(toGrabbedItem(detected));
        } else {
          results.push(toGrabbedItem(detected));
          if (depth < 1 && nestedPages.length < 3) {
            nestedPages.push(detected.url);
          }
        }
      }
    }
  } catch {
    // Page fetch timed out or blocked; continue to yt-dlp / direct fallback
  }

  for (const nestedUrl of nestedPages) {
    const nestedItems = await inspectPageUrl(nestedUrl, depth + 1);
    for (const item of nestedItems) {
      if (
        item.providerSlug !== "embed" &&
        item.providerSlug !== "youtube" &&
        !isTrailerUrl(item.url)
      ) {
        results.push(item);
      }
    }
  }

  if (results.length === 0 && depth === 0) {
    const ytdlpItems = await tryYtDlp(pageUrl);
    results.push(...ytdlpItems);
  }

  return results;
}

export async function grabSourcesFromInput(
  rawInput: string,
): Promise<GrabbedSourceItem[]> {
  const input = rawInput.trim();
  if (!input) return [];

  const tokens: string[] = [];

  // Extract any <iframe src="..."> first
  for (const match of input.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)) {
    if (match[1]) tokens.push(match[1].trim());
  }

  // Extract all http(s) or protocol-relative URLs
  for (const match of input.matchAll(/(?:https?:)?\/\/[^\s"'<>\\,]+/gi)) {
    const candidate = match[0].startsWith("//")
      ? `https:${match[0]}`
      : match[0];
    tokens.push(candidate);
  }

  const uniqueTokens = Array.from(new Set(tokens));
  if (uniqueTokens.length === 0) {
    const single = detectSourceProvider(input);
    return single ? [toGrabbedItem(single)] : [];
  }

  const collected: GrabbedSourceItem[] = [];

  for (const token of uniqueTokens) {
    const detected = detectSourceProvider(token);
    if (!detected) continue;

    // Known provider (StreamWish, FileMoon, DoodStream, VidHide, YouTube, HLS, MP4)
    // or explicit embed path (/e/, /embed/, /player) -> add directly without scraping
    const isDirectEmbedPath = /\/(?:e|embed|player)\//i.test(token);
    const isProviderWatchPage =
      detected.key === "123movies" &&
      /\/(?:movies?|watch|series|tv|film|show)\//i.test(token);
    const shouldInspectAsPage = detected.key === "embed" || isProviderWatchPage;
    if (!shouldInspectAsPage || isDirectEmbedPath) {
      collected.push(toGrabbedItem(detected));
      continue;
    }

    // Otherwise, inspect the page for active embedded sources / streams
    const extracted = await inspectPageUrl(detected.url);
    if (extracted.length > 0) {
      collected.push(...extracted);
    } else if (/\/(?:watch|movie|series|tv|film|show)\b/i.test(detected.url)) {
      // A watch page URL that blocked scraping — let autoDiscoverSourcesForMovie handle it
      continue;
    } else {
      // Fallback: treat the provided URL itself as an embed source
      collected.push(toGrabbedItem(detected));
    }
  }

  // Deduplicate by normalized URL and number duplicate provider labels cleanly
  const byUrl = new Map<string, GrabbedSourceItem>();
  for (const item of collected) {
    if (!byUrl.has(item.url)) {
      byUrl.set(item.url, item);
    }
  }

  const deduped = Array.from(byUrl.values());
  const providerCounts = new Map<string, number>();
  for (const item of deduped) {
    providerCounts.set(
      item.providerSlug,
      (providerCounts.get(item.providerSlug) || 0) + 1,
    );
  }

  const providerSeen = new Map<string, number>();
  return deduped.map((item) => {
    const totalForProvider = providerCounts.get(item.providerSlug) || 1;
    const index = providerSeen.get(item.providerSlug) || 0;
    providerSeen.set(item.providerSlug, index + 1);
    const suffix = totalForProvider > 1 ? ` #${index + 1}` : "";
    return {
      ...item,
      label: `${item.providerName}${item.quality ? ` • ${item.quality}` : ""}${suffix}`,
      priority: Math.max(1, item.priority - index),
    };
  });
}

const DEFAULT_REGISTRY_PROVIDERS = [
  {
    name: "111 Movies",
    slug: "movies111",
    type: "embed" as const,
    base_url: "https://111movies.net",
    is_active: true,
    notes: "Top-priority 1080p multi-server embed gateway.",
  },
  {
    name: "VidSrc.Mov",
    slug: "vidsrcmov",
    type: "embed" as const,
    base_url: "https://vidsrc.mov",
    is_active: true,
    notes: "Top-priority 1080p multi-server embed gateway.",
  },
  {
    name: "VidCore",
    slug: "vidcore",
    type: "embed" as const,
    base_url: "https://vidcore.io",
    is_active: true,
    notes: "Top-priority adaptive 4K embed gateway.",
  },
  {
    name: "VidZen",
    slug: "vidzen",
    type: "embed" as const,
    base_url: "https://vidzen.fun",
    is_active: true,
    notes: "Top-priority adaptive 4K embed gateway.",
  },
  {
    name: "VidLink Pro",
    slug: "vidlink",
    type: "embed" as const,
    base_url: "https://vidlink.pro",
    is_active: true,
    notes: "Fast 1080p adaptive HLS embed gateway.",
  },
  {
    name: "VidFast",
    slug: "vidfast",
    type: "embed" as const,
    base_url: "https://vidfast.pro",
    is_active: true,
    notes: "1080p multi-audio HLS embed gateway.",
  },
  {
    name: "StreamWish",
    slug: "streamwish",
    type: "embed" as const,
    base_url: "https://streamwish.to",
    is_active: true,
    notes: "StreamWish / MultiEmbed HD provider.",
  },
  {
    name: "FileMoon",
    slug: "filemoon",
    type: "embed" as const,
    base_url: "https://filemoon.sx",
    is_active: true,
    notes: "FileMoon / AutoEmbed 1080p provider.",
  },
  {
    name: "VidHide",
    slug: "vidhide",
    type: "embed" as const,
    base_url: "https://vidhidepro.com",
    is_active: true,
    notes: "VidHide / VidSrc SU adaptive HLS provider.",
  },
  {
    name: "DoodStream",
    slug: "doodstream",
    type: "embed" as const,
    base_url: "https://doodstream.com",
    is_active: true,
    notes: "DoodStream / 2Embed HD provider.",
  },
  {
    name: "NontonGo",
    slug: "nontongo",
    type: "embed" as const,
    base_url: "https://www.nontongo.win",
    is_active: true,
    notes: "Multi-subtitle HD embed provider.",
  },
  {
    name: "MoviesAPI",
    slug: "moviesapi",
    type: "embed" as const,
    base_url: "https://moviesapi.to",
    is_active: true,
    notes: "VidSpark 1080p multi-server embed provider.",
  },
  {
    name: "VidSrc",
    slug: "vidsrc",
    type: "embed" as const,
    base_url: "https://vidsrc.dev",
    is_active: true,
    notes: "VidSrc multi-server backup embed provider.",
  },
  {
    name: "Videasy",
    slug: "videasy",
    type: "embed" as const,
    base_url: "https://player.videasy.net",
    is_active: true,
    notes: "Videasy 1080p multi-audio embed provider.",
  },
  {
    name: "Embed.su",
    slug: "embedsu",
    type: "embed" as const,
    base_url: "https://embed.su",
    is_active: true,
    notes: "Embed.su 1080p HD embed provider.",
  },
  {
    name: "SuperEmbed",
    slug: "superembed",
    type: "embed" as const,
    base_url: "https://superembed.stream",
    is_active: true,
    notes: "SuperEmbed multi-server HD embed provider.",
  },
  {
    name: "VidRock",
    slug: "vidrock",
    type: "embed" as const,
    base_url: "https://vidrock.to",
    is_active: true,
    notes: "VidRock embed/search source (supports movies and series).",
  },
  {
    name: "123Movies",
    slug: "123movies",
    type: "embed" as const,
    base_url: "https://123movies9.bar",
    is_active: true,
    notes: "123Movies embed/search source (adult-marked by admin).",
  },
  {
    name: "PlexStream",
    slug: "plextream",
    type: "embed" as const,
    base_url: "https://plextream.work",
    is_active: true,
    notes: "Hindi-audio embed source.",
  },
  {
    name: "IndStream",
    slug: "indstream",
    type: "embed" as const,
    base_url: "https://quske451vub.com",
    is_active: true,
    notes: "Allmovieland / Hdmovie2 generated Super Player source.",
  },
];

export async function ensureDefaultProvidersInRegistry() {
  const db = createAdminClient();
  await db
    .from("sources")
    .upsert(DEFAULT_REGISTRY_PROVIDERS, {
      onConflict: "slug",
      ignoreDuplicates: true,
    });
}

function normalizeArchiveTitle(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function extractTitleYear(title: string): { clean: string; year: string | null } {
  const yearMatch = title.match(/\b(19|20)\d{2}\b/);
  return {
    clean: title.replace(/\((?:19|20)\d{2}\)/g, "").replace(/\s+/g, " ").trim(),
    year: yearMatch ? yearMatch[0] : null,
  };
}

async function searchVidrockSources(
  title: string,
  mediaKind: "movie" | "tv",
  tmdbId: number | null,
): Promise<GrabbedSourceItem[]> {
  const items: GrabbedSourceItem[] = [];
  if (tmdbId) {
    const base = "https://vidrock.to";
    const url =
      mediaKind === "tv"
        ? `${base}/tv/${tmdbId}/1/1`
        : `${base}/movie/${tmdbId}`;
    items.push({
      label: `VidRock �?� ${mediaKind === "tv" ? "S1 E1" : "1080p"}`,
      url,
      type: "embed",
      quality: "1080p",
      language: null,
      priority: 24,
      providerSlug: "vidrock",
      providerName: "VidRock",
      baseUrl: base,
      season: mediaKind === "tv" ? 1 : null,
      episode: mediaKind === "tv" ? 1 : null,
    });
  }

  // Best-effort site search scrape (SPA; may return shell but sometimes contains links).
  try {
    const q = encodeURIComponent(title.trim());
    const res = await fetch(`https://vidrock.to/search?q=${q}`, {
      headers: { "User-Agent": BROWSER_UA, Accept: "text/html,*/*" },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const html = await res.text();
      for (const m of html.matchAll(/https?:\/\/vidrock\.to\/(?:movie|tv)\/\d+[^\s"'<>]*/gi)) {
        const url = resolveUrl(m[0], "https://vidrock.to");
        if (!url) continue;
        const detected = detectSourceProvider(url);
        if (detected) items.push(toGrabbedItem(detected));
      }
    }
  } catch {
    // ignore
  }

  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.url) ? false : (seen.add(i.url), true)));
}

async function search123MoviesSources(
  title: string,
  mediaKind: "movie" | "tv",
): Promise<GrabbedSourceItem[]> {
  const { clean } = extractTitleYear(title);
  const q = encodeURIComponent(clean || title);
  const bases = ["https://0123movies9.lol", "https://123movies9.bar", "https://123moviesfree.net"];
  const out: GrabbedSourceItem[] = [];
  for (const base of bases) {
    try {
      const res = await fetch(`${base}/search/${q.replace(/%20/g, "-")}`, {
        headers: { "User-Agent": BROWSER_UA, Accept: "text/html,*/*" },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const tokens = normalizeTitleTokens(clean || title);
      for (const m of html.matchAll(/href=["']([^"']+)["']/gi)) {
        const url = resolveUrl(m[1], base);
        if (!url) continue;
        if (!/\/(?:movie|tv|watch|film|series|movies)\//i.test(url)) continue;
        const lower = url.toLowerCase();
        const hits = tokens.filter((t) => lower.includes(t)).length;
        if (tokens.length > 0 && hits < Math.min(2, tokens.length)) continue;
        const detected = detectSourceProvider(url);
        const item = detected
          ? toGrabbedItem(detected)
          : ({
              label: `123Movies • ${mediaKind === "tv" ? "Series" : "Movie"}`,
              url,
              type: "embed" as const,
              quality: "HD",
              language: null,
              priority: 18,
              providerSlug: "123movies",
              providerName: "123Movies",
              baseUrl: base,
            } as GrabbedSourceItem);
        out.push({ ...item, label: item.label.includes("18+") ? item.label : `${item.label} • 18+` });
      }
      if (out.length > 0) break;
    } catch {
      // try next mirror
    }
  }
  const seen = new Set<string>();
  return out.filter((i) => (seen.has(i.url) ? false : (seen.add(i.url), true))).slice(0, 6);
}

async function searchInternetArchiveStreams(
  title: string,
): Promise<GrabbedSourceItem[]> {
  try {
    const query = `title:("${title.replace(/"/g, "")}") AND mediatype:(movies)`;
    const searchUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}&fl[]=identifier,title&rows=3&page=1&output=json`;
    const res = await fetch(searchUrl, { signal: AbortSignal.timeout(6500) });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      response?: { docs?: { identifier?: string; title?: string }[] };
    };
    const targetNorm = normalizeArchiveTitle(title);
    const matchedDoc = (json.response?.docs || []).find((doc) => {
      if (!doc.identifier || !doc.title) return false;
      const docNorm = normalizeArchiveTitle(doc.title);
      return docNorm === targetNorm || docNorm.startsWith(`${targetNorm} `);
    });
    const identifier = matchedDoc?.identifier;
    if (!identifier) return [];

    const metaRes = await fetch(
      `https://archive.org/metadata/${encodeURIComponent(identifier)}`,
      { signal: AbortSignal.timeout(6500) },
    );
    if (!metaRes.ok) return [];
    const meta = (await metaRes.json()) as {
      files?: { name?: string; format?: string; size?: string | number }[];
    };
    const files = meta.files || [];
    const isDemoShort =
      /^(big buck bunny|sintel|tears of steel|elephants dream)$/i.test(
        title.trim(),
      );
    const minBytes = isDemoShort ? 5 * 1024 * 1024 : 35 * 1024 * 1024;

    const mp4File = files.find((f) => {
      if (!f.name || !/\.mp4$/i.test(f.name)) return false;
      if (f.name.includes("_ia") || /sample|trailer|promo/i.test(f.name)) {
        return false;
      }
      const size = Number(f.size || 0);
      return size >= minBytes;
    });
    const hlsFile = files.find((f) => f.name && /\.m3u8$/i.test(f.name));

    const items: GrabbedSourceItem[] = [];
    if (mp4File?.name) {
      items.push({
        label: "Open Cinema • MP4",
        url: `https://archive.org/download/${identifier}/${encodeURIComponent(mp4File.name)}`,
        type: "mp4",
        quality: "HD",
        language: null,
        priority: 30,
        providerSlug: "open-cinema",
        providerName: "Open Cinema",
        baseUrl: "https://archive.org",
      });
    }
    if (hlsFile?.name) {
      items.push({
        label: "Adaptive HLS • Auto",
        url: `https://archive.org/download/${identifier}/${encodeURIComponent(hlsFile.name)}`,
        type: "hls",
        quality: "Auto",
        language: null,
        priority: 31,
        providerSlug: "adaptive-hls",
        providerName: "Adaptive HLS",
        baseUrl: "https://archive.org",
      });
    }
    return items;
  } catch {
    return [];
  }
}

export async function autoDiscoverSourcesForMovie(
  movieId: string,
  preferredLanguage?: string | null,
  options?: { forceHindiVariants?: boolean },
): Promise<GrabbedSourceItem[]> {
  const db = createAdminClient();
  const { data: movie } = await db
    .from("movies")
    .select(
      "id, title, original_title, slug, type, tmdb_id, imdb_id, trailer_url, metadata, category_id",
    )
    .eq("id", movieId)
    .maybeSingle();

  if (!movie) return [];

  const wantsHindiVariants =
    Boolean(options?.forceHindiVariants) ||
    (await movieWantsHindiVariants(db, movie.category_id));

  await ensureDefaultProvidersInRegistry();

  const { data: registry } = await db
    .from("sources")
    .select("id, name, slug, type, base_url, is_active, notes")
    .eq("is_active", true);

  const mediaKind = movieMediaKind(movie);
  const tmdbAbs = await resolveMovieTmdbId(movie, mediaKind);
  const detectedLanguage =
    canonicalLanguage(preferredLanguage) || languageFromMetadata(movie.metadata);

  const primaryGateways: GrabbedSourceItem[] = [];
  const secondarySpaGateways: GrabbedSourceItem[] = [];

  // 1. Built-in multi-server full-movie embed gateways (indexed by TMDB ID)
  if (tmdbAbs) {
    const isTv = mediaKind === "tv";

    primaryGateways.push(
      {
        label: "VidLink Pro • 1080p HLS",
        url: isTv
          ? `https://vidlink.pro/tv/${tmdbAbs}/1/1`
          : `https://vidlink.pro/movie/${tmdbAbs}`,
        type: "embed",
        quality: "1080p",
        language: null,
        priority: 29,
        providerSlug: "vidlink",
        providerName: "VidLink Pro",
        baseUrl: "https://vidlink.pro",
      },
      {
        label: "VidFast • 1080p Auto",
        url: isTv
          ? `https://vidfast.pro/tv/${tmdbAbs}/1/1`
          : `https://vidfast.pro/movie/${tmdbAbs}`,
        type: "embed",
        quality: "1080p",
        language: null,
        priority: 28,
        providerSlug: "vidfast",
        providerName: "VidFast",
        baseUrl: "https://vidfast.pro",
      },
      {
        label: "DoodStream • 2Embed HD",
        url: isTv
          ? `https://www.2embed.cc/embedtvfull/${tmdbAbs}`
          : `https://www.2embed.cc/embed/${tmdbAbs}`,
        type: "embed",
        quality: "HD",
        language: null,
        priority: 25,
        providerSlug: "doodstream",
        providerName: "DoodStream",
        baseUrl: "https://doodstream.com",
      },
      {
        label: "StreamWish • Multi HD",
        url: isTv
          ? `https://multiembed.mov/?video_id=${tmdbAbs}&tmdb=1&s=1&e=1`
          : `https://multiembed.mov/?video_id=${tmdbAbs}&tmdb=1`,
        type: "embed",
        quality: "HD",
        language: null,
        priority: 24,
        providerSlug: "streamwish",
        providerName: "StreamWish",
        baseUrl: "https://streamwish.to",
      },
      {
        label: "NontonGo • Multi-Sub HD",
        url: isTv
          ? `https://www.nontongo.win/embed/tv/${tmdbAbs}/1/1`
          : `https://www.nontongo.win/embed/movie/${tmdbAbs}`,
        type: "embed",
        quality: "HD",
        language: null,
        priority: 23,
        providerSlug: "nontongo",
        providerName: "NontonGo",
        baseUrl: "https://www.nontongo.win",
      },
      {
        label: "Videasy • 1080p Auto",
        url: isTv
          ? `https://player.videasy.net/tv/${tmdbAbs}/1/1`
          : `https://player.videasy.net/movie/${tmdbAbs}`,
        type: "embed",
        quality: "1080p",
        language: null,
        priority: 27,
        providerSlug: "videasy",
        providerName: "Videasy",
        baseUrl: "https://player.videasy.net",
      },
      {
        label: "Embed.su • 1080p HD",
        url: isTv
          ? `https://embed.su/embed/tv/${tmdbAbs}/1/1`
          : `https://embed.su/embed/movie/${tmdbAbs}`,
        type: "embed",
        quality: "1080p",
        language: null,
        priority: 26,
        providerSlug: "embedsu",
        providerName: "Embed.su",
        baseUrl: "https://embed.su",
      },
      {
        label: "SuperEmbed • Multi HD",
        url: isTv
          ? `https://superembed.stream/v3/embed/tv/?tmdb_id=${tmdbAbs}&s=1&e=1`
          : `https://superembed.stream/v3/embed/movie/?tmdb_id=${tmdbAbs}`,
        type: "embed",
        quality: "HD",
        language: null,
        priority: 22,
        providerSlug: "superembed",
        providerName: "SuperEmbed",
        baseUrl: "https://superembed.stream",
      },
    );

    secondarySpaGateways.push(
      {
        label: "FileMoon • 1080p Auto",
        url: isTv
          ? `https://player.autoembed.me/embed/tv/${tmdbAbs}/1/1`
          : `https://player.autoembed.me/embed/movie/${tmdbAbs}`,
        type: "embed",
        quality: "1080p",
        language: null,
        priority: 27,
        providerSlug: "filemoon",
        providerName: "FileMoon",
        baseUrl: "https://filemoon.sx",
      },
      {
        label: "VidHide • Adaptive HLS",
        url: isTv
          ? `https://vidsrc.su/embed/tv/${tmdbAbs}/1/1`
          : `https://vidsrc.su/embed/movie/${tmdbAbs}`,
        type: "embed",
        quality: "1080p",
        language: null,
        priority: 26,
        providerSlug: "vidhide",
        providerName: "VidHide",
        baseUrl: "https://vidhidepro.com",
      },
      {
        label: "MoviesAPI • VidSpark HD",
        url: isTv
          ? `https://moviesapi.to/tv/${tmdbAbs}-1-1`
          : `https://moviesapi.to/movie/${tmdbAbs}`,
        type: "embed",
        quality: "1080p",
        language: null,
        priority: 22,
        providerSlug: "moviesapi",
        providerName: "MoviesAPI",
        baseUrl: "https://moviesapi.to",
      },
      {
        label: "VidSrc • Multi-Server HD",
        url: isTv
          ? `https://vidsrc.dev/embed/tv/${tmdbAbs}/1/1`
          : `https://vidsrc.dev/embed/movie/${tmdbAbs}`,
        type: "embed",
        quality: "1080p",
        language: null,
        priority: 21,
        providerSlug: "vidsrc",
        providerName: "VidSrc",
        baseUrl: "https://vidsrc.dev",
      },
      {
        label: "VidSrc.To • Multi-Server HD",
        url: isTv
          ? `https://vidsrc.to/embed/tv/${tmdbAbs}/1/1`
          : `https://vidsrc.to/embed/movie/${tmdbAbs}`,
        type: "embed",
        quality: "1080p",
        language: null,
        priority: 20,
        providerSlug: "vidsrc",
        providerName: "VidSrc.To",
        baseUrl: "https://vidsrc.to",
      },
      {
        label: "StreamWish • Direct HD",
        url: `https://multiembed.mov/directstream.php?video_id=${tmdbAbs}&tmdb=1`,
        type: "embed",
        quality: "HD",
        language: null,
        priority: 19,
        providerSlug: "streamwish",
        providerName: "StreamWish",
        baseUrl: "https://multiembed.mov",
      },
      {
        label: "DoodStream • 2Embed Alternate",
        url: isTv
          ? `https://www.2embed.to/embed/tmdb/tv?id=${tmdbAbs}&s=1&e=1`
          : `https://www.2embed.to/embed/tmdb/movie?id=${tmdbAbs}`,
        type: "embed",
        quality: "HD",
        language: null,
        priority: 18,
        providerSlug: "doodstream",
        providerName: "DoodStream",
        baseUrl: "https://doodstream.com",
      },
    );
  }

  // 2. Expand any Source Registry templates containing {tmdb_id}, {imdb_id}, {slug}, or {title}
  const templateCandidates: GrabbedSourceItem[] = [];
  for (const reg of registry || []) {
    const base = (reg.base_url as string | null)?.trim();
    if (!base) continue;

    if (
      base.includes("{tmdb_id}") ||
      base.includes("{imdb_id}") ||
      base.includes("{slug}") ||
      base.includes("{title}")
    ) {
      if (base.includes("{tmdb_id}") && !tmdbAbs) continue;
      if (base.includes("{imdb_id}") && !movie.imdb_id) continue;

      const expanded = base
        .replace(/\{type\}/gi, mediaKind)
        .replace(/\{tmdb_id\}/gi, String(tmdbAbs || ""))
        .replace(/\{imdb_id\}/gi, String(movie.imdb_id || ""))
        .replace(/\{slug\}/gi, encodeURIComponent(movie.slug))
        .replace(/\{title\}/gi, encodeURIComponent(movie.title));

      templateCandidates.push({
        label: `${reg.name} • HD`,
        url: upgradeLegacyGatewayUrl(expanded),
        type: (reg.type as SourceType) || "embed",
        quality: "HD",
        language: null,
        priority: 20,
        providerSlug: reg.slug as string,
        providerName: reg.name as string,
        baseUrl: base,
      });
    }
  }

  // 3. YouTube trailer candidate
  const trailerCandidates: GrabbedSourceItem[] = [];
  if (movie.trailer_url) {
    const detected = detectSourceProvider(movie.trailer_url);
    if (detected) {
      trailerCandidates.push({
        ...toGrabbedItem(detected),
        label: "Official Trailer • HD",
        priority: 5,
      });
    }
  } else if (tmdbAbs && tmdbConfigured()) {
    try {
      const details = await getTmdbDetails(mediaKind, tmdbAbs);
      const trailer = pickTmdbTrailer(details);
      if (trailer?.key) {
        trailerCandidates.push({
          label: `Official Trailer${trailer.name ? ` • ${trailer.name}` : ""}`,
          url: `https://www.youtube.com/embed/${trailer.key}`,
          type: "youtube",
          quality: "HD",
          language: null,
          priority: 5,
          providerSlug: "youtube",
          providerName: "YouTube",
          baseUrl: "https://www.youtube.com",
        });
      }
    } catch {
      // ignore TMDB error
    }
  }

  // 3b. Hindi-audio embed gateways. PlexStream links are picked up from the
  // Source Registry / pasted input (per-title embed ids), so nothing is
  // auto-generated here.
  const hindiGatewayCandidates: GrabbedSourceItem[] = [];

  // 3c. VidRock + 123Movies (search/grab). 123Movies marked as adult (18+).
  const adultSearchCandidates: GrabbedSourceItem[] = [
    ...(await searchVidrockSources(movie.title, mediaKind, tmdbAbs)),
    ...(await search123MoviesSources(movie.title, mediaKind)),
  ];

  // 4. Verify all candidates in parallel before returning
  const [
    verifiedPrimary,
    verifiedSecondary,
    verifiedTemplates,
    archiveStreams,
    verifiedTrailers,
    verifiedHindi,
    verifiedAdultSearch,
  ] = await Promise.all([
    Promise.all(
      primaryGateways.map(async (item) =>
        (await verifySourcePlayable(item, movie.title)) ? item : null,
      ),
    ),
    Promise.all(
      secondarySpaGateways.map(async (item) =>
        (await verifySourcePlayable(item, movie.title)) ? item : null,
      ),
    ),
    Promise.all(
      templateCandidates.map(async (item) =>
        (await verifySourcePlayable(item, movie.title)) ? item : null,
      ),
    ),
    searchInternetArchiveStreams(movie.title).then((items) =>
      Promise.all(
        items.map(async (item) =>
          (await verifySourcePlayable(item, movie.title)) ? item : null,
        ),
      ),
    ),
    Promise.all(
      trailerCandidates.map(async (item) =>
        (await verifySourcePlayable(item, movie.title)) ? item : null,
      ),
    ),
    Promise.all(
      hindiGatewayCandidates.map(async (item) =>
        (await verifySourcePlayable(item, movie.title)) ? item : null,
      ),
    ),
    Promise.all(
      adultSearchCandidates.map(async (item) =>
        (await verifySourcePlayable(item, movie.title)) ? item : null,
      ),
    ),
  ]);

  const validPrimary = verifiedPrimary.filter(
    (item): item is GrabbedSourceItem => Boolean(item),
  );
  const validSecondary = verifiedSecondary.filter(
    (item): item is GrabbedSourceItem => Boolean(item),
  );
  const validTemplates = verifiedTemplates.filter(
    (item): item is GrabbedSourceItem => Boolean(item),
  );
  const validArchive = archiveStreams.filter(
    (item): item is GrabbedSourceItem => Boolean(item),
  );
  const validTrailers = verifiedTrailers.filter(
    (item): item is GrabbedSourceItem => Boolean(item),
  );
  const validHindi = verifiedHindi.filter(
    (item): item is GrabbedSourceItem => Boolean(item),
  );
  const validAdultSearch = verifiedAdultSearch.filter(
    (item): item is GrabbedSourceItem => Boolean(item),
  );

  const withDetectedLanguage = (items: GrabbedSourceItem[]) =>
    items.map((item) => ({
      ...item,
      language:
        canonicalLanguage(item.language) ||
        detectLanguageFromText(`${item.label} ${item.url}`) ||
        detectedLanguage ||
        null,
    }));

  const episodeRefs =
    mediaKind === "tv" && tmdbAbs ? await getTmdbEpisodeRefs(tmdbAbs) : [];
  const expandEpisodes = (items: GrabbedSourceItem[]) =>
    episodeRefs.length > 0
      ? items.flatMap((item) => expandTvSourceToEpisodes(item, episodeRefs))
      : items;

  const discoveredItems = [
    ...expandEpisodes(withDetectedLanguage(validHindi)),
    ...expandEpisodes(withDetectedLanguage(validAdultSearch)),
    ...expandEpisodes(withDetectedLanguage(validArchive)),
    ...expandEpisodes(withDetectedLanguage(validPrimary)),
    ...expandEpisodes(withDetectedLanguage(validSecondary)),
    ...expandEpisodes(withDetectedLanguage(validTemplates)),
    ...withDetectedLanguage(validTrailers),
  ];

  const variantLanguages = new Set<string | null>([detectedLanguage]);
  if (wantsHindiVariants) variantLanguages.add("Hindi");

  let discovered = discoveredItems;
  for (const language of variantLanguages) {
    discovered = addLanguageVariants(discovered, language);
  }

  return dedupeSourceItems(discovered);
}

export async function grabAndSaveSourcesFromPage(
  movieId: string,
  pageUrl: string,
  options?: { language?: string | null; labelTag?: string | null },
): Promise<{ count: number; newCount: number; labels: string[] }> {
  const rawInput = pageUrl.trim();
  if (!rawInput) return { count: 0, newCount: 0, labels: [] };

  const forcedLanguage = canonicalLanguage(options?.language) || null;
  const labelTag = options?.labelTag?.trim() || forcedLanguage || null;

  const db = createAdminClient();
  const { data: movieRow } = await db
    .from("movies")
    .select(
      "id, title, original_title, slug, type, tmdb_id, imdb_id, metadata, category_id",
    )
    .eq("id", movieId)
    .maybeSingle();
  const movieTitle = String(movieRow?.title || "");

  const fromInput = await grabSourcesFromInput(rawInput);
  const pageUrlNorm = rawInput.replace(/\/+$/, "").toLowerCase();
  const candidates = fromInput.filter((item) => {
    if (item.type === "youtube" || isTrailerUrl(item.url)) return false;
    const u = item.url.replace(/\/+$/, "").toLowerCase();
    if (u === pageUrlNorm && /\/(?:watch|movie|series|tv|film|show)\b/i.test(u)) {
      return false;
    }
    return true;
  });

  const verified = await Promise.all(
    candidates.map(async (item) =>
      (await verifySourcePlayable(item, movieTitle)) ? item : null,
    ),
  );
  const tagItem = (item: GrabbedSourceItem): GrabbedSourceItem => {
    const escapedTag = labelTag?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") || "";
    const label =
      labelTag && !new RegExp(`\\b${escapedTag}\\b`, "i").test(item.label)
        ? `${item.label} • ${labelTag}`
        : item.label;
    return {
      ...item,
      language: forcedLanguage || item.language || null,
      label,
    };
  };

  let grabbed = dedupeSourceItems(
    verified
      .filter((item): item is GrabbedSourceItem => Boolean(item))
      .map(tagItem),
  );

  if (grabbed.length === 0) {
    const mediaKind = movieMediaKind(movieRow);
    const pageTitle = titleFromPageUrl(rawInput);
    const movieTokens = normalizeTitleTokens(movieTitle).join(" ");
    const pageTokens = normalizeTitleTokens(pageTitle || "").join(" ");
    const fallbackMovie =
      pageTitle && pageTokens && pageTokens !== movieTokens
        ? { ...movieRow, title: pageTitle, tmdb_id: null }
        : movieRow;
    const fallbackTitle = pageTitle && pageTokens && pageTokens !== movieTokens
      ? pageTitle
      : movieTitle;
    const tmdbAbs = await resolveMovieTmdbId(fallbackMovie, mediaKind);
    const fallbackItems = await buildTopGatewaySources(
      tmdbAbs,
      mediaKind,
      fallbackTitle,
    );
    grabbed = dedupeSourceItems(
      addLanguageVariants(fallbackItems, forcedLanguage).map(tagItem),
    );
  }

  if (grabbed.length === 0) {
    return { count: 0, newCount: 0, labels: [] };
  }

  await ensureDefaultProvidersInRegistry();

  const [{ data: registryRows }, { data: existingRows }] = await Promise.all([
    db.from("sources").select("id, slug"),
    db
      .from("movie_sources")
      .select("id, url, label, type, language, source_id")
      .eq("movie_id", movieId),
  ]);

  const existing = existingRows || [];
  const isTaggedRow = (row: {
    label?: string | null;
    language?: string | null;
  }): boolean => {
    if (labelTag && new RegExp(`\\b${labelTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(String(row.label || ""))) {
      return true;
    }
    return Boolean(
      forcedLanguage && canonicalLanguage(row.language) === forcedLanguage,
    );
  };
  const indstreamIds = new Set<string>(
    (registryRows || [])
      .filter((row) => row.slug === "indstream")
      .map((row) => row.id as string),
  );
  const staleIds = existing
    .filter((row) => {
      if (!isTaggedRow(row)) return false;
      const url = String(row.url || "");
      const label = String(row.label || "");
      return (
        row.type === "youtube" ||
        isTrailerUrl(url) ||
        /trailer|teaser|preview|promo/i.test(label) ||
        indstreamIds.has(String(row.source_id || "")) ||
        /quske451vub\.com\/play\//i.test(url)
      );
    })
    .map((row) => row.id as string);

  if (staleIds.length > 0) {
    await db.from("movie_sources").delete().in("id", staleIds);
  }

  const staleIdSet = new Set(staleIds);
  const existingUrls = new Set(
    existing
      .filter((row) => !staleIdSet.has(row.id as string))
      .map((row) => row.url as string),
  );
  const slugToId = new Map<string, string>(
    (registryRows || []).map((row) => [row.slug as string, row.id as string]),
  );

  const rowsToUpsert = grabbed.map((item) => ({
    movie_id: movieId,
    source_id: slugToId.get(item.providerSlug) || null,
    label: item.label,
    url: item.url,
    type: item.type,
    quality: item.quality,
    language: forcedLanguage || canonicalLanguage(item.language) || item.language || null,
    priority: item.priority,
    is_active: true,
  }));

  const newRows = rowsToUpsert.filter((row) => !existingUrls.has(row.url));

  const { error } = await db
    .from("movie_sources")
    .upsert(rowsToUpsert, { onConflict: "movie_id,url" });

  if (error) {
    throw new Error(error.message);
  }

  return {
    count: rowsToUpsert.length,
    newCount: newRows.length,
    labels: (newRows.length > 0 ? newRows : rowsToUpsert).map((r) => r.label),
  };
}

export async function grabAndSaveHindiSourcesFromPage(
  movieId: string,
  pageUrl: string,
): Promise<{ count: number; newCount: number; labels: string[] }> {
  return grabAndSaveSourcesFromPage(movieId, pageUrl, {
    language: "Hindi",
    labelTag: "Hindi",
  });
}

export async function grabAndSaveMovieSources(
  movieId: string,
  rawInput: string,
  options?: { language?: string | null; autoDiscover?: boolean },
): Promise<{ count: number; newCount: number; labels: string[] }> {
  const db = createAdminClient();
  const collected: GrabbedSourceItem[] = [];

  const { data: movieRow } = await db
    .from("movies")
    .select("metadata,title,type,tmdb_id,category_id")
    .eq("id", movieId)
    .maybeSingle();
  const movieTitle = String(movieRow?.title || "");
  const metaLanguage = languageFromMetadata(movieRow?.metadata);
  const effectiveLanguage = canonicalLanguage(options?.language) || metaLanguage;
  const mediaKind = movieMediaKind(movieRow);
  const tmdbId = await resolveMovieTmdbId(movieRow, mediaKind);
  const wantsHindiVariants = await movieWantsHindiVariants(
    db,
    movieRow?.category_id,
  );
  const addMovieLanguageVariants = (items: GrabbedSourceItem[]) => {
    let out = items;
    if (effectiveLanguage) out = addLanguageVariants(out, effectiveLanguage);
    if (wantsHindiVariants) out = addLanguageVariants(out, "Hindi");
    return dedupeSourceItems(out);
  };

  collected.push(
    ...addMovieLanguageVariants(
      await buildTopGatewaySources(tmdbId, mediaKind, movieTitle),
    ),
  );

  if (rawInput.trim()) {
    const fromInput = await grabSourcesFromInput(rawInput);
    const verifiedInput = await Promise.all(
      fromInput.map(async (item) =>
        (await verifySourcePlayable(item, movieTitle)) ? item : null,
      ),
    );
    const inputItems = verifiedInput.filter(
      (item): item is GrabbedSourceItem => Boolean(item),
    );
    collected.push(...addMovieLanguageVariants(inputItems));
  }

  if (collected.length === 0 || !rawInput.trim() || options?.autoDiscover) {
    const discovered = await autoDiscoverSourcesForMovie(
      movieId,
      effectiveLanguage,
      { forceHindiVariants: wantsHindiVariants },
    );
    collected.push(...discovered);
  }

  const byUrl = new Map<string, GrabbedSourceItem>();
  for (const item of collected) {
    if (!byUrl.has(item.url)) {
      byUrl.set(item.url, item);
    }
  }
  const grabbed = Array.from(byUrl.values());

  if (grabbed.length === 0) {
    return { count: 0, newCount: 0, labels: [] };
  }

  await ensureDefaultProvidersInRegistry();

  const [{ data: registryRows }, { data: existingRows }] = await Promise.all([
    db.from("sources").select("id, slug"),
    db.from("movie_sources").select("id, url, type").eq("movie_id", movieId),
  ]);

  // Clean up any legacy offline gateway URLs stored on this movie
  const deadLegacyIds = (existingRows || [])
    .filter((row) =>
      /https?:\/\/(?:player\.autoembed\.cc|vidsrc\.icu|moviesapi\.club)\//i.test(
        String(row.url || ""),
      ),
    )
    .map((row) => row.id as string);

  const remainingExisting = (existingRows || []).filter(
    (row) => !deadLegacyIds.includes(row.id as string),
  );
  const deadChecks = await Promise.all(
    remainingExisting.map(async (row) => ({
      id: row.id as string,
      dead: await probeSourceDead({
        url: String(row.url || ""),
        type: (row.type as SourceType) || "embed",
      }),
    })),
  );
  const deadIds = [
    ...deadLegacyIds,
    ...deadChecks.filter((row) => row.dead).map((row) => row.id),
  ];

  if (deadIds.length > 0) {
    await db.from("movie_sources").delete().in("id", deadIds);
  }

  const existingUrls = new Set(
    (existingRows || [])
      .filter((row) => !deadIds.includes(row.id as string))
      .map((row) => row.url as string),
  );
  const slugToId = new Map<string, string>(
    (registryRows || []).map((row) => [row.slug as string, row.id as string]),
  );

  const rowsToUpsert = grabbed.map((item) => ({
    movie_id: movieId,
    source_id: slugToId.get(item.providerSlug) || null,
    label: item.label,
    url: item.url,
    type: item.type,
    quality: item.quality,
    language:
      canonicalLanguage(options?.language) ||
      canonicalLanguage(item.language) ||
      detectLanguageFromText(`${item.label} ${item.url}`) ||
      effectiveLanguage ||
      null,
    priority: item.priority,
    is_active: true,
  }));

  const newRows = rowsToUpsert.filter((row) => !existingUrls.has(row.url));

  const { error } = await db
    .from("movie_sources")
    .upsert(rowsToUpsert, { onConflict: "movie_id,url" });

  if (error) {
    throw new Error(error.message);
  }

  return {
    count: rowsToUpsert.length,
    newCount: newRows.length,
    labels: (newRows.length > 0 ? newRows : rowsToUpsert).map((r) => r.label),
  };
}
