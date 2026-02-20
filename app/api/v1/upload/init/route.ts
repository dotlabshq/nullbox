import { NextRequest, NextResponse } from "next/server";
import { nanoid } from "nanoid";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { createFileRecord, createUploadToken, createCanaryToken } from "@/lib/redis";
import { generateS3Key, createPresignedUploadUrl } from "@/lib/s3";
import { generateOwnerToken, generateUploadToken, generateCanaryId } from "@/lib/tokens";
import { buildCanaryUrl } from "@/lib/honeypot";
import { validateUploadParams, config } from "@/lib/config";
import type { FileRecord, UploadInitResponse } from "@/types";

// ─── Request Schema ───────────────────────────────────────────────────────────

const UploadInitSchema = z.object({
  filenameEnc: z.string().min(1).max(4096),
  sizeBytes: z.number().int().positive(),
  mimeHash: z.string().length(64),              // SHA-256 hex
  downloadLimit: z.number().int().min(0).max(1000),
  expiryDays: z.number().int().min(1).max(365),
  // Optional: client sends bcrypt hash of password (server adds its own salt layer)
  passwordHash: z.string().max(256).optional(),
});

// ─── Handler ──────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  // ── Parse & validate ──
  let body: z.infer<typeof UploadInitSchema>;
  try {
    body = UploadInitSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: "Invalid request", details: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 }
    );
  }

  const validationError = validateUploadParams({
    sizeBytes: body.sizeBytes,
    downloadLimit: body.downloadLimit,
    expiryDays: body.expiryDays,
    mimeHash: body.mimeHash,
    filenameEnc: body.filenameEnc,
  });

  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  // ── Auth check for large files ──
  const { authRequiredAboveMb } = config.upload;
  if (
    authRequiredAboveMb > 0 &&
    body.sizeBytes > authRequiredAboveMb * 1024 * 1024
  ) {
    // TODO (Phase 3): check session via getServerSession(authOptions)
    // For now, flag it but allow through
    console.warn(`[upload/init] Large file (${body.sizeBytes} bytes) uploaded without auth`);
  }

  // ── Generate IDs ──
  const fileId = nanoid(16);
  const s3Key = generateS3Key();
  const now = Date.now();
  const expiresAt = now + body.expiryDays * 24 * 60 * 60 * 1000;
  const ttlSeconds = body.expiryDays * 24 * 60 * 60;

  // ── Hash owner token (stored hash, raw token returned to client once) ──
  const ownerToken = generateOwnerToken(fileId, now);

  // We store only the first 72 chars for bcrypt (bcrypt limit)
  const ownerTokenHash = await bcrypt.hash(ownerToken.slice(0, 72), 10);

  // ── Hash password if provided ──
  let storedPasswordHash: string | null = null;
  if (body.passwordHash) {
    // Client sends their own hash; we hash it again server-side
    // This means: final stored = bcrypt(bcrypt(password)) — double-layer
    storedPasswordHash = await bcrypt.hash(body.passwordHash, 12);
  }

  // ── Canary ──
  const canaryId = config.honeypot.enabled ? generateCanaryId() : "";
  const canaryUrl = config.honeypot.enabled ? buildCanaryUrl(canaryId) : "";

  // ── Presigned S3 URL ──
  let uploadUrl: string;
  try {
    uploadUrl = await createPresignedUploadUrl(
      s3Key,
      config.s3.presignTtl
    );
  } catch (err) {
    console.error("[upload/init] S3 presign failed:", err);
    return NextResponse.json(
      { error: "Storage service unavailable" },
      { status: 503 }
    );
  }

  // ── One-time upload completion token ──
  const uploadToken = generateUploadToken();
  const uploadTokenTtl = config.s3.presignTtl + 120; // buffer

  // ── Persist to Redis ──
  const record: FileRecord = {
    id: fileId,
    s3Key,
    filenameEnc: body.filenameEnc,
    sizeBytes: body.sizeBytes,
    mimeHash: body.mimeHash,
    downloadLimit: body.downloadLimit,
    downloadCount: 0,
    expiresAt,
    ownerTokenHash,
    passwordHash: storedPasswordHash,
    canaryId,
    status: "pending",   // becomes "active" after /upload/complete
    createdAt: now,
    userId: null,        // set in Phase 3 when SSO is active
  };

  try {
    await Promise.all([
      createFileRecord(record, ttlSeconds),
      createUploadToken(uploadToken, fileId, uploadTokenTtl),
      ...(config.honeypot.enabled
        ? [createCanaryToken(canaryId, fileId, ttlSeconds)]
        : []),
    ]);
  } catch (err) {
    console.error("[upload/init] Redis write failed:", err);
    return NextResponse.json(
      { error: "Failed to initialize upload" },
      { status: 500 }
    );
  }

  // ── Respond ──
  const response: UploadInitResponse = {
    fileId,
    uploadUrl,
    uploadToken,
    ownerToken,      // Client stores this; server only has the hash
    canaryUrl,
  };

  return NextResponse.json(response, { status: 201 });
}
