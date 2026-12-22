"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { Swiper as SwiperInstance } from "swiper";
import {
  Autoplay,
  EffectCoverflow,
  FreeMode,
  Keyboard,
  Pagination,
} from "swiper/modules";
import { Swiper, SwiperSlide } from "swiper/react";
import "swiper/css";
import "swiper/css/effect-coverflow";
import "swiper/css/effect-fade";
import "swiper/css/pagination";
import { MediaImage } from "@/components/site/media-image";
import type { Movie } from "@/lib/types";

export function LatestCarousel({ movies }: { movies: Movie[] }) {
  const router = useRouter();
  const swiperRef = useRef<SwiperInstance | null>(null);
  const slides = movies.slice(0, 20);
  const [activeIndex, setActiveIndex] = useState(0);

  if (slides.length === 0) return null;

  const activeMovie = slides[activeIndex] ?? slides[0];
  const activeBg = activeMovie?.backdrop_url || activeMovie?.poster_url || "";

  const loop = slides.length > 4;
  const goTo = (index: number) => {
    const swiper = swiperRef.current;
    if (!swiper) return;
    const next = (index + slides.length) % slides.length;
    if (loop) swiper.slideToLoop(next);
    else swiper.slideTo(next);
  };

  return (
    <section className="relative overflow-hidden pb-2 pt-16 sm:pb-4 sm:pt-24">
      <div className="absolute inset-x-0 top-[60px] z-10 px-4 text-center sm:top-[72px]">
        <h1 className="display text-lg font-bold uppercase tracking-[0.08em] text-white/95 drop-shadow sm:text-2xl">
          Watch Movies &amp; TV Series on Cinewood
        </h1>
      </div>
      <div className="pointer-events-none absolute inset-0">
        {activeBg ? (
          <Image
            key={activeBg}
            src={activeBg}
            alt={activeMovie ? `${activeMovie.title} backdrop` : "Cinewood featured backdrop"}
            title={activeMovie ? `${activeMovie.title} backdrop` : "Cinewood featured backdrop"}
            fill
            sizes="100vw"
            priority
            fetchPriority="high"
            decoding="async"
            className="object-cover object-center saturate-100 animate-[heroBgFade_1.2s_ease-out_forwards] will-change-[transform,opacity]"
          />
        ) : null}
        <div className="absolute inset-0 bg-background/35" />
        <div className="absolute inset-0 bg-gradient-to-b from-background/75 via-background/20 to-background" />
        <div className="absolute inset-0 bg-gradient-to-r from-background/55 via-transparent to-background/55" />
      </div>
      <div className="relative mx-auto w-full max-w-[1180px] px-4 sm:px-6">
        <Swiper
          className="hero-coverflow-swiper"
          modules={[Autoplay, EffectCoverflow, FreeMode, Keyboard, Pagination]}
          effect="coverflow"
          grabCursor
          centeredSlides
          loop={loop}
          freeMode
          slidesPerView={2}
          spaceBetween={10}
          speed={400}
          autoplay={{
            delay: 3000,
            disableOnInteraction: false,
          }}
          coverflowEffect={{
            rotate: 0,
            stretch: 0,
            depth: 100,
            modifier: 5,
            slideShadows: false,
          }}
          pagination={{ clickable: true }}
          keyboard={{ enabled: true }}
          breakpoints={{
            821: { slidesPerView: 3, spaceBetween: 65 },
          }}
          onSwiper={(swiper) => {
            swiperRef.current = swiper;
            setActiveIndex(swiper.realIndex);
          }}
          onSlideChange={(swiper) => setActiveIndex(swiper.realIndex)}
        >
          {slides.map((movie, index) => {
            const isActive = index === activeIndex;
            return (
              <SwiperSlide key={movie.id}>
                <button
                  type="button"
                  onClick={() => {
                    if (isActive) router.push(`/watch/${movie.slug}`);
                    else goTo(index);
                  }}
                  aria-label={`Open ${movie.title}`}
                  aria-current={isActive}
                  className="block w-full cursor-pointer text-left"
                >
                  <div className="aspect-[2/3] w-full overflow-hidden">
                    <MediaImage
                      src={movie.poster_url || movie.backdrop_url}
                      alt={movie.title}
                      title={movie.title}
                      priority={index === 0}
                      loading={index < 3 ? "eager" : "lazy"}
                      width={500}
                      height={750}
                      sizes="(max-width: 821px) 50vw, 320px"
                      className="h-full w-full object-cover"
                    />
                  </div>
                </button>
              </SwiperSlide>
            );
          })}
        </Swiper>
      </div>
    </section>
  );
}
