# AGENTS.md

This file is for AI coding agents (Claude, Cursor, Copilot, etc.) working on the nullbox codebase.
It describes the architecture, conventions, critical constraints, and how to navigate the project.

---

## Project Overview

nullbox is a **zero-knowledge, ephemeral file sharing** platform.

The central invariant — enforced everywhere — is:
> **The server never has access to file contents or filenames.**

Encryption happens client-side (browser or CLI) using AES-GCM 256-bit via Web Crypto API.
The decryption key is embedded in the URL `#fragment` only, which browsers never include in HTTP requests.

---

## Critical Invariants (Never Break These)

1. **`lib/crypto.ts` is browser-only.**
   Never import it in server components, API routes, or any `node` context.
   It uses `window.crypto.subtle` which does not exist in Node.js.

2. **The server never logs or stores plaintext filenames.**
   `filenameEnc` is always the AES-GCM encrypted filename. The plaintext
   is decrypted only in the browser after the key is extracted from `window.location.hash`.

3. **The encryption key never appears in any server-side log, response body, or database.**
   The key lives only in `window.location.hash` on the client. Owner tokens, file IDs,
   and canary IDs are fine to log — they reveal nothing about file contents.

4. **Download counter decrements are atomic.**
   Always use `redis.hincrby()` (via `incrementDownloadCount()` in `lib/redis.ts`).
   Never read-then-write the counter — that creates a race condition.

5. **Upload tokens are one-time use.**
   `consumeUploadToken()` uses a Lua script for atomic GET+DEL.
   Never replace this with a plain GET followed by DEL.

6. **HMAC comparisons use `timingSafeEqual`.**
   All token verification in `lib/tokens.ts` uses `crypto.timingSafeEqual()`.
   Never use `===` or `==` to compare secrets or tokens.

---

## Repository Layout

```
app/                    Next.js App Router pages and API routes
  page.tsx              Upload page — the main entry point
  share/[fileId]/       Post-upload share page (reads key from #fragment)
  d/[token]/            Download + decrypt page (reads key from #fragment)
  auth/signin/          SSO login page
  api/v1/               REST API routes
    upload/init/        POST — create Redis record + presigned S3 URL
    upload/complete/    POST — verify S3 upload, activate file
    file/[id]/          GET metadata / POST download URL
    file/[id]/revoke/   POST — owner-token revocation
    canary/[id]/        GET — honeypot pixel (1x1 PNG)
  api/auth/[...nextauth]/  NextAuth v5 handler
  api/health/           Health check

lib/                    Shared utilities (server + client as noted)
  crypto.ts             [CLIENT ONLY] AES-GCM 256 encrypt/decrypt
  redis.ts              [SERVER ONLY] Redis client + all data access functions
  s3.ts                 [SERVER ONLY] S3 presigned URLs + object operations
  tokens.ts             [SERVER ONLY] HMAC token generation + verification
  honeypot.ts           [SERVER ONLY] Canary log writer + URL builder
  auth.ts               [SERVER ONLY] NextAuth v5 configuration
  config.ts             [SERVER ONLY] Env validation + upload limit helpers
  utils.ts              [SHARED] cn(), formatBytes(), formatCountdown()

components/             React UI components (all client components)
  upload-zone.tsx       Drag & drop file selector
  toggle-group.tsx      Download limit / expiry toggle buttons
  progress-bar.tsx      Upload/decrypt progress indicator
  header.tsx            Site header + logo + SecurityNote

types/
  index.ts              FileRecord, API payload types, Redis key schema (as comments)
  next-auth.d.ts        Session type augmentation (adds user.id)

cli/
  main.go               Go CLI — mirrors the web upload flow in terminal
  go.mod

logs/
  canary.log            Append-only JSON canary hits (one JSON object per line)
```

---

## Data Flow

### Upload

