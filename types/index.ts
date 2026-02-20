// ─── File Metadata (stored in Redis) ─────────────────────────────────────────

export interface FileRecord {
  id: string;              // nanoid(16) — public file ID
  s3Key: string;           // S3 object key (random, not filename)
  
  // All sensitive metadata is encrypted client-side
  // Server only stores these encrypted blobs + operational fields
  filenameEnc: string;     // AES-GCM encrypted original filename (base64)
  sizeBytes: number;       // Plaintext file size (needed for UI)
  mimeHash: string;        // SHA-256 of MIME type (not stored plaintext)
  
  // Access control
  downloadLimit: number;   // 0 = unlimited
  downloadCount: number;   // Atomic counter
  expiresAt: number;       // Unix timestamp ms
  
  // Owner token for revocation (HMAC-signed, not stored — verified on request)
  ownerTokenHash: string;  // bcrypt hash of owner token
  
  // Optional password protection
  passwordHash: string | null;  // bcrypt hash of user password
  
  // Canary
  canaryId: string;        // Associated honeypot token
  
  // Status
  status: "pending" | "active" | "revoked" | "expired";
  createdAt: number;       // Unix timestamp ms
  
  // SSO user (if authenticated upload)
  userId: string | null;
}

// ─── Canary Log Entry ─────────────────────────────────────────────────────────

export interface CanaryHit {
  canaryId: string;
  fileId: string;
  triggeredAt: string;     // ISO timestamp
  ip: string;
  userAgent: string;
  referer: string;
}

// ─── API Payloads ─────────────────────────────────────────────────────────────

export interface UploadInitRequest {
  filenameEnc: string;     // Client-encrypted filename
  sizeBytes: number;
  mimeHash: string;
  downloadLimit: number;
  expiryDays: number;
  passwordHash?: string;   // bcrypt hash — client provides this, server stores as-is
  // Note: actual file password is bcrypt'd on server with additional salt
}

export interface UploadInitResponse {
  fileId: string;
  uploadUrl: string;       // S3 presigned PUT URL
  uploadToken: string;     // One-time token to call /upload/complete
  ownerToken: string;      // Store this client-side — needed for revocation
  canaryUrl: string;       // Invisible canary link to embed in share page
}

export interface UploadCompleteRequest {
  uploadToken: string;
  fileId: string;
}

export interface FileInfoResponse {
  fileId: string;
  filenameEnc: string;
  sizeBytes: number;
  downloadLimit: number;
  downloadsRemaining: number | null;   // null = unlimited
  expiresAt: number;
  hasPassword: boolean;
  status: "active" | "expired" | "revoked";
}

export interface DownloadTokenRequest {
  fileId: string;
  password?: string;       // Plaintext — server verifies against bcrypt hash
}

export interface DownloadTokenResponse {
  downloadUrl: string;     // Short-lived S3 presigned GET URL
  filenameEnc: string;     // Client decrypts this with key from URL fragment
}

// ─── Redis Key Schema ─────────────────────────────────────────────────────────
//
//  nullbox:file:{id}           → FileRecord (Redis Hash)
//  nullbox:upload_token:{tok}  → fileId (String, TTL = S3_PRESIGN_TTL + 60s)
//  nullbox:canary:{id}         → fileId (String, TTL = file expiry)
//  nullbox:user:{userId}:files → Set of fileIds (SSO users only)
//
// Expiry strategy:
//  - file:{id} TTL is set to expiresAt - now() at creation
//  - Redis handles cleanup automatically
//  - S3 lifecycle rule: delete objects older than MAX_EXPIRY_DAYS + 1 day (safety net)
