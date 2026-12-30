"use server";

import path from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { requireAdmin } from "@/lib/auth";

export interface UploadResult {
  url?: string;
  error?: string;
}

function s3Client(): S3Client {
  return new S3Client({
    region: process.env.S3_REGION || "eu-west-2",
    endpoint: process.env.S3_ENDPOINT,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
    credentials: {
      accessKeyId:
        process.env.S3_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || "",
      secretAccessKey:
        process.env.S3_SECRET_ACCESS_KEY ||
        process.env.AWS_SECRET_ACCESS_KEY ||
        "",
    },
  });
}

export async function uploadImageAction(
  formData: FormData,
): Promise<UploadResult> {
  await requireAdmin();

  const file = formData.get("file");
  const folder = String(formData.get("folder") || "uploads").replace(
    /[^a-z0-9/_-]/gi,
    "",
  );

  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose an image to upload." };
  }
  if (!file.type.startsWith("image/")) {
    return { error: "Only image files are supported." };
  }
  if (file.size > 10 * 1024 * 1024) {
    return { error: "Image must be smaller than 10 MB." };
  }

  const bucket = process.env.S3_BUCKET || "cinewood";
  const publicBase = (
    process.env.S3_PUBLIC_URL || "https://s3.cinewood.co.uk"
  ).replace(/\/+$/, "");
  const extension =
    file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
    "jpg";
  const key = `${folder}/${crypto.randomUUID()}.${extension}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  try {
    const storageDir = process.env.STORAGE_DIR;
    if (storageDir && !process.env.VERCEL && process.env.CF_WORKER !== "1") {
      try {
        const { mkdir, writeFile } = await import("node:fs/promises");
        const target = path.resolve(storageDir, key);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, buffer);
      } catch {
        // Local mirror is best-effort; S3 is the source of truth.
      }
    }

    await s3Client().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buffer,
        ContentType: file.type,
        CacheControl: "public, max-age=31536000, immutable",
      }),
    );

    return { url: `${publicBase}/${key}` };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Upload failed.",
    };
  }
}
