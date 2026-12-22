import type { Metadata } from "next";
import { SeoLink as Link } from "@/components/seo-link";
import { preload } from "react-dom";
import {
  ArrowRight,
  CalendarDays,
  Clapperboard,
  Film,
  Layers3,
  Star,
  TrendingUp,
  Tv,
} from "lucide-react";
import {
  ContinueWatchingRow,
  WatchlistRow,
} from "@/components/site/local-library";
import { LatestCarousel } from "@/components/site/latest-carousel";
import { MovieRow } from "@/components/site/movie-row";
import {
  getCarousel,
  getCategoriesWithMovies,
  getFeatured,
  getLatest,
  getPopularByType,
  getTopRated,
  getTrending,
  getUpcoming,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    absolute: "Cinewood — Watch Movies & TV Series Online in HD",
  },
  description:
    "Watch movies and TV series online on Cinewood. Discover trending titles, browse curated collections and genres, and stream in HD.",
  alternates: { canonical: "/" },
};

export default async function HomePage() {
  const [
    carousel,
    featured,
    trending,
    upcoming,
    latest,
    topRated,
    categoryRows,
    popularMovies,
    popularSeries,
  ] = await Promise.all([
    getCarousel(20),
    getFeatured(6),
    getTrending(15),
    getUpcoming(12),
    getLatest(16),
    getTopRated(12),
    getCategoriesWithMovies(12),
    getPopularByType("movie", 12),
    getPopularByType("series", 12),
  ]);

  const heroMovies =
    carousel.length > 0
      ? carousel
      : trending.length > 0
        ? trending
        : featured.length > 0
          ? featured
          : latest;
  const fallback = latest.length > 0 ? latest : featured;

  const heroImage = heroMovies[0]?.backdrop_url || heroMovies[0]?.poster_url;
  if (heroImage) {
    preload(heroImage, { as: "image", fetchPriority: "high" });
  }

  if (featured.length === 0 && latest.length === 0) {
    return (
      <div className="container-page flex min-h-screen flex-col items-center justify-center pt-20 text-center sm:pt-24">
        <span className="flix-icon-box h-16 w-16 text-brand sm:h-20 sm:w-20">
          <Clapperboard size={32} />
        </span>
        <h1 className="mt-6 text-4xl font-bold text-white sm:text-6xl">
          Your cinema is empty
        </h1>
        <p className="mt-3 max-w-md text-sm text-site-muted sm:text-base">
          Sign in to the admin panel and import a title from TMDB to get started.
        </p>
        <Link href="/admin" className="flix-btn mt-7">
          Open admin panel <ArrowRight size={16} />
        </Link>
      </div>
    );
  }

  return (
    <>
      <LatestCarousel movies={heroMovies} />

      <div className="container-page pb-10">
        <ContinueWatchingRow />

        <MovieRow
          title="Trending This Week"
          eyebrow="What everyone is watching"
          movies={trending.length > 0 ? trending : fallback}
          href="/trending"
          icon={TrendingUp}
          accent="violet"
        />

        <MovieRow
          title="Coming Soon"
          eyebrow="Coming to Cinewood"
          movies={upcoming}
          href="/upcoming"
          icon={CalendarDays}
          accent="orange"
        />

        <WatchlistRow />

        <MovieRow
          title="Popular Movies"
          eyebrow="Most watched films"
          movies={popularMovies.length > 0 ? popularMovies : fallback}
          href="/movies"
          icon={Film}
          accent="blue"
        />

        <MovieRow
          title="Popular TV Series"
          eyebrow="Binge-worthy series"
          movies={popularSeries.length > 0 ? popularSeries : fallback}
          href="/series"
          icon={Tv}
          accent="violet"
        />

        <MovieRow
          title="Top Rated"
          eyebrow="Critically loved"
          movies={topRated}
          href="/top-rated"
          icon={Star}
          accent="violet"
          ranked
        />

        {categoryRows.map(({ category, movies }) => (
          <MovieRow
            key={category.id}
            title={category.name}
            eyebrow="Collection"
            movies={movies}
            href={`/movies?category=${category.slug}`}
            icon={Layers3}
            accent="violet"
          />
        ))}
      </div>
    </>
  );
}