```
[Browser]
  1. generateEncryptionKey()       → CryptoKey (AES-GCM 256)
  2. encryptFile(file, key)        → { data: ArrayBuffer, mimeHash, filenameEnc }
  3. exportKeyToBase64(key)        → keyB64 (goes into URL fragment only)
  4. hashPasswordForTransmission() → SHA-256 hex (if password set)

[Browser → Server]
  POST /api/v1/upload/init
  Body: { filenameEnc, sizeBytes, mimeHash, downloadLimit, expiryDays, passwordHash? }

[Server: upload/init]
  1. Validate params via validateUploadParams()
  2. generateS3Key()               → random S3 object key (NOT the filename)
  3. generateOwnerToken()          → HMAC-signed token (returned to client once)
  4. bcrypt(ownerToken)            → stored hash
  5. bcrypt(passwordHash)          → double-hashed (SHA-256 already done client-side)
  6. generateCanaryId()            → random ID for honeypot
  7. createPresignedUploadUrl()    → S3 PUT URL (15min TTL)
  8. generateUploadToken()         → one-time completion token
  9. createFileRecord(record, ttl) → Redis HSET with TTL
  10. createUploadToken(token, fileId, ttl) → Redis SET with TTL
  11. createCanaryToken(canaryId, fileId, ttl) → Redis SET with TTL
  Response: { fileId, uploadUrl, uploadToken, ownerToken, canaryUrl }

[Browser → S3 direct]
  PUT {uploadUrl}
  Content-Type: application/octet-stream
  Content-Length: {sizeBytes}
  Body: encrypted ArrayBuffer (IV prepended)

[Browser → Server]
  POST /api/v1/upload/complete
  Body: { uploadToken, fileId }

[Server: upload/complete]
  1. consumeUploadToken(token)     → atomic GET+DEL, returns fileId
  2. verifyS3Object(s3Key, size)   → HEAD request to S3
  3. setFileStatus(id, "active")   → Redis HSET
  Response: { success: true, fileId }

[Browser]
  router.push(`/share/${fileId}#${keyB64}`)
```

### Download

```
[Browser]
  window.location.hash → keyB64 (never sent to server)

[Browser → Server]
  GET /api/v1/file/:id → FileInfoResponse (no key involved)

[Browser → Server]
  POST /api/v1/file/:id
  Body: { passwordHash? }

[Server: file/[id] POST]
  1. getFileRecord(id)
  2. Validate status, expiry, download limit
  3. bcrypt.compare(passwordHash, record.passwordHash) if password set
  4. incrementDownloadCount(id)    → atomic HINCRBY
  5. If last download: deleteS3Object + setFileStatus("expired") async
  6. createPresignedDownloadUrl()  → 60-second GET URL
  Response: { downloadUrl, filenameEnc }

[Browser]
  1. fetch(downloadUrl)            → encrypted ArrayBuffer
  2. importKeyFromBase64(keyB64)   → CryptoKey
  3. decryptFile(buffer, key, filenameEnc) → { blob, filename }
  4. Trigger browser file download
```

---

## Redis Schema

All keys are automatically prefixed by ioredis with `REDIS_KEY_PREFIX` (default `nullbox:`).
The `keys` object in `lib/redis.ts` returns keys WITHOUT the prefix — ioredis adds it.

```
file:{id}               Hash — FileRecord fields (all string values)
  id                    nanoid(16)
  s3Key                 Random S3 object path: uploads/{nanoid(32)}
  filenameEnc           AES-GCM encrypted filename (base64url)
  sizeBytes             Encrypted blob size as string
  mimeHash              SHA-256 hex of MIME type
  downloadLimit         "0" = unlimited
  downloadCount         Incremented atomically on each download
  expiresAt             Unix ms timestamp
  ownerTokenHash        bcrypt hash of owner token
  passwordHash          bcrypt(sha256(password)) or ""
  canaryId              Random canary token ID
  status                "pending" | "active" | "revoked" | "expired"
  createdAt             Unix ms timestamp
  userId                SSO user ID or ""

upload_token:{tok}      String → fileId   (TTL = S3 presign TTL + 2min)
canary:{id}             String → fileId   (TTL = file expiry)
user:{userId}:files     ZSet → fileIds    (score = expiresAt ms)
```

**Important:** Redis is configured with `allkeys-lru`. Under memory pressure, Redis will
evict keys automatically. This is intentional — files are ephemeral. S3 stores the actual
data; Redis stores only operational metadata.

---

## Environment Variable Access

**Never access `process.env` directly in components or route handlers.**
Always use `lib/config.ts` which exports the `config` object and `validateUploadParams()`.

```typescript
// ✅ correct
import { config } from "@/lib/config";
const maxSize = config.upload.maxFileSizeBytes;

// ❌ wrong
const maxSize = Number(process.env.MAX_FILE_SIZE_MB) * 1024 * 1024;
```

The `validateEnv()` function in `lib/config.ts` checks all required variables at startup.

---

## TypeScript Conventions

- **Strict mode is on.** No `any`, no `!` non-null assertions unless there's a clear reason.
- **Zod for all API input validation.** Parse-then-use, never trust raw `req.json()`.
- **Return `NextResponse.json()` from all API routes.** Never throw — catch errors and return appropriate status codes.
- **Async error handling in API routes:** wrap in try/catch, log with `console.error("[route-name]", err)`, return `{ error: "..." }`.
- **Server-only imports:** files in `lib/redis.ts`, `lib/s3.ts`, `lib/tokens.ts` must never be imported from client components. Next.js will catch this but add `"use server"` if needed or move logic to API routes.

---

## File Naming

- API routes: `app/api/v1/.../route.ts` — one file per resource, export named HTTP method functions (`GET`, `POST`, etc.)
- Pages: `app/.../page.tsx` — default export is the page component
- Components: `components/kebab-case.tsx` — named exports
- Lib: `lib/camelCase.ts` — named exports, no default exports

---

## Adding a New API Endpoint

1. Create `app/api/v1/{resource}/route.ts`
2. Define a Zod schema for the request body
3. Parse with `Schema.parse(await req.json())` inside try/catch
4. Import Redis/S3/token helpers from `lib/`
5. Return `NextResponse.json({ ... }, { status: ... })`
6. Add the endpoint to the API Reference section in `README.md`
7. Add the endpoint to the OpenAPI spec (Phase 3)

Example skeleton:
```typescript
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const Schema = z.object({
  foo: z.string().min(1),
});

