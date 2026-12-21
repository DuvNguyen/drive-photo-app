import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

let s3Client: S3Client | null = null;
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();
const SIGNED_URL_TTL_MS = 45 * 60 * 1000; // Reuse identical signed URL for 45m so browser cache hits

function getStorageConfig() {
  const endpoint =
    process.env.S3_ENDPOINT?.trim() ||
    (process.env.R2_ACCOUNT_ID?.trim()
      ? `https://${process.env.R2_ACCOUNT_ID.trim()}.r2.cloudflarestorage.com`
      : "");
  const region = process.env.S3_REGION?.trim() || "auto";
  const accessKeyId =
    process.env.S3_ACCESS_KEY_ID?.trim() ||
    process.env.R2_ACCESS_KEY_ID?.trim() ||
    "";
  const secretAccessKey =
    process.env.S3_SECRET_ACCESS_KEY?.trim() ||
    process.env.R2_SECRET_ACCESS_KEY?.trim() ||
    "";
  const bucket =
    process.env.S3_BUCKET_NAME?.trim() ||
    process.env.R2_BUCKET_NAME?.trim() ||
    "";
  const publicUrl =
    process.env.S3_PUBLIC_URL?.trim() ||
    process.env.R2_PUBLIC_URL?.trim() ||
    "";

  return { endpoint, region, accessKeyId, secretAccessKey, bucket, publicUrl };
}

export function isR2Configured(): boolean {
  const { endpoint, accessKeyId, secretAccessKey, bucket } = getStorageConfig();
  return Boolean(endpoint && accessKeyId && secretAccessKey && bucket);
}

export function getR2Client(): S3Client {
  if (!s3Client) {
    const { endpoint, region, accessKeyId, secretAccessKey } =
      getStorageConfig();

    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new Error("Object storage (S3 / R2) credentials are not configured");
    }

    s3Client = new S3Client({
      region,
      endpoint,
      forcePathStyle: true, // Required for Supabase Storage S3 & compatible with R2
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });
  }
  return s3Client;
}

function getBucketName(): string {
  const { bucket } = getStorageConfig();
  if (!bucket) {
    throw new Error("S3_BUCKET_NAME / R2_BUCKET_NAME is not configured");
  }
  return bucket;
}

/** Uploads a WebP buffer to S3-compatible storage (Supabase Storage or R2). */
export async function uploadToR2(
  key: string,
  body: Buffer,
  contentType = "image/webp"
): Promise<void> {
  const client = getR2Client();
  await client.send(
    new PutObjectCommand({
      Bucket: getBucketName(),
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000, immutable",
    })
  );
}

/** Deletes an object from S3-compatible storage by key. */
export async function deleteFromR2(key: string): Promise<void> {
  const client = getR2Client();
  await client.send(
    new DeleteObjectCommand({
      Bucket: getBucketName(),
      Key: key,
    })
  );
}

/** Returns either the configured public CDN URL or a cached presigned URL. */
export async function getR2MediaUrl(key: string): Promise<string> {
  const publicUrl = getStorageConfig().publicUrl.replace(/\/+$/, "");
  if (publicUrl) {
    return `${publicUrl}/${key}`;
  }

  const now = Date.now();
  const cached = signedUrlCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.url;
  }

  const client = getR2Client();
  const url = await getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: getBucketName(),
      Key: key,
    }),
    { expiresIn: 3600 }
  );
  signedUrlCache.set(key, { url, expiresAt: now + SIGNED_URL_TTL_MS });
  return url;
}
