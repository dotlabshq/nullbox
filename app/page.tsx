"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { Lock } from "lucide-react";
import { UploadZone } from "@/components/upload-zone";
import { ToggleGroup } from "@/components/toggle-group";
import { ProgressBar } from "@/components/progress-bar";
import { Header, SecurityNote } from "@/components/header";
import {
  generateEncryptionKey,
  exportKeyToBase64,
  encryptFile,
  hashPasswordForTransmission,
  isCryptoSupported,
} from "@/lib/crypto";
import type {
  UploadInitRequest,
  UploadInitResponse,
} from "@/types";

const DOWNLOAD_OPTIONS = [
  { value: "1", label: "1" },
  { value: "3", label: "3" },
  { value: "5", label: "5" },
  { value: "10", label: "10" },
  { value: "25", label: "25" },
  { value: "0", label: "∞" },
];

const EXPIRY_OPTIONS = [
  { value: "1", label: "1d" },
  { value: "3", label: "3d" },
  { value: "7", label: "7d" },
  { value: "14", label: "14d" },
  { value: "30", label: "30d" },
];

type Phase =
  | "idle"
  | "encrypting"
  | "uploading"
  | "completing"
  | "done"
  | "error";

export default function UploadPage() {
  const router = useRouter();

  const [file, setFile] = useState<File | null>(null);
  const [downloadLimit, setDownloadLimit] = useState("5");
  const [expiryDays, setExpiryDays] = useState("7");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const isUploading = phase !== "idle" && phase !== "done" && phase !== "error";

  async function handleUpload() {
    if (!file) return;
    if (!isCryptoSupported()) {
      setError("Your browser does not support the Web Crypto API. Please use a modern browser.");
      return;
    }

    setError(null);
    setPhase("encrypting");
    setProgress(0);

    try {
      // ── 1. Generate key & encrypt ──────────────────────────────────────────
      const key = await generateEncryptionKey();
      const { data: encryptedData, mimeHash, filenameEnc } = await encryptFile(file, key);
      const keyB64 = await exportKeyToBase64(key);

      setProgress(25);

      // ── 2. Hash password (if any) ──────────────────────────────────────────
      let passwordHash: string | undefined;
      if (password) {
        passwordHash = await hashPasswordForTransmission(password);
      }

      // ── 3. Initialize upload ───────────────────────────────────────────────
      const initPayload: UploadInitRequest = {
        filenameEnc,
        sizeBytes: encryptedData.byteLength,
        mimeHash,
        downloadLimit: Number(downloadLimit),
        expiryDays: Number(expiryDays),
        passwordHash,
      };

      const initRes = await fetch("/api/v1/upload/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(initPayload),
      });

      if (!initRes.ok) {
        const err = await initRes.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error ?? "Upload initialization failed");
      }

      const initData: UploadInitResponse = await initRes.json();
      setProgress(35);

      // ── 4. PUT encrypted blob directly to S3 ──────────────────────────────
      setPhase("uploading");

      await uploadToS3WithProgress(
        initData.uploadUrl,
        encryptedData,
        (pct) => setProgress(35 + Math.round(pct * 0.55)) // 35–90%
      );

      setProgress(90);

      // ── 5. Confirm upload completion ───────────────────────────────────────
      setPhase("completing");

      const completeRes = await fetch("/api/v1/upload/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uploadToken: initData.uploadToken,
          fileId: initData.fileId,
        }),
      });

      if (!completeRes.ok) {
        throw new Error("Failed to confirm upload");
      }

      setProgress(100);

      // ── 6. Store owner token & redirect to share page ──────────────────────
      // Owner token stored in sessionStorage — persists until tab closes
      sessionStorage.setItem(`owner:${initData.fileId}`, initData.ownerToken);

      setPhase("done");

      // Build share URL with key in fragment
      const shareUrl = `/share/${initData.fileId}#${keyB64}`;
      router.push(shareUrl as Route);
    } catch (err) {
      console.error("[upload]", err);
      setError(err instanceof Error ? err.message : "Upload failed. Please try again.");
      setPhase("error");
      setProgress(0);
    }
  }

  const phaseLabel: Record<Phase, string> = {
    idle: "",
    encrypting: "Encrypting in browser...",
    uploading: "Uploading to storage...",
    completing: "Finalizing...",
    done: "Done!",
    error: "Failed",
  };

  return (
    <main className="min-h-screen bg-nb-bg flex flex-col items-center justify-start py-12 px-4">
      {/* Subtle grid background */}
      <div
        className="fixed inset-0 pointer-events-none opacity-20"
        style={{
          backgroundImage:
            "linear-gradient(#1e1e1e 1px, transparent 1px), linear-gradient(90deg, #1e1e1e 1px, transparent 1px)",
          backgroundSize: "40px 40px",
        }}
      />

      <div className="relative w-full max-w-md">
        {/* Card */}
        <div
          className="bg-nb-bg border border-[#1e1e1e] rounded-sm p-8 animate-fade-up"
          style={{ boxShadow: "0 32px 64px -16px rgba(0,0,0,0.8)" }}
        >
          <Header />

          {/* Drop zone */}
          <div className="animate-fade-up animate-delay-100">
            <UploadZone
              file={file}
              onFile={setFile}
              onClear={() => setFile(null)}
              disabled={isUploading}
            />
          </div>

          {/* Options */}
          <div className="space-y-5 mt-6 animate-fade-up animate-delay-200">
            <ToggleGroup
              label="Download limit"
              options={DOWNLOAD_OPTIONS}
              value={downloadLimit}
              onChange={setDownloadLimit}
              disabled={isUploading}
            />

            <ToggleGroup
              label="Expires after"
              options={EXPIRY_OPTIONS}
              value={expiryDays}
              onChange={setExpiryDays}
              disabled={isUploading}
            />

            {/* Password toggle */}
            <div>
              <button
                type="button"
                className="flex items-center gap-2 w-full"
                onClick={() => setShowPassword(!showPassword)}
                disabled={isUploading}
              >
                <span className="font-mono text-[10px] tracking-[0.15em] text-nb-text-muted uppercase">
                  Password protection
                </span>
                <span className="font-mono text-[9px] text-nb-text-muted ml-auto">
                  {showPassword ? "▾" : "▸"} {showPassword ? "enabled" : "optional"}
                </span>
              </button>

              {showPassword && (
                <div className="mt-2 relative animate-fade-in">
                  <Lock
                    size={12}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-nb-text-muted pointer-events-none"
                  />
                  <input
                    type="password"
                    placeholder="Enter passphrase..."
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={isUploading}
                    className="w-full bg-[#111] border border-[#1e1e1e] rounded-sm font-mono text-xs text-nb-text pl-8 pr-3 py-2.5 outline-none focus:border-nb-accent transition-colors disabled:opacity-50"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Upload button / progress */}
          <div className="mt-6 animate-fade-up animate-delay-300">
            {isUploading ? (
              <ProgressBar
                progress={progress}
                label={phaseLabel[phase]}
              />
            ) : (
              <button
                type="button"
                onClick={handleUpload}
                disabled={!file}
                className="w-full bg-nb-accent text-black font-mono text-xs font-bold tracking-[0.08em] py-3.5 rounded-sm transition-all duration-150 hover:bg-nb-accent-hover hover:-translate-y-px active:translate-y-0 disabled:opacity-30 disabled:pointer-events-none"
              >
                ENCRYPT & UPLOAD
              </button>
            )}

            {error && (
              <p className="font-mono text-xs text-nb-danger mt-3 animate-fade-in">
                ✗ {error}
              </p>
            )}
          </div>

          <SecurityNote />
        </div>

        {/* Bottom label */}
        <p className="text-center font-mono text-[10px] tracking-[0.12em] text-nb-text-muted uppercase mt-6">
          zero-knowledge · open source · self-hostable
        </p>
      </div>
    </main>
  );
}

// ─── XHR upload with progress ─────────────────────────────────────────────────

function uploadToS3WithProgress(
  url: string,
  data: ArrayBuffer,
  onProgress: (pct: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) {
        onProgress(e.loaded / e.total);
      }
    });

    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`S3 upload failed with status ${xhr.status}`));
      }
    });

    xhr.addEventListener("error", () => reject(new Error("Network error during upload")));
    xhr.addEventListener("abort", () => reject(new Error("Upload aborted")));

    xhr.open("PUT", url);
    // Do NOT set Content-Type — it's not in the presigned URL's signed headers
    // and sending it would cause AccessDenied (unsigned header error).
    xhr.send(data);
  });
}
