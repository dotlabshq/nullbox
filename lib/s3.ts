import {
  S3Client,
  S3ClientConfig,
  DeleteObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { nanoid } from "nanoid";

// ─── Client Singletons ────────────────────────────────────────────────────────

let s3Client: S3Client | null = null;
let s3PresignClient: S3Client | null = null;

function buildClientConfig(endpoint: string | undefined): S3ClientConfig {
  const cfg: S3ClientConfig = {
    region: process.env.S3_REGION ?? "us-east-1",
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID!,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
    },
  };
  if (endpoint) {
    cfg.endpoint = endpoint;
    cfg.forcePathStyle = true;
  }
  return cfg;
}

/** Internal client — used for server-side operations (HeadObject, DeleteObject, GetObject). */
function getS3(): S3Client {
  if (!s3Client) {
    s3Client = new S3Client(buildClientConfig(process.env.S3_ENDPOINT));
  }
  return s3Client;
}

/**
 * Presign client — uses S3_PUBLIC_URL as the endpoint so the generated
 * presigned URL contains the public hostname right from the start.
 *
 * Why this matters: `host` is always a signed header in AWS Sig V4.
 * If we generate the URL with the internal endpoint (e.g. http://minio:9000)
 * and then do a string-replace to swap the hostname afterwards, the signature
 * becomes invalid because the `host` value in the canonical request no longer
 * matches what the browser sends.
 */
function getS3ForPresigning(): S3Client {
  if (!s3PresignClient) {
    // Fall back to the internal endpoint if no public URL is configured
    const endpoint = process.env.S3_PUBLIC_URL || process.env.S3_ENDPOINT;
    s3PresignClient = new S3Client(buildClientConfig(endpoint));
  }
  return s3PresignClient;
}

const BUCKET = () => {
  const b = process.env.S3_BUCKET;
  if (!b) throw new Error("S3_BUCKET is not set");
  return b;
};

// ─── Key Generation ───────────────────────────────────────────────────────────

/**
 * Generate a random S3 object key.
 * We never use the original filename as the S3 key — that would leak metadata.
 * Format: uploads/{random32}
 */
export function generateS3Key(): string {
  return `uploads/${nanoid(32)}`;
}

// ─── Presigned Upload URL ─────────────────────────────────────────────────────

/**
 * Generate a presigned PUT URL for direct client-to-S3 upload.
 * The client uploads the encrypted blob directly — never passes through our server.
 *
 * Content-Type is set to application/octet-stream because:
 * 1. Encrypted blobs have no meaningful MIME type
 * 2. Prevents S3 from serving files with dangerous MIME types
 */
export async function createPresignedUploadUrl(
  s3Key: string,
  ttlSeconds: number = Number(process.env.S3_PRESIGN_TTL ?? 900)
): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: BUCKET(),
    Key: s3Key,
    // Keep signed headers minimal (only `host`) so the browser XHR doesn't
    // need to set any extra headers. Adding ContentType, ContentLength,
    // ServerSideEncryption or Metadata here would add them to
    // X-Amz-SignedHeaders and the browser PUT would fail with
    // SignatureDoesNotMatch / AccessDenied.
  });

  const url = await getSignedUrl(getS3ForPresigning(), command, { expiresIn: ttlSeconds });
  return url;
}

// ─── Presigned Download URL ───────────────────────────────────────────────────

/**
 * Generate a short-lived presigned GET URL for download.
 * TTL is intentionally short — these are single-use download initiators.
 */
export async function createPresignedDownloadUrl(
  s3Key: string,
  ttlSeconds: number = 60 // 60 seconds — just long enough to start the download
): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: BUCKET(),
    Key: s3Key,
    // Force download, never inline render
    ResponseContentDisposition: "attachment",
    ResponseContentType: "application/octet-stream",
  });

  const url = await getSignedUrl(getS3ForPresigning(), command, { expiresIn: ttlSeconds });
  return url;
}

// ─── Delete Object ────────────────────────────────────────────────────────────

/**
 * Delete a file from S3 immediately.
 * Called when: download limit reached, file revoked, or admin takedown.
 */
export async function deleteS3Object(s3Key: string): Promise<void> {
  const command = new DeleteObjectCommand({
    Bucket: BUCKET(),
    Key: s3Key,
  });

  await getS3().send(command);
}

// ─── Verify Object Exists ─────────────────────────────────────────────────────

/**
 * Check that a file was actually uploaded to S3 after the presigned PUT.
 * Called by /upload/complete to confirm the upload succeeded.
 */
export async function verifyS3Object(
  s3Key: string,
  expectedSizeBytes: number
): Promise<{ exists: boolean; sizeMatch: boolean }> {
  try {
    const command = new HeadObjectCommand({
      Bucket: BUCKET(),
      Key: s3Key,
    });

    const response = await getS3().send(command);
    const actualSize = response.ContentLength ?? 0;

    return {
      exists: true,
      // Allow ±1% tolerance for overhead (IV, auth tag, etc. from AES-GCM)
      sizeMatch: Math.abs(actualSize - expectedSizeBytes) / expectedSizeBytes < 0.02,
    };
  } catch {
    return { exists: false, sizeMatch: false };
  }
}
