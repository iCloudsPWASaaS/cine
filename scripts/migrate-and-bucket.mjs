import { readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import {
  S3Client,
  CreateBucketCommand,
  HeadBucketCommand,
} from "@aws-sdk/client-s3";

function requireEnv(name) {
  const v = process.env[name];
  if (!v || !String(v).trim()) {
    throw new Error(`Missing required env: ${name}`);
  }
  return String(v).trim();
}

async function ensurePostgresCompatibility(client) {
  await client.query(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticator') then
        create role authenticator nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role service_role nologin bypassrls;
      else
        begin
          alter role service_role with bypassrls;
        exception when others then
          null;
        end;
      end if;
    end
    $$;

    create schema if not exists auth;

    grant usage on schema auth to anon, authenticated, service_role;

    do $$
    begin
      if to_regclass('auth.users') is null then
        create table auth.users (
          id uuid primary key,
          email text,
          raw_user_meta_data jsonb not null default '{}'::jsonb
        );
      end if;
    end
    $$;

    do $$
    begin
      if to_regprocedure('auth.uid()') is null then
        create function auth.uid()
        returns uuid
        language sql
        stable
        as $fn$ select null::uuid $fn$;
      end if;
    end
    $$;
  `);
}

async function runMigrations(client) {
  const dir = path.join(process.cwd(), "supabase", "migrations");
  const files = [
    "0001_init.sql",
    "0002_seed.sql",
    "0003_upcoming_reporting.sql",
    "0004_adult_genre.sql",
    "0005_performance_rpc.sql",
  ];
  for (const file of files) {
    const full = path.join(dir, file);
    const sql = await readFile(full, "utf8");
    process.stdout.write(`Applying ${file} ... `);
    await client.query(sql);
    console.log("ok");
  }
}

async function ensureBucket() {
  const endpoint = requireEnv("S3_ENDPOINT");
  const region = process.env.S3_REGION || "us-east-1";
  const bucket = requireEnv("S3_BUCKET");
  const accessKeyId = requireEnv("S3_ACCESS_KEY_ID");
  const secretAccessKey = requireEnv("S3_SECRET_ACCESS_KEY");

  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });

  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    console.log(`S3 bucket "${bucket}" already exists.`);
    return;
  } catch (e) {
    // Not found -> try create
    const code = e?.name || e?.Code || "";
    if (code !== "NotFound" && code !== "NoSuchBucket" && e?.$metadata?.httpStatusCode !== 404) {
      // Some providers throw differently; attempt create anyway if unclear, but log
    }
  }

  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket, CreateBucketConfiguration: { LocationConstraint: undefined } }));
    console.log(`S3 bucket "${bucket}" created.`);
  } catch (e) {
    const msg = e?.message || String(e);
    if (/BucketAlreadyOwnedByYou|BucketAlreadyExists|already exists/i.test(msg)) {
      console.log(`S3 bucket "${bucket}" already exists.`);
      return;
    }
    throw e;
  }
}

async function main() {
  const raw = requireEnv("DATABASE_URL");
  const u = new URL(raw);
  const dbName = u.pathname.replace(/^\//, "") || "postgres";
  const sslMode = (u.searchParams.get("sslmode") || "").toLowerCase();
  u.searchParams.delete("sslmode");
  u.searchParams.delete("ssl");
  const useSsl = sslMode && sslMode !== "disable";
  const ssl = useSsl ? { rejectUnauthorized: false } : undefined;

  if (dbName !== "postgres") {
    const adminUrl = new URL(u.toString());
    adminUrl.pathname = "/postgres";
    const adminPool = new pg.Pool({ connectionString: adminUrl.toString(), ssl, max: 1 });
    try {
      const ac = await adminPool.connect();
      try {
        const exists = await ac.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
        if (exists.rowCount === 0) {
          process.stdout.write(`Creating database "${dbName}" ... `);
          await ac.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
          console.log("ok");
        } else {
          console.log(`Database "${dbName}" already exists.`);
        }
      } finally {
        ac.release();
      }
    } finally {
      await adminPool.end();
    }
  }

  const pool = new pg.Pool({ connectionString: u.toString(), ssl, max: 1 });
  try {
    const client = await pool.connect();
    try {
      await ensurePostgresCompatibility(client);
      await runMigrations(client);
      console.log("Migrations done (schema/tables in DB from DATABASE_URL).");
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }

  await ensureBucket();
  console.log("Done.");
}

main().catch((err) => {
  console.error("Failed:", err?.message || err);
  process.exit(1);
});
