import { NextRequest, NextResponse } from "next/server";
import { getCanaryFileId } from "@/lib/redis";
import { logCanaryHit, extractIp } from "@/lib/honeypot";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/canary/[id]
 *
 * This endpoint is hit when a honeypot/canary link is accessed.
 * It logs the request details (IP, UA, referer) and returns a
 * 1x1 transparent PNG — behaves like a tracking pixel.
 *
 * The canary URL is embedded invisibly on the share page.
 * If a scraper, bot, or leaked link is accessed, this fires.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params;

  // Look up associated file (fire-and-forget style — don't block response)
  void (async () => {
    try {
      const fileId = await getCanaryFileId(id);

      await logCanaryHit({
        canaryId: id,
        fileId: fileId ?? "unknown",
        triggeredAt: new Date().toISOString(),
        ip: extractIp(req),
        userAgent: req.headers.get("user-agent") ?? "",
        referer: req.headers.get("referer") ?? "",
      });
    } catch (err) {
      console.error("[canary] Log failed:", err);
    }
  })();

  // Return a 1x1 transparent PNG
  // This makes it look like a normal image request to scanners
  const transparentPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64"
  );

  return new NextResponse(transparentPng, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Content-Length": String(transparentPng.length),
      // Prevent any caching — each access should fire the endpoint
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Pragma": "no-cache",
    },
  });
}