export async function POST(req: NextRequest) {
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  try {
    // ... business logic
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[resource/action]", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
```

---

## Adding a Phase 2 Feature (Virus Scan)

When implementing the async virus scan queue:

1. Add `BullMQ` and `ioredis` worker to `lib/scan-queue.ts`
2. Enqueue a scan job in `upload/complete/route.ts` after activating the file
3. Worker: download encrypted blob from S3, decrypt (requires key — **problem**)

> **Architecture note:** This is the core tension of zero-knowledge + scanning.
> Options:
> - **Hash-only scan:** client sends a perceptual hash or known-bad hash before encrypting. Server checks against blocklist. Never sees content.
> - **Opt-in scan:** SSO users can opt into scanning, which requires sharing the key server-side (breaks zero-knowledge for those users only, clearly disclosed).
> - **Pattern scanning:** scan upload metadata patterns (size, timing, account history) without touching content.
>
> Default implementation should use the hash-only approach to preserve zero-knowledge.

4. Update `FileRecord.status` to include `"scanning"` state
5. Add scan result to `FileRecord` as `scanStatus: "clean" | "flagged" | "pending"`
6. Block download if `scanStatus === "flagged"`

---

## Adding a Phase 3 Feature (API Keys)

1. Add Redis key: `nullbox:apikey:{sha256(key)}` → `{ userId, scopes[], createdAt, lastUsed }`
2. Create middleware helper `lib/api-auth.ts`:
   ```typescript
   export async function verifyApiKey(req: NextRequest): Promise<{ userId: string; scopes: string[] } | null>
   ```
3. Check `Authorization: Bearer <key>` header in protected routes
4. Add dashboard UI at `app/dashboard/api-keys/page.tsx`
5. Store keys as `sha256(rawKey)` — never store raw keys

---

## Go CLI Notes

The CLI in `cli/main.go` reimplements the crypto layer in Go to match the browser:
- AES-GCM 256-bit with 12-byte nonce (matches `lib/crypto.ts`)
- Base64url encoding (no padding, `-` and `_` variants)
- SHA-256 hex for MIME hash and password hash

If you modify the encryption format in `lib/crypto.ts`, you **must** update `cli/main.go` to match, and vice versa. The encrypted format is:
```
[ 12 bytes IV ][ ciphertext + 16 bytes GCM auth tag ]
```

---

## Testing

No test suite exists yet (Phase 1). When adding tests:

- Unit tests for crypto: test encrypt→decrypt round-trip in jsdom environment
- Unit tests for tokens: test generate→verify, test expiry, test tamper detection
- Integration tests for API routes: use `next/test` or a test Redis instance
- Test file: `__tests__/{module}.test.ts` co-located or in `tests/` at root

---

## Common Pitfalls

| Mistake | Correct approach |
|---|---|
| Reading `process.env.*` in a component | Use `config` from `lib/config.ts` |
| Importing `lib/crypto.ts` server-side | It's browser-only, move crypto to client component |
| Using `===` to compare tokens | Use `timingSafeEqual` from `lib/tokens.ts` |
| Read-modify-write on download counter | Use `incrementDownloadCount()` (atomic HINCRBY) |
| Storing plaintext filename in Redis | Always store `filenameEnc` (encrypted) |
| Calling `redis.del()` + `redis.get()` for tokens | Use `consumeUploadToken()` (atomic Lua script) |
| Returning 404 for expired files | Return 410 Gone — semantically correct for expired content |
| Using `console.log` in production paths | Use `console.error` with `[route-name]` prefix for server errors |

---

## Phase Completion Checklist

Before marking a phase complete, verify:

- [ ] TypeScript: `npm run type-check` passes with zero errors
- [ ] Lint: `npm run lint` passes
- [ ] All new env variables documented in `.env.example`
- [ ] README.md roadmap updated (check the box)
- [ ] New API endpoints documented in README.md API Reference
- [ ] AGENTS.md updated if architecture changed
- [ ] Docker build passes: `docker build -t nullbox:test .`