import pg from 'pg';
const raw = process.env.DATABASE_URL;
const url = new URL(raw);
const sslMode = (url.searchParams.get('sslmode') || '').toLowerCase();
url.searchParams.delete('sslmode');
url.searchParams.delete('ssl');
const pool = new pg.Pool({
  connectionString: url.toString(),
  ssl: sslMode && sslMode !== 'disable' ? { rejectUnauthorized: false } : undefined,
});
await pool.query("alter table cinewood.movies add column if not exists carousel boolean not null default false");
await pool.query("create index if not exists movies_carousel_idx on cinewood.movies (carousel) where carousel = true");
const r = await pool.query("select column_name from information_schema.columns where table_schema='cinewood' and table_name='movies' and column_name='carousel'");
console.log(r.rows.map((x) => x.column_name).join(',') || 'missing');
await pool.end();
