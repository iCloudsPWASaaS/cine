import { SeoLink as Link } from "@/components/seo-link";
import { Play } from "lucide-react";
import { MediaImage } from "@/components/site/media-image";
import { WatchlistButton } from "@/components/site/watchlist-button";
import type { Movie } from "@/lib/types";
import { cn, formatRating, yearOf } from "@/lib/utils";

interface MovieCardProps {
  movie: Movie;
  rank?: number;
  className?: string;
  showWatchlist?: boolean;
}

export function MovieCard({
  movie,
  rank,
  className,
  showWatchlist = true,
}: MovieCardProps) {
  return (
    <div className={cn("group relative", className)}>
      <Link href={`/watch/${movie.slug}`} className="block">
        <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-site-card shadow-[0_10px_30px_-20px_rgba(0,0,0,0.9)] transition duration-300 group-hover:-translate-y-1 group-hover:shadow-[0_16px_36px_-22px_rgba(108,92,231,0.9)]">
          <MediaImage
            src={movie.poster_url || movie.backdrop_url}
            alt={movie.title}
            title={movie.title}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
          />
          <span className="absolute right-2 top-2 z-10 rounded bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
            HD
          </span>

          <div className="absolute inset-0 grid place-items-center bg-black/45 opacity-0 transition group-hover:opacity-100">
            <span className="grid h-12 w-12 place-items-center rounded-full border-2 border-white/30 bg-brand/90 text-white backdrop-blur transition group-hover:scale-110">
              <Play size={20} fill="currentColor" className="ml-0.5" />
            </span>
          </div>

          {rank ? (
            <span
              className="pointer-events-none absolute bottom-12 left-1.5 z-10 select-none font-sans text-[32px] font-black leading-[0.75] text-transparent"
              style={{ WebkitTextStroke: "2px rgba(108,92,231,0.7)" }}
            >
              {rank}
            </span>
          ) : null}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/95 via-black/60 to-transparent px-2 pb-1.5 pt-10">
            <h3 className="truncate text-[11px] font-semibold text-white sm:text-xs">
              {movie.title}
            </h3>
            <div className="mt-0.5 flex items-center justify-between gap-2">
              <span className="shrink-0 text-[10px] font-semibold text-white/70">
                {yearOf(movie.release_date) || "—"}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-amber-300">
                <span className="rounded-[3px] bg-amber-400 px-1 py-px text-[8px] font-black uppercase leading-none text-black">
                  IMDb
                </span>
                {formatRating(movie.vote_average) || "—"}
              </span>
            </div>
          </div>
        </div>
      </Link>

      {showWatchlist ? (
        <WatchlistButton
          item={{
            id: movie.id,
            slug: movie.slug,
            title: movie.title,
            poster_url: movie.poster_url,
            backdrop_url: movie.backdrop_url,
            type: movie.type,
            release_date: movie.release_date,
            vote_average: movie.vote_average,
          }}
          className="left-2 top-2"
        />
      ) : null}
    </div>
  );
}
