create or replace function cinewood.movie_card_json(movie cinewood.movies)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'id', movie.id,
    'slug', movie.slug,
    'title', movie.title,
    'original_title', movie.original_title,
    'type', movie.type,
    'poster_url', movie.poster_url,
    'backdrop_url', movie.backdrop_url,
    'release_date', movie.release_date,
    'runtime', movie.runtime,
    'vote_average', movie.vote_average,
    'view_count', movie.view_count,
    'featured', movie.featured,
    'trending', movie.trending,
    'published', movie.published,
    'overview', movie.overview,
    'category_id', movie.category_id,
    'created_at', movie.created_at
  );
$$;

create or replace function cinewood.layout_payload(catalog_limit integer default 120)
returns jsonb
language sql
stable
as $$
  with years as (
    select distinct extract(year from release_date)::integer as year
    from cinewood.movies
    where published and release_date is not null
    order by year desc
    limit 40
  ),
  countries as (
    select distinct btrim(country) as country
    from (
      select metadata->>'country' as country
      from cinewood.movies
      where published
      union all
      select value as country
      from cinewood.movies
      cross join lateral jsonb_array_elements_text(coalesce(metadata->'countries', '[]'::jsonb)) as t(value)
      where published
    ) c
    where country is not null and btrim(country) <> ''
    order by country
    limit 40
  )
  select jsonb_build_object(
    'settings', coalesce((
      select jsonb_object_agg(key, value)
      from cinewood.site_settings
    ), '{}'::jsonb),
    'genres', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'tmdb_id', tmdb_id,
        'name', name,
        'slug', slug
      ) order by name)
      from cinewood.genres
    ), '[]'::jsonb),
    'years', coalesce((select jsonb_agg(year order by year desc) from years), '[]'::jsonb),
    'countries', coalesce((select jsonb_agg(country order by country) from countries), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.sort_order, c.name)
      from cinewood.categories c
      where c.is_active
    ), '[]'::jsonb),
    'catalog', coalesce((
      select jsonb_agg(cinewood.movie_card_json(m) order by m.created_at desc)
      from (
        select *
        from cinewood.movies
        where published
        order by created_at desc
        limit catalog_limit
      ) m
    ), '[]'::jsonb)
  );
$$;

create or replace function cinewood.homepage_payload(
  featured_limit integer default 6,
  trending_limit integer default 15,
  upcoming_limit integer default 12,
  latest_limit integer default 16,
  top_rated_limit integer default 12,
  category_limit integer default 12,
  popular_limit integer default 12,
  now_playing_limit integer default 12,
  category_rows_limit integer default 6
)
returns jsonb
language sql
stable
as $$
  with base as (
    select *
    from cinewood.movies
    where published
  ),
  featured_rows as (
    select *
    from base
    where featured or trending
    order by featured desc, popularity desc nulls last
    limit featured_limit
  ),
  trending_rows as (
    select *
    from base
    where trending
    order by popularity desc nulls last
    limit trending_limit
  ),
  upcoming_rows as (
    select *
    from base
    where upcoming
    order by release_date asc nulls last, created_at desc
    limit upcoming_limit
  ),
  latest_rows as (
    select *
    from base
    order by created_at desc
    limit latest_limit
  ),
  top_rated_rows as (
    select *
    from base
    order by vote_average desc nulls last
    limit top_rated_limit
  ),
  popular_movie_rows as (
    select *
    from base
    where type = 'movie'
    order by popularity desc nulls last, view_count desc
    limit popular_limit
  ),
  popular_series_rows as (
    select *
    from base
    where type = 'series'
    order by popularity desc nulls last, view_count desc
    limit popular_limit
  ),
  now_playing_rows as (
    select *
    from base
    where type = 'movie'
    order by created_at desc
    limit now_playing_limit
  ),
  category_list as (
    select *
    from cinewood.categories
    where is_active
    order by sort_order, name
  ),
  category_rows as (
    select
      to_jsonb(c) as category,
      c.sort_order,
      c.name,
      (
        select coalesce(jsonb_agg(cinewood.movie_card_json(m) order by m.created_at desc), '[]'::jsonb)
        from (
          select *
          from base
          where category_id = c.id
          order by created_at desc
          limit category_limit
        ) m
      ) as movies
    from category_list c
    limit category_rows_limit
  ),
  non_empty_category_rows as (
    select *
    from category_rows
    where jsonb_array_length(movies) > 0
  )
  select jsonb_build_object(
    'featured', coalesce((select jsonb_agg(cinewood.movie_card_json(m)) from featured_rows m), '[]'::jsonb),
    'trending', coalesce((select jsonb_agg(cinewood.movie_card_json(m)) from trending_rows m), '[]'::jsonb),
    'upcoming', coalesce((select jsonb_agg(cinewood.movie_card_json(m)) from upcoming_rows m), '[]'::jsonb),
    'latest', coalesce((select jsonb_agg(cinewood.movie_card_json(m)) from latest_rows m), '[]'::jsonb),
    'topRated', coalesce((select jsonb_agg(cinewood.movie_card_json(m)) from top_rated_rows m), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) order by c.sort_order, c.name) from category_list c), '[]'::jsonb),
    'categoryRows', coalesce((
      select jsonb_agg(jsonb_build_object('category', r.category, 'movies', r.movies) order by r.sort_order, r.name)
      from non_empty_category_rows r
    ), '[]'::jsonb),
    'popularMovies', coalesce((select jsonb_agg(cinewood.movie_card_json(m)) from popular_movie_rows m), '[]'::jsonb),
    'popularSeries', coalesce((select jsonb_agg(cinewood.movie_card_json(m)) from popular_series_rows m), '[]'::jsonb),
    'nowPlaying', coalesce((select jsonb_agg(cinewood.movie_card_json(m)) from now_playing_rows m), '[]'::jsonb)
  );
$$;

insert into cinewood.categories (id, name, slug, description, image_url, sort_order, is_active)
values
  (gen_random_uuid(), 'Indonesian Movies', 'indonesian-movies', 'Indonesian cinema — chilling horror, action and heartfelt drama.', '/categories/indonesian.svg', 90, true),
  (gen_random_uuid(), 'Chinese Movies', 'chinese-movies', 'Mainland, Hong Kong and Taiwanese favourites in one place.', '/categories/chinese.svg', 100, true),
  (gen_random_uuid(), 'Bangla Movies', 'bangla-movies', 'Bengali stories from Dhaka to Kolkata, films and web series.', '/categories/bangla.svg', 110, true),
  (gen_random_uuid(), 'Bollywood Movies', 'bollywood-movies', 'Hindi cinema’s biggest stars, songs and spectacles.', '/categories/bollywood.svg', 120, true),
  (gen_random_uuid(), 'South Indian Movies', 'south-indian-movies', 'Telugu, Tamil, Malayalam and Kannada blockbusters.', '/categories/south-indian.svg', 130, true)
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  image_url = excluded.image_url,
  sort_order = excluded.sort_order,
  is_active = true;

create index if not exists movies_published_popularity_idx
  on cinewood.movies (popularity desc nulls last, view_count desc)
  where published;

create index if not exists movies_published_vote_idx
  on cinewood.movies (vote_average desc nulls last)
  where published;

create index if not exists movies_published_created_idx
  on cinewood.movies (created_at desc)
  where published;

create index if not exists movies_published_category_created_idx
  on cinewood.movies (category_id, created_at desc)
  where published;

create index if not exists movies_published_upcoming_idx
  on cinewood.movies (release_date asc nulls last, created_at desc)
  where published and upcoming;

create index if not exists movies_published_type_created_idx
  on cinewood.movies (type, created_at desc)
  where published;
