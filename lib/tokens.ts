import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { nanoid } from "nanoid";

const TOKEN_SECRET = () => {
  const s = process.env.TOKEN_SECRET;
  if (!s) throw new Error("TOKEN_SECRET is not set");
  if (s.length < 32) throw new Error("TOKEN_SECRET must be at least 32 characters");
  return s;
};

// ─── HMAC-Signed Owner Token ──────────────────────────────────────────────────
//
// Owner tokens allow file creators to revoke their own uploads without auth.
// Format: {random}.{hmac}
// The HMAC covers: random + fileId + createdAt (prevents token reuse across files)

export function generateOwnerToken(fileId: string, createdAt: number): string {
  const random = nanoid(24);
  const payload = `${random}:${fileId}:${createdAt}`;
  const hmac = createHmac("sha256", TOKEN_SECRET())
    .update(payload)
    .digest("base64url");
  return `${random}.${hmac}`;
}

export function verifyOwnerToken(
  token: string,
  fileId: string,
  createdAt: number
): boolean {
  try {
    const [random, providedHmac] = token.split(".");
    if (!random || !providedHmac) return false;

    const payload = `${random}:${fileId}:${createdAt}`;
    const expectedHmac = createHmac("sha256", TOKEN_SECRET())
      .update(payload)
      .digest("base64url");

    // Timing-safe comparison to prevent timing attacks
    const a = Buffer.from(providedHmac);
    const b = Buffer.from(expectedHmac);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

// ─── One-Time Upload Completion Token ────────────────────────────────────────
//
// Short-lived token used to call /upload/complete after S3 upload.
// Stored in Redis with TTL = presign TTL + 60s buffer.

export function generateUploadToken(): string {
  return randomBytes(32).toString("base64url");
}

// ─── Canary / Honeypot Token ──────────────────────────────────────────────────
//
// Opaque token embedded as an invisible pixel or link on the share page.
// If accessed, it signals the share link has been leaked/scraped.

export function generateCanaryId(): string {
  return nanoid(20);
}

// ─── Download Token ───────────────────────────────────────────────────────────
//
// Short-lived signed token for download authorization.
// Embeds: fileId + expiry + downloadIndex (prevents replay of same token)
// TTL: 60 seconds — long enough to start download, short enough to be useless if leaked.

export function generateDownloadToken(fileId: string, downloadCount: number): string {
  const expiry = Date.now() + 60_000; // 60s
  const payload = `${fileId}:${expiry}:${downloadCount}`;
  const hmac = createHmac("sha256", TOKEN_SECRET())
    .update(payload)
    .digest("base64url");
  const data = Buffer.from(`${fileId}:${expiry}:${downloadCount}`).toString("base64url");
  return `${data}.${hmac}`;
}

export function verifyDownloadToken(token: string): {
  valid: boolean;
  fileId?: string;
  downloadCount?: number;
} {
  try {
    const [data, hmac] = token.split(".");
    if (!data || !hmac) return { valid: false };

    const decoded = Buffer.from(data, "base64url").toString();
    const [fileId, expiryStr, downloadCountStr] = decoded.split(":");
    if (!fileId || !expiryStr || !downloadCountStr) return { valid: false };

    const expiry = Number(expiryStr);
    if (Date.now() > expiry) return { valid: false };

    // Re-derive HMAC and verify
    const expectedHmac = createHmac("sha256", TOKEN_SECRET())
      .update(`${fileId}:${expiryStr}:${downloadCountStr}`)
      .digest("base64url");

    const a = Buffer.from(hmac);
    const b = Buffer.from(expectedHmac);
    if (a.length !== b.length) return { valid: false };
    if (!timingSafeEqual(a, b)) return { valid: false };

    return {
      valid: true,
      fileId,
      downloadCount: Number(downloadCountStr),
    };
  } catch {
    return { valid: false };
  }
}

// ─── Admin Token ──────────────────────────────────────────────────────────────

export function verifyAdminSecret(provided: string): boolean {
  const expected = process.env.ADMIN_SECRET;
  if (!expected) return false;
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}
