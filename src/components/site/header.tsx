"use client";

import { SeoLink as Link } from "@/components/seo-link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  Clock3,
  Film,
  Globe2,
  Heart,
  Menu,
  Play,
  Search,
  Shield,
  Shuffle,
  Sparkles,
  Star,
  TrendingUp,
  Tv,
  X,
  type LucideIcon,
} from "lucide-react";
import { BrandLogo } from "@/components/site/brand-logo";
import { SearchModal } from "@/components/site/search-modal";
import {
  readWatchlist,
  WATCHLIST_EVENT,
  type CatalogItem,
} from "@/lib/local-library";
import { ADULT_GENRE } from "@/lib/genres";
import { isSpecialCategory } from "@/lib/special-categories";
import type { Category } from "@/lib/types";
import { cn } from "@/lib/utils";

interface HeaderProps {
  siteName: string;
  logoText: string;
  genres: { name: string; slug: string }[];
  years: number[];
  countries: string[];
  categories: Category[];
  catalog: CatalogItem[];
}

interface DropdownItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

const links = [
  { href: "/", label: "Home" },
  { href: "/movies", label: "Movies" },
  { href: "/series", label: "TV Series" },
  { href: "/genres", label: "Genres" },
];

const browseItems: DropdownItem[] = [
  { label: "Trending", href: "/trending", icon: TrendingUp },
  { label: "New", href: "/new-releases", icon: Sparkles },
  { label: "Years", href: "/years", icon: CalendarDays },
  { label: "Top Rated", href: "/top-rated", icon: Star },
  { label: "Collections", href: "/collections", icon: Film },
  { label: "Countries", href: "/countries", icon: Globe2 },
  { label: "Networks", href: "/networks", icon: Tv },
  { label: "Now Playing", href: "/now-playing", icon: Play },
  { label: "Upcoming", href: "/upcoming", icon: CalendarDays },
  { label: "Airing Today", href: "/airing-today", icon: Clock3 },
];

const fallbackCategories = [
  "Bengali Movies",
  "Bollywood Movies",
  "South Indian Movies",
  "Hollywood Movies",
  "Japanese Movies",
  "Korean Movies",
  "Dual Audio Movies",
  "Indonesia Movie",
  "Chinese Movies",
  "Bangla Web Series",
];

