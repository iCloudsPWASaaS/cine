-- Homepage carousel selection
-- Run with: npm run setup:db

alter table cinewood.movies
  add column if not exists carousel boolean not null default false;

create index if not exists movies_carousel_idx
  on cinewood.movies (carousel) where carousel = true;

notify pgrst, 'reload schema';
