import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getFileRecord, deleteFileRecord } from "@/lib/redis";
import { deleteS3Object } from "@/lib/s3";
import { verifyOwnerToken } from "@/lib/tokens";

type Params = { params: Promise<{ id: string }> };

const Schema = z.object({
  ownerToken: z.string().min(1),
});

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;

  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const record = await getFileRecord(id);
  if (!record) {
    // Don't reveal if file existed — return same response
    return NextResponse.json({ success: true });
  }

  // Verify the owner token
  const valid = verifyOwnerToken(body.ownerToken, record.id, record.createdAt);
  if (!valid) {
    return NextResponse.json({ error: "Invalid token" }, { status: 403 });
  }

  // Delete from S3 + Redis
  await Promise.all([
    deleteS3Object(record.s3Key),
    deleteFileRecord(id),
  ]);

  return NextResponse.json({ success: true });
}
