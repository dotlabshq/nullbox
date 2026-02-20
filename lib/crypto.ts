/**
 * nullbox — Client-Side Crypto
 *
 * All encryption happens in the browser using the Web Crypto API.
 * The server NEVER receives the encryption key.
 * Key is stored only in the URL fragment (#) which is never sent in HTTP requests.
 *
 * Algorithm: AES-GCM 256-bit
 * - Authenticated encryption (integrity + confidentiality)
 * - Unique IV per encryption
 * - 128-bit auth tag
 */

// ─── Key Generation ───────────────────────────────────────────────────────────

export async function generateEncryptionKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,        // extractable — we need to export it for the URL
    ["encrypt", "decrypt"]
  );
}

/**
 * Export a CryptoKey to a URL-safe base64 string.
 * This goes into the URL fragment: /d/{fileId}#{keyB64}
 */
export async function exportKeyToBase64(key: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", key);
  return bufferToBase64Url(raw);
}

/**
 * Import a base64url key string back into a CryptoKey.
 * Called on the download page after reading the URL fragment.
 */
export async function importKeyFromBase64(b64: string): Promise<CryptoKey> {
  const raw = base64UrlToBuffer(b64);
  return crypto.subtle.importKey(
    "raw",
    raw,
    { name: "AES-GCM", length: 256 },
    false,       // not extractable on download side
    ["decrypt"]
  );
}

// ─── Encryption ───────────────────────────────────────────────────────────────

export interface EncryptedBlob {
  /** IV (12 bytes) prepended to ciphertext */
  data: ArrayBuffer;
  /** SHA-256 hex of the original MIME type */
  mimeHash: string;
  /** AES-GCM encrypted original filename (base64url) */
  filenameEnc: string;
}

/**
 * Encrypt a File object.
 *
 * Layout of encrypted data:
 *   [12 bytes IV][ciphertext + 16 bytes GCM auth tag]
 */
export async function encryptFile(
  file: File,
  key: CryptoKey
): Promise<EncryptedBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const fileBuffer = await file.arrayBuffer();

  // Encrypt file content
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    fileBuffer
  );

  // Combine IV + ciphertext into a single buffer
  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.length);

  // Encrypt the filename separately
  const filenameEnc = await encryptString(file.name, key);

  // Hash the MIME type (SHA-256 hex) — never store MIME plaintext
  const mimeHash = await sha256Hex(file.type || "application/octet-stream");

  return {
    data: combined.buffer,
    mimeHash,
    filenameEnc,
  };
}

// ─── Decryption ───────────────────────────────────────────────────────────────

/**
 * Decrypt an encrypted blob downloaded from S3.
 * Returns the decrypted file as a Blob with the original filename.
 */
export async function decryptFile(
  encryptedBuffer: ArrayBuffer,
  key: CryptoKey,
  filenameEnc: string
): Promise<{ blob: Blob; filename: string }> {
  const data = new Uint8Array(encryptedBuffer);

  // Extract IV (first 12 bytes) and ciphertext (rest)
  const iv = data.slice(0, 12);
  const ciphertext = data.slice(12);

  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    ciphertext
  );

  const filename = await decryptString(filenameEnc, key);

  return {
    blob: new Blob([plaintext]),
    filename,
  };
}

// ─── String Encryption (for filename) ────────────────────────────────────────

/**
 * Encrypt a UTF-8 string with a fresh IV.
 * Returns: base64url(iv + ciphertext)
 */
async function encryptString(text: string, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(text);

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    encoded
  );

  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(ciphertext), iv.length);

  return bufferToBase64Url(combined.buffer);
}

async function decryptString(b64: string, key: CryptoKey): Promise<string> {
  const data = new Uint8Array(base64UrlToBuffer(b64));
  const iv = data.slice(0, 12);
  const ciphertext = data.slice(12);

  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    ciphertext
  );

  return new TextDecoder().decode(plaintext);
}

// ─── Password Hashing (for optional password protection) ─────────────────────

/**
 * Hash a password client-side before sending to server.
 * Server will hash again with bcrypt — this prevents server from ever
 * seeing the raw password (defense in depth).
 *
 * We use SHA-256 here (not bcrypt) because:
 * 1. It runs in the browser without extra libraries
 * 2. The server bcrypt's the result, so total protection is SHA256 + bcrypt
 */
export async function hashPasswordForTransmission(
  password: string
): Promise<string> {
  return sha256Hex(password);
}

// ─── Utilities ────────────────────────────────────────────────────────────────

async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function base64UrlToBuffer(b64: string): ArrayBuffer {
  const padded = b64.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), "="));
  const buffer = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    buffer[i] = binary.charCodeAt(i);
  }
  return buffer.buffer;
}

// ─── Browser Compatibility Check ─────────────────────────────────────────────

export function isCryptoSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.crypto !== "undefined" &&
    typeof window.crypto.subtle !== "undefined"
  );
}
