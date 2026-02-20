import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { consumeUploadToken, getFileRecord, setFileStatus } from "@/lib/redis";
import { verifyS3Object } from "@/lib/s3";

const Schema = z.object({
  uploadToken: z.string().min(1),
  fileId: z.string().min(1),
});

export async function POST(req: NextRequest) {
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // ── Consume the one-time upload token ──
  // If this returns null, token was already used or expired
  const storedFileId = await consumeUploadToken(body.uploadToken);

  if (!storedFileId || storedFileId !== body.fileId) {
    return NextResponse.json(
      { error: "Invalid or expired upload token" },
      { status: 400 }
    );
  }

  // ── Fetch the pending record ──
  const record = await getFileRecord(body.fileId);
  if (!record) {
    return NextResponse.json({ error: "File record not found" }, { status: 404 });
  }

  if (record.status !== "pending") {
    return NextResponse.json(
      { error: "Upload already completed or revoked" },
      { status: 409 }
    );
  }

  // ── Verify the object actually landed in S3 ──
  const { exists, sizeMatch } = await verifyS3Object(record.s3Key, record.sizeBytes);

  if (!exists) {
    return NextResponse.json(
      { error: "File not found in storage. Did the upload complete?" },
      { status: 400 }
    );
  }

  if (!sizeMatch) {
    // Log but don't block — encrypted overhead can vary slightly
    console.warn(
      `[upload/complete] Size mismatch for ${body.fileId}. Expected ~${record.sizeBytes}`
    );
  }

  // ── Activate the file ──
  await setFileStatus(body.fileId, "active");

  return NextResponse.json({ success: true, fileId: body.fileId }, { status: 200 });
}
