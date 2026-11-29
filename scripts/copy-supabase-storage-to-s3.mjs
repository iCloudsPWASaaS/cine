import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

function requireEnv(name) {
  const v = process.env[name];
  if (!v || !String(v).trim()) throw new Error(`Missing required env: ${name}`);
  return String(v).trim();
}

async function listAllObjects(supabase, bucket, prefix = "") {
  const out = [];
  let offset = 0;
  const limit = 1000;
  for (;;) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, {
      limit,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw new Error(`Supabase list failed (${prefix || "/"}): ${error.message}`);
    if (!data || data.length === 0) break;
    for (const item of data) {
      const name = item.name;
      if (!name) continue;
      const fullPath = prefix ? `${prefix}/${name}` : name;
      if (item.id === null && item.metadata === null) {
        await listAllObjects(supabase, bucket, fullPath).then((children) => out.push(...children));
      } else {
        out.push(fullPath);
      }
    }
    if (data.length < limit) break;
    offset += limit;
  }
  return out;
}

async function main() {
  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!serviceKey) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)");

  const srcBucket = process.env.SUPABASE_STORAGE_BUCKET || "cinewood";

  const endpoint = requireEnv("S3_ENDPOINT");
  const region = process.env.S3_REGION || "us-east-1";
  const dstBucket = requireEnv("S3_BUCKET");
  const accessKeyId = requireEnv("S3_ACCESS_KEY_ID");
  const secretAccessKey = requireEnv("S3_SECRET_ACCESS_KEY");

  const storageDir = process.env.STORAGE_DIR
    ? path.resolve(process.cwd(), process.env.STORAGE_DIR)
    : null;
  if (storageDir) {
    await mkdir(storageDir, { recursive: true });
    console.log(`Local storage dir: ${storageDir}`);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const s3 = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });

  console.log(`Listing Supabase Storage bucket "${srcBucket}"...`);
  const paths = await listAllObjects(supabase, srcBucket);
  console.log(`Found ${paths.length} object(s).`);

  let ok = 0;
  for (const p of paths) {
    const { data, error } = await supabase.storage.from(srcBucket).download(p);
    if (error) {
      console.error(`Download failed: ${p}: ${error.message}`);
      continue;
    }
    const buf = Buffer.from(await data.arrayBuffer());
    let contentType = data.type || "application/octet-stream";

    if (storageDir) {
      const parts = p
        .split("/")
        .filter((part) => part && part !== "." && part !== "..");
      const localPath = path.join(storageDir, ...parts);
      await mkdir(path.dirname(localPath), { recursive: true });
      await writeFile(localPath, buf);
    }

    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: dstBucket,
          Key: p,
          Body: buf,
          ContentType: contentType,
        }),
      );
      ok += 1;
      const destinations = storageDir ? "S3 + local" : "S3";
      process.stdout.write(`Copied (${ok}/${paths.length}) to ${destinations}: ${p}\n`);
    } catch (e) {
      console.error(`Upload failed: ${p}: ${e?.message || e}`);
    }
  }
  console.log(`Done. Copied ${ok}/${paths.length} objects to s3://${dstBucket}/`);
}

main().catch((e) => {
  console.error(e?.message || e);
  process.exit(1);
});
