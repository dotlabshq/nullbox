import Redis from "ioredis";
import type { FileRecord } from "@/types";

// ─── Client Singleton ─────────────────────────────────────────────────────────

let redis: Redis | null = null;

export function getRedis(): Redis {
  if (!redis) {
    const url = process.env.REDIS_URL;
    if (!url) throw new Error("REDIS_URL is not set");

    redis = new Redis(url, {
      keyPrefix: process.env.REDIS_KEY_PREFIX ?? "nullbox:",
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: false,
    });

    redis.on("error", (err) => {
      console.error("[Redis] Connection error:", err.message);
    });
  }
  return redis;
}

// ─── Key Helpers ─────────────────────────────────────────────────────────────
// Note: ioredis automatically prepends keyPrefix, so we don't add it here.

export const keys = {
  file: (id: string) => `file:${id}`,
  uploadToken: (token: string) => `upload_token:${token}`,
  canary: (id: string) => `canary:${id}`,
  userFiles: (userId: string) => `user:${userId}:files`,
};

// ─── File Record ─────────────────────────────────────────────────────────────

/**
 * Persist a new file record.
 * TTL is set so Redis auto-expires the key when the file expires.
 */
export async function createFileRecord(
  record: FileRecord,
  ttlSeconds: number
): Promise<void> {
  const r = getRedis();
  const key = keys.file(record.id);

  // Store all fields as a Redis hash
  await r
    .multi()
    .hset(key, flattenRecord(record))
    .expire(key, ttlSeconds)
    .exec();
}

export async function getFileRecord(id: string): Promise<FileRecord | null> {
  const r = getRedis();
  const data = await r.hgetall(keys.file(id));

  if (!data || Object.keys(data).length === 0) return null;

  return inflateRecord(data);
}

/**
 * Atomically increment download counter.
 * Returns the NEW count, or -1 if the file doesn't exist.
 */
export async function incrementDownloadCount(id: string): Promise<number> {
  const r = getRedis();
  const result = await r.hincrby(keys.file(id), "downloadCount", 1);
  return result;
}

/**
 * Set file status (revoked, expired, etc.)
 */
export async function setFileStatus(
  id: string,
  status: FileRecord["status"]
): Promise<void> {
  const r = getRedis();
  await r.hset(keys.file(id), "status", status);
}

/**
 * Delete file record immediately (on revoke).
 */
export async function deleteFileRecord(id: string): Promise<void> {
  const r = getRedis();
  await r.del(keys.file(id));
}

// ─── Upload Tokens ────────────────────────────────────────────────────────────

/**
 * Store a one-time upload completion token.
 * Expires shortly after the presigned S3 URL expires.
 */
export async function createUploadToken(
  token: string,
  fileId: string,
  ttlSeconds: number
): Promise<void> {
  const r = getRedis();
  await r.set(keys.uploadToken(token), fileId, "EX", ttlSeconds);
}

/**
 * Consume an upload token (atomic get + delete).
 * Returns the associated fileId, or null if invalid/expired.
 */
export async function consumeUploadToken(
  token: string
): Promise<string | null> {
  const r = getRedis();
  const key = keys.uploadToken(token);

  // Lua script: atomic GET + DEL
  const script = `
    local val = redis.call('GET', KEYS[1])
    if val then
      redis.call('DEL', KEYS[1])
    end
    return val
  `;
  const result = await r.eval(script, 1, key);
  return result as string | null;
}

// ─── Canary / Honeypot ────────────────────────────────────────────────────────

/**
 * Register a canary token linked to a file.
 * Same TTL as the file so it auto-expires.
 */
export async function createCanaryToken(
  canaryId: string,
  fileId: string,
  ttlSeconds: number
): Promise<void> {
  const r = getRedis();
  await r.set(keys.canary(canaryId), fileId, "EX", ttlSeconds);
}

/**
 * Look up which file a canary belongs to.
 * Returns null if canary doesn't exist (expired or invalid).
 */
export async function getCanaryFileId(canaryId: string): Promise<string | null> {
  const r = getRedis();
  return r.get(keys.canary(canaryId));
}

// ─── SSO User File Tracking ───────────────────────────────────────────────────

/**
 * Add a fileId to an authenticated user's file set.
 */
export async function addFileToUser(
  userId: string,
  fileId: string,
  expiresAt: number
): Promise<void> {
  const r = getRedis();
  const key = keys.userFiles(userId);
  // Use sorted set with expiry timestamp as score — easy to prune old entries
  await r.zadd(key, expiresAt, fileId);
  // Keep user key alive as long as the longest-lived file
  const ttl = Math.ceil((expiresAt - Date.now()) / 1000);
  if (ttl > 0) await r.expire(key, ttl);
}

/**
 * Get all active file IDs for a user.
 * Prunes expired entries automatically.
 */
export async function getUserFileIds(userId: string): Promise<string[]> {
  const r = getRedis();
  const key = keys.userFiles(userId);
  const now = Date.now();

  // Remove expired entries
  await r.zremrangebyscore(key, "-inf", now - 1);

  // Return remaining (active) fileIds
  return r.zrange(key, 0, -1);
}

// ─── Health Check ─────────────────────────────────────────────────────────────

export async function pingRedis(): Promise<boolean> {
  try {
    const r = getRedis();
    const pong = await r.ping();
    return pong === "PONG";
  } catch {
    return false;
  }
}

// ─── Serialization Helpers ────────────────────────────────────────────────────

/**
 * Flatten a FileRecord to a flat string map for Redis HSET.
 * Redis hashes only support string values.
 */
function flattenRecord(record: FileRecord): Record<string, string> {
  return {
    id: record.id,
    s3Key: record.s3Key,
    filenameEnc: record.filenameEnc,
    sizeBytes: String(record.sizeBytes),
    mimeHash: record.mimeHash,
    downloadLimit: String(record.downloadLimit),
    downloadCount: String(record.downloadCount),
    expiresAt: String(record.expiresAt),
    ownerTokenHash: record.ownerTokenHash,
    passwordHash: record.passwordHash ?? "",
    canaryId: record.canaryId,
    status: record.status,
    createdAt: String(record.createdAt),
    userId: record.userId ?? "",
  };
}

/**
 * Inflate a flat Redis hash map back into a FileRecord.
 */
function inflateRecord(data: Record<string, string>): FileRecord {
  return {
    id: data.id,
    s3Key: data.s3Key,
    filenameEnc: data.filenameEnc,
    sizeBytes: Number(data.sizeBytes),
    mimeHash: data.mimeHash,
    downloadLimit: Number(data.downloadLimit),
    downloadCount: Number(data.downloadCount),
    expiresAt: Number(data.expiresAt),
    ownerTokenHash: data.ownerTokenHash,
    passwordHash: data.passwordHash || null,
    canaryId: data.canaryId,
    status: data.status as FileRecord["status"],
    createdAt: Number(data.createdAt),
    userId: data.userId || null,
  };
}
