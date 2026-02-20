import { appendFile, mkdir } from "fs/promises";
import { join, dirname } from "path";
import type { CanaryHit } from "@/types";

// ─── Log to File ──────────────────────────────────────────────────────────────

const LOG_FILE = () =>
  process.env.HONEYPOT_LOG_FILE ?? "./logs/canary.log";

async function ensureLogDir(filePath: string): Promise<void> {
  try {
    await mkdir(dirname(filePath), { recursive: true });
  } catch {
    // Directory already exists, ignore
  }
}

export async function logCanaryHit(hit: CanaryHit): Promise<void> {
  const logFile = LOG_FILE();

  const line = JSON.stringify({
    ...hit,
    triggeredAt: new Date().toISOString(),
  }) + "\n";

  try {
    await ensureLogDir(logFile);
    await appendFile(logFile, line, "utf8");
  } catch (err) {
    // Log to stderr as fallback — never crash the app over canary logging
    console.error("[Canary] Failed to write log:", err);
  }

  // Optional webhook notification
  const webhookUrl = process.env.HONEYPOT_WEBHOOK_URL;
  if (webhookUrl) {
    try {
      await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: "canary_triggered",
          ...hit,
        }),
        signal: AbortSignal.timeout(5000), // 5s timeout — don't block response
      });
    } catch {
      // Silent — webhook failures should never surface to users
    }
  }
}

// ─── Canary URL Builder ───────────────────────────────────────────────────────

/**
 * Build the canary endpoint URL.
 * This is embedded as an invisible 1x1 pixel on the share page.
 * If scraped or leaked, the request to this URL reveals the breach.
 */
export function buildCanaryUrl(canaryId: string): string {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  return `${baseUrl}/api/v1/canary/${canaryId}`;
}

/**
 * Build a canary pixel HTML snippet for embedding in share pages.
 * The image is invisible (1x1, transparent) and loads via the canary endpoint.
 * 
 * Note: Since our share page is a SPA, we fetch this in the background
 * rather than embedding HTML. This function is for reference / email shares.
 */
export function buildCanaryPixelHtml(canaryId: string): string {
  const url = buildCanaryUrl(canaryId);
  return `<img src="${url}" width="1" height="1" style="display:none" alt="" aria-hidden="true">`;
}

// ─── IP Extraction ────────────────────────────────────────────────────────────

/**
 * Extract the real client IP from a request, respecting common proxy headers.
 * Kong API Gateway sets X-Real-IP or X-Forwarded-For.
 */
export function extractIp(request: Request): string {
  // Kong / nginx typically sets X-Real-IP
  const realIp = request.headers.get("x-real-ip");
  if (realIp) return realIp;

  // Standard forwarded-for (use first hop = original client)
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();

  return "unknown";
}