function CategoriesDropdown({
  pathname,
  categories,
}: {
  pathname: string;
  categories: Category[];
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const items = categories.length
    ? categories.map((item) => ({ name: item.name, slug: item.slug }))
    : fallbackCategories.map((name) => ({
        name,
        slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      }));
  const specialLinks = items.filter((item) => isSpecialCategory(item.slug));

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex items-center gap-1 px-3 py-2 text-xs font-semibold uppercase tracking-[0.03em] text-site-muted transition hover:text-white",
          pathname === "/movies" && "text-white",
        )}
        aria-expanded={open}
      >
        Categories
        <ChevronDown
          size={12}
          className={cn("transition", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div className="absolute left-1/2 top-full z-50 w-[560px] -translate-x-1/2 rounded-xl border border-white/10 bg-site-panel/98 p-5 shadow-2xl backdrop-blur-xl">
          <div className="grid grid-cols-2 gap-2">
            {specialLinks.map((item) => (
              <Link
                key={item.slug}
                href={`/movies?category=${item.slug}`}
                onClick={() => setOpen(false)}
                className="rounded-md border border-gold/25 bg-gold/[0.07] px-2 py-2 text-xs font-semibold text-gold transition hover:border-gold/60 hover:bg-gold/15"
              >
                {item.name}
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function BrowseDropdown({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = browseItems.some((item) => pathname === item.href);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex items-center gap-1 px-3 py-2 text-xs font-semibold uppercase tracking-[0.03em] text-site-muted transition hover:text-white",
          active && "text-white",
        )}
        aria-expanded={open}
      >
        Browse
        <ChevronDown
          size={12}
          className={cn("transition", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div className="absolute left-1/2 top-full z-50 w-[420px] -translate-x-1/2 rounded-xl border border-white/10 bg-site-panel/98 p-3 shadow-2xl backdrop-blur-xl">
          <div className="grid grid-cols-2 gap-1">
            {browseItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-site-muted transition hover:bg-white/10 hover:text-white"
              >
                <item.icon size={16} className="opacity-70" />
                {item.label}
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function Header({
  siteName,
  logoText,
  genres,
  years,
  countries,
  categories,
  catalog,
}: HeaderProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const routeKey = `${pathname}?${searchParams.toString()}`;
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [savedCount, setSavedCount] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setMobileOpen(false), 0);
    return () => window.clearTimeout(timer);
  }, [routeKey]);

  useEffect(() => {
    const sync = () => setSavedCount(readWatchlist().length);
    sync();
    window.addEventListener(WATCHLIST_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(WATCHLIST_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const pickRandom = () => {
    if (catalog.length === 0) return;
    const movie = catalog[Math.floor(Math.random() * catalog.length)];
    router.push(`/watch/${movie.slug}`);
  };

  const categoryLinks = categories.length
    ? categories.map((item) => ({ name: item.name, slug: item.slug }))
    : fallbackCategories.map((name) => ({
        name,
        slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      }));
  const specialLinks = categoryLinks.filter((item) =>
    isSpecialCategory(item.slug),
  );
  const menuGenres = genres.some((genre) => genre.slug === ADULT_GENRE.slug)
    ? genres
    : [{ name: ADULT_GENRE.name, slug: ADULT_GENRE.slug }, ...genres];

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.06] bg-transparent">
        <div className="mx-auto flex h-14 w-full max-w-[1320px] items-center justify-between gap-4 px-4">
          <Link
            href="/"
            className="flex shrink-0 items-center"
            aria-label={siteName}
          >
            <BrandLogo
              label={logoText || siteName}
              className="h-8 w-auto sm:h-9"
              priority
            />
          </Link>

          <nav className="hidden items-center md:flex">
            {links.map((link) => {
              const active =
                link.href === "/"
                  ? pathname === "/"
                  : link.href === "/genres"
                    ? pathname === "/genres" || pathname.startsWith("/genre/")
                    : pathname.startsWith(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    "relative px-3 py-2 text-xs font-semibold uppercase tracking-[0.03em] text-site-muted transition hover:text-white",
                    active && "text-white",
                  )}
                >
                  {link.label}
                  {active ? (
                    <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-brand" />
                  ) : null}
                </Link>
              );
            })}
            <CategoriesDropdown pathname={pathname} categories={categories} />
            <BrowseDropdown pathname={pathname} />
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.08] px-3 text-site-muted transition hover:border-white/20 hover:bg-white/[0.14] hover:text-white"
              aria-label="Search movies and TV shows"
            >
              <Search size={16} />
              <span className="hidden text-xs opacity-70 lg:inline">
                Enter keywords...
              </span>
            </button>
            <button
              type="button"
              onClick={pickRandom}
              className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 bg-white/[0.08] text-site-muted transition hover:border-white/20 hover:bg-white/[0.14] hover:text-white"
              aria-label="Random pick"
              title="Random Pick"
            >
              <Shuffle size={15} />
            </button>
            <Link
              href="/watchlist"
              className="relative grid h-9 w-9 place-items-center rounded-lg border border-white/10 bg-white/[0.08] text-site-muted transition hover:border-white/20 hover:bg-white/[0.14] hover:text-white"
              aria-label="My List"
              title="My List"
            >
              <Heart size={15} />
              {savedCount > 0 ? (
                <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[9px] font-bold text-white">
                  {savedCount}
                </span>
              ) : null}
            </Link>
            <Link
              href="/admin"
              className="hidden h-9 w-9 place-items-center rounded-lg border border-white/10 bg-white/[0.08] text-site-muted transition hover:border-white/20 hover:bg-white/[0.14] hover:text-white sm:grid"
              aria-label="Admin panel"
              title="Admin panel"
            >
              <Shield size={15} />
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen((value) => !value)}
              className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 bg-white/[0.08] text-white md:hidden"
              aria-label="Toggle navigation"
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {mobileOpen ? (
          <div className="max-h-[calc(100vh-3.5rem)] overflow-y-auto border-t border-white/[0.06] bg-transparent px-4 py-3 backdrop-blur-xl md:hidden">
            <nav className="grid grid-cols-2 gap-1">
              {links.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold uppercase tracking-[0.03em] text-site-muted transition hover:bg-white/10 hover:text-white"
                >
                  {link.label}
                </Link>
              ))}
            </nav>
            <p className="px-3 pb-1 pt-4 text-[10px] font-bold uppercase tracking-[0.1em] text-gold">
              Categories
            </p>
            <div className="flex flex-wrap gap-2 px-3 pb-3">
              {specialLinks.map((item) => (
                <Link
                  key={item.slug}
                  href={`/movies?category=${item.slug}`}
                  onClick={() => setMobileOpen(false)}
                  className="rounded-md border border-gold/25 bg-gold/10 px-2.5 py-1 text-xs text-gold"
                >
                  {item.name}
                </Link>
              ))}
            </div>
            <p className="px-3 pb-1 pt-4 text-[10px] font-bold uppercase tracking-[0.1em] text-site-dim">
              Browse
            </p>
            <div className="grid grid-cols-2 gap-1">
              {browseItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium text-site-muted transition hover:bg-white/10 hover:text-white"
                >
                  <item.icon size={14} className="opacity-70" />
                  {item.label}
                </Link>
              ))}
            </div>
            <p className="px-3 pb-1 pt-4 text-[10px] font-bold uppercase tracking-[0.1em] text-site-dim">
              Genres
            </p>
            <div className="flex flex-wrap gap-2 px-3 pb-3">
              {menuGenres.slice(0, 14).map((genre) => (
                <Link
                  key={genre.slug}
                  href={`/genre/${genre.slug}`}
                  className="rounded-md border border-white/10 bg-white/[0.05] px-2.5 py-1 text-xs text-site-muted"
                >
                  {genre.name}
                </Link>
              ))}
            </div>
            <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.1em] text-site-dim">
              Years
            </p>
            <div className="flex flex-wrap gap-2 px-3 pb-3">
              {years.slice(0, 10).map((year) => (
                <Link
                  key={year}
                  href={`/year/${year}`}
                  className="rounded-md border border-white/10 bg-white/[0.05] px-2.5 py-1 text-xs text-site-muted"
                >
                  {year}
                </Link>
              ))}
            </div>
            <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.1em] text-site-dim">
              Countries
            </p>
            <div className="flex flex-wrap gap-2 px-3 pb-4">
              {countries.slice(0, 10).map((country) => (
                <Link
                  key={country}
                  href={`/country/${encodeURIComponent(country)}`}
                  className="rounded-md border border-white/10 bg-white/[0.05] px-2.5 py-1 text-xs text-site-muted"
                >
                  {country}
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </header>

      <SearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        catalog={catalog}
      />
    </>
  );
}
