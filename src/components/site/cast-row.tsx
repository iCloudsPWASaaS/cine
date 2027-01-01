"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef } from "react";
import { SeoLink as Link } from "@/components/seo-link";
import { MediaImage } from "@/components/site/media-image";

type CastPerson = {
  id: number;
  name: string;
  profile_path?: string | null;
  character?: string | null;
};

export function CastRow({ cast }: { cast: CastPerson[] }) {
  const ref = useRef<HTMLDivElement>(null);

  const scroll = (dir: number) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.8), behavior: "smooth" });
  };

  return (
    <section className="mt-8">
      <div className="flex items-center justify-between gap-3">
        <h2 className="display text-3xl tracking-[0.04em]">Cast</h2>
        <div className="flex gap-2">
          <button
            type="button"
            aria-label="Previous cast"
            onClick={() => scroll(-1)}
            className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-white/70 transition hover:border-brand/50 hover:bg-brand/10 hover:text-white"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            aria-label="Next cast"
            onClick={() => scroll(1)}
            className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-white/70 transition hover:border-brand/50 hover:bg-brand/10 hover:text-white"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div
        ref={ref}
        className="mt-4 flex gap-3 overflow-x-auto scroll-smooth pb-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
      >
        {cast.map((person) => (
          <Link
            key={person.id}
            href={`/actor/${person.id}`}
            title={`Movies with ${person.name}`}
            className="w-[105px] shrink-0 rounded-2xl border border-white/10 bg-white/[0.03] p-2 transition hover:border-brand/50 hover:bg-brand/10"
          >
            <MediaImage
              src={
                person.profile_path
                  ? `https://image.tmdb.org/t/p/w185${person.profile_path}`
                  : null
              }
              alt={person.name}
              title={person.name}
              width={185}
              height={278}
              sizes="105px"
              className="aspect-[2/3] w-full rounded-xl object-cover"
            />
            <p className="mt-2 truncate text-xs font-bold text-white/80">
              {person.name}
            </p>
            {person.character ? (
              <p className="mt-0.5 truncate text-[10px] text-white/35">
                {person.character}
              </p>
            ) : null}
          </Link>
        ))}
      </div>
    </section>
  );
}
