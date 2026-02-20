import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import {
  getFileRecord,
  incrementDownloadCount,
  setFileStatus,
} from "@/lib/redis";
import { createPresignedDownloadUrl, deleteS3Object } from "@/lib/s3";
import { generateDownloadToken } from "@/lib/tokens";
import type { FileInfoResponse } from "@/types";

type Params = { params: Promise<{ id: string }> };

// ─── GET /api/v1/file/[id] ────────────────────────────────────────────────────
// Returns file metadata without triggering a download.

export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  const record = await getFileRecord(id);

  if (!record) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Check expiry
  if (Date.now() > record.expiresAt) {
    await setFileStatus(id, "expired");
    return NextResponse.json({ error: "This link has expired" }, { status: 410 });
  }

  if (record.status === "revoked") {
    return NextResponse.json({ error: "This link has been revoked" }, { status: 410 });
  }

  if (record.status === "pending") {
    return NextResponse.json(
      { error: "Upload not yet complete" },
      { status: 202 }
    );
  }

  const downloadsRemaining =
    record.downloadLimit === 0
      ? null // unlimited
      : record.downloadLimit - record.downloadCount;

  if (downloadsRemaining !== null && downloadsRemaining <= 0) {
    return NextResponse.json(
      { error: "Download limit reached" },
      { status: 410 }
    );
  }

  const info: FileInfoResponse = {
    fileId: record.id,
    filenameEnc: record.filenameEnc,
    sizeBytes: record.sizeBytes,
    downloadLimit: record.downloadLimit,
    downloadsRemaining,
    expiresAt: record.expiresAt,
    hasPassword: record.passwordHash !== null,
    status: record.status as "active",
  };

  return NextResponse.json(info);
}

// ─── POST /api/v1/file/[id] ───────────────────────────────────────────────────
// Verify password (if any) + issue a presigned download URL.
// Atomically decrements the download counter.

const DownloadSchema = z.object({
  // Client sends bcrypt hash of password (same as at upload time)
  passwordHash: z.string().max(256).optional(),
});

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;

  let body: z.infer<typeof DownloadSchema> = {};
  try {
    body = DownloadSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const record = await getFileRecord(id);

  if (!record || record.status === "revoked") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (Date.now() > record.expiresAt || record.status === "expired") {
    return NextResponse.json({ error: "This link has expired" }, { status: 410 });
  }

  if (record.status !== "active") {
    return NextResponse.json({ error: "File not available" }, { status: 409 });
  }

  // ── Password check ──
  if (record.passwordHash) {
    if (!body.passwordHash) {
      return NextResponse.json({ error: "Password required" }, { status: 401 });
    }

    const valid = await bcrypt.compare(body.passwordHash, record.passwordHash);
    if (!valid) {
      // Small delay to slow brute force (Kong handles rate limiting, but belt+suspenders)
      await new Promise((r) => setTimeout(r, 500));
      return NextResponse.json({ error: "Incorrect password" }, { status: 401 });
    }
  }

  // ── Atomic download count check & increment ──
  if (record.downloadLimit > 0) {
    const newCount = await incrementDownloadCount(id);

    if (newCount > record.downloadLimit) {
      // Race condition: another request already consumed the last slot
      return NextResponse.json(
        { error: "Download limit reached" },
        { status: 410 }
      );
    }

    // Last download — delete from S3 async (don't await, don't block response)
    if (newCount === record.downloadLimit) {
      void cleanupAfterLastDownload(id, record.s3Key);
    }
  } else {
    // Unlimited — still track count for analytics
    await incrementDownloadCount(id);
  }

  // ── Issue short-lived S3 presigned URL ──
  let downloadUrl: string;
  try {
    downloadUrl = await createPresignedDownloadUrl(record.s3Key);
  } catch (err) {
    console.error("[file/download] S3 presign failed:", err);
    return NextResponse.json(
      { error: "Storage service unavailable" },
      { status: 503 }
    );
  }

  return NextResponse.json({
    downloadUrl,
    filenameEnc: record.filenameEnc,
  });
}

// ─── Cleanup ──────────────────────────────────────────────────────────────────

async function cleanupAfterLastDownload(fileId: string, s3Key: string) {
  try {
    await Promise.all([
      deleteS3Object(s3Key),
      setFileStatus(fileId, "expired"),
    ]);
  } catch (err) {
    console.error(`[cleanup] Failed for file ${fileId}:`, err);
  }
}
