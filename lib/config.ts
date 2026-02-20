// ─── Upload Limits ────────────────────────────────────────────────────────────

export const config = {
  upload: {
    maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB ?? 2048),
    maxDownloadCount: Number(process.env.MAX_DOWNLOAD_COUNT ?? 100),
    maxExpiryDays: Number(process.env.MAX_EXPIRY_DAYS ?? 30),
    defaultExpiryDays: Number(process.env.DEFAULT_EXPIRY_DAYS ?? 7),
    defaultDownloadCount: Number(process.env.DEFAULT_DOWNLOAD_COUNT ?? 5),
    authRequiredAboveMb: Number(process.env.AUTH_REQUIRED_ABOVE_MB ?? 0),

    get maxFileSizeBytes() {
      return this.maxFileSizeMb * 1024 * 1024;
    },

    blockedExtensions: new Set(
      (process.env.BLOCKED_EXTENSIONS ?? "exe,bat,cmd,com,scr,pif,vbs,ps1,dll,msi,jar")
        .split(",")
        .map((e) => e.trim().toLowerCase())
    ),
  },

  s3: {
    presignTtl: Number(process.env.S3_PRESIGN_TTL ?? 900),
  },

  honeypot: {
    enabled: process.env.HONEYPOT_ENABLED !== "false",
    logFile: process.env.HONEYPOT_LOG_FILE ?? "./logs/canary.log",
    webhookUrl: process.env.HONEYPOT_WEBHOOK_URL ?? null,
  },
} as const;

// ─── Validation ───────────────────────────────────────────────────────────────

/**
 * Validate upload parameters from client.
 * Returns error message or null if valid.
 */
export function validateUploadParams(params: {
  sizeBytes: number;
  downloadLimit: number;
  expiryDays: number;
  mimeHash: string;
  filenameEnc: string;
}): string | null {
  const { upload } = config;

  if (params.sizeBytes <= 0) {
    return "Invalid file size";
  }

  if (params.sizeBytes > upload.maxFileSizeBytes) {
    return `File too large. Maximum is ${upload.maxFileSizeMb} MB`;
  }

  if (params.downloadLimit < 0) {
    return "Invalid download limit";
  }

  if (upload.maxDownloadCount > 0 && params.downloadLimit > upload.maxDownloadCount) {
    return `Download limit too high. Maximum is ${upload.maxDownloadCount}`;
  }

  if (params.expiryDays < 1 || params.expiryDays > upload.maxExpiryDays) {
    return `Expiry must be between 1 and ${upload.maxExpiryDays} days`;
  }

  if (!params.mimeHash || params.mimeHash.length !== 64) {
    return "Invalid MIME hash";
  }

  if (!params.filenameEnc || params.filenameEnc.length > 4096) {
    return "Invalid encrypted filename";
  }

  return null;
}

// ─── Startup Validation ───────────────────────────────────────────────────────

/**
 * Validate that all required environment variables are set.
 * Call this at startup to fail fast.
 */
export function validateEnv(): void {
  const required = [
    "REDIS_URL",
    "S3_BUCKET",
    "S3_REGION",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "TOKEN_SECRET",
    "NEXTAUTH_SECRET",
  ];

  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(", ")}`
    );
  }

  if ((process.env.TOKEN_SECRET?.length ?? 0) < 32) {
    throw new Error("TOKEN_SECRET must be at least 32 characters");
  }

  if ((process.env.NEXTAUTH_SECRET?.length ?? 0) < 32) {
    throw new Error("NEXTAUTH_SECRET must be at least 32 characters");
  }
}
