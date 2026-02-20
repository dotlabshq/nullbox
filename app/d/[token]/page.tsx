"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Lock, File, Shield, AlertTriangle, Flag } from "lucide-react";
import { ProgressBar } from "@/components/progress-bar";
import { Header } from "@/components/header";
import {
  importKeyFromBase64,
  decryptFile,
  hashPasswordForTransmission,
  isCryptoSupported,
} from "@/lib/crypto";
import { formatBytes, formatCountdown } from "@/lib/utils";
import type { FileInfoResponse } from "@/types";

type Phase = "loading" | "ready" | "password" | "downloading" | "decrypting" | "done" | "error";

export default function DownloadPage() {
  const params = useParams();
  const fileId = params.token as string;

  const [phase, setPhase] = useState<Phase>("loading");
  const [info, setInfo] = useState<FileInfoResponse | null>(null);
  const [filename, setFilename] = useState<string>("");
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reported, setReported] = useState(false);

  // Fetch file metadata on mount
  useEffect(() => {
    fetchFileInfo();
  }, [fileId]);

  async function fetchFileInfo() {
    try {
      const res = await fetch(`/api/v1/file/${fileId}`);

      if (res.status === 404) {
        setError("This file does not exist or has already been deleted.");
        setPhase("error");
        return;
      }
      if (res.status === 410) {
        const data = await res.json().catch(() => ({}));
        setError((data as { error?: string }).error ?? "This link is no longer available.");
        setPhase("error");
        return;
      }
      if (!res.ok) {
        throw new Error("Failed to load file information");
      }

      const data: FileInfoResponse = await res.json();
      setInfo(data);
      setPhase(data.hasPassword ? "password" : "ready");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load file");
      setPhase("error");
    }
  }

  async function handleDownload() {
    if (!isCryptoSupported()) {
      setError("Your browser does not support the Web Crypto API.");
      return;
    }

    // Get key from URL fragment
    const keyB64 = typeof window !== "undefined" ? window.location.hash.slice(1) : "";
    if (!keyB64) {
      setError("Encryption key missing from URL. Make sure you have the complete link.");
      setPhase("error");
      return;
    }

    setPasswordError(null);
    setPhase("downloading");
    setProgress(0);

    try {
      // ── 1. Request download URL (verifies password) ───────────────────────
      const payload: { passwordHash?: string } = {};
      if (info?.hasPassword && password) {
        payload.passwordHash = await hashPasswordForTransmission(password);
      }

      const res = await fetch(`/api/v1/file/${fileId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.status === 401) {
        setPasswordError("Incorrect password");
        setPhase("password");
        return;
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error ?? "Download failed");
      }

      const { downloadUrl, filenameEnc } = await res.json();
      setProgress(20);

      // ── 2. Download encrypted blob from S3 ────────────────────────────────
      const blobRes = await fetch(downloadUrl);
      if (!blobRes.ok) throw new Error("Failed to download file from storage");

      const encryptedBuffer = await blobRes.arrayBuffer();
      setProgress(70);

      // ── 3. Decrypt ────────────────────────────────────────────────────────
      setPhase("decrypting");

      const key = await importKeyFromBase64(keyB64);
      const { blob, filename: decryptedFilename } = await decryptFile(
        encryptedBuffer,
        key,
        filenameEnc
      );

      setFilename(decryptedFilename);
      setProgress(100);

      // ── 4. Trigger browser download ────────────────────────────────────────
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = decryptedFilename;
      a.click();
      URL.revokeObjectURL(url);

      setPhase("done");
    } catch (err) {
      console.error("[download]", err);
      setError(err instanceof Error ? err.message : "Download failed. Please try again.");
      setPhase("error");
      setProgress(0);
    }
  }

  const phaseLabel: Partial<Record<Phase, string>> = {
    downloading: "Downloading...",
    decrypting: "Decrypting in browser...",
  };

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <main className="min-h-screen bg-nb-bg flex flex-col items-center justify-start py-12 px-4">
      <div
        className="fixed inset-0 pointer-events-none opacity-20"
        style={{
          backgroundImage:
            "linear-gradient(#1e1e1e 1px, transparent 1px), linear-gradient(90deg, #1e1e1e 1px, transparent 1px)",
          backgroundSize: "40px 40px",
        }}
      />

      <div className="relative w-full max-w-md animate-fade-up">
        <div
          className="bg-nb-bg border border-[#1e1e1e] rounded-sm p-8"
          style={{ boxShadow: "0 32px 64px -16px rgba(0,0,0,0.8)" }}
        >
          <Header
            right={
              !reported ? (
                <button
                  onClick={() => setReported(true)}
                  className="flex items-center gap-1.5 font-mono text-xs text-nb-text-muted hover:text-nb-danger transition-colors"
                >
                  <Flag size={11} />
                  Report
                </button>
              ) : (
                <span className="font-mono text-xs text-nb-accent">
                  ✓ Reported
                </span>
              )
            }
          />

          {/* ── Loading ── */}
          {phase === "loading" && (
            <div className="flex items-center justify-center py-12">
              <div className="w-5 h-5 border-2 border-[#1e1e1e] border-t-nb-accent rounded-full animate-spin" />
            </div>
          )}

          {/* ── Error ── */}
          {phase === "error" && (
            <div className="text-center py-8">
              <div className="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[rgba(255,68,68,0.3)] rounded-sm bg-[rgba(255,68,68,0.06)]">
                <AlertTriangle size={20} className="text-nb-danger" />
              </div>
              <p className="text-sm font-light text-nb-text-dim mb-2">
                File unavailable
              </p>
              <p className="font-mono text-xs text-nb-text-muted">
                {error}
              </p>
            </div>
          )}

          {/* ── Done ── */}
          {phase === "done" && (
            <div className="text-center py-8">
              <div className="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[rgba(0,212,170,0.3)] rounded-sm bg-[rgba(0,212,170,0.06)]">
                <Shield size={20} className="text-nb-accent" />
              </div>
              <p className="text-sm font-light text-nb-text mb-1">
                Download complete
              </p>
              <p className="font-mono text-xs text-nb-text-muted">
                {filename} · Decrypted in browser
              </p>
            </div>
          )}

          {/* ── Ready / Password / Downloading / Decrypting ── */}
          {(phase === "ready" || phase === "password" || phase === "downloading" || phase === "decrypting") && info && (
            <>
              {/* File card */}
              <div className="flex items-center gap-4 bg-[#111] border border-[#1e1e1e] rounded-sm p-4 mb-5">
                <div className="w-11 h-11 flex items-center justify-center border border-[#2a2a2a] rounded-sm bg-[rgba(0,212,170,0.05)] flex-shrink-0">
                  <File size={20} className="text-nb-accent" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-nb-text truncate mb-1">
                    {/* Filename is encrypted — shown after decryption */}
                    Encrypted file
                  </p>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-nb-text-muted">
                      {formatBytes(info.sizeBytes)}
                    </span>
                    <span className="text-[#333]">·</span>
                    <span className="flex items-center gap-1 font-mono text-[10px] text-nb-accent bg-[rgba(0,212,170,0.08)] border border-[rgba(0,212,170,0.2)] rounded-sm px-1.5 py-0.5">
                      <Shield size={8} />
                      AES-256
                    </span>
                  </div>
                </div>
              </div>

              {/* Stats */}
              <div className="grid grid-cols-3 gap-2 mb-5">
                {[
                  {
                    label: "REMAINING",
                    value: info.downloadsRemaining === null ? "∞" : `${info.downloadsRemaining} / ${info.downloadLimit}`,
                  },
                  {
                    label: "EXPIRES",
                    value: formatCountdown(info.expiresAt),
                  },
                  {
                    label: "ENCRYPTED",
                    value: "AES-256",
                    accent: true,
                  },
                ].map((s) => (
                  <div
                    key={s.label}
                    className="bg-[#111] border border-[#1e1e1e] rounded-sm p-2.5 text-center"
                  >
                    <p className="font-mono text-[9px] text-nb-text-muted tracking-[0.1em] mb-1">
                      {s.label}
                    </p>
                    <p
                      className={`font-mono text-xs ${s.accent ? "text-nb-accent" : "text-nb-text"}`}
                    >
                      {s.value}
                    </p>
                  </div>
                ))}
              </div>

              {/* Password input */}
              {(phase === "password" || (phase === "ready" && info.hasPassword)) && (
                <div className="mb-5">
                  <p className="font-mono text-[10px] tracking-[0.15em] text-nb-text-muted uppercase mb-2">
                    Password required
                  </p>
                  <div className="relative">
                    <Lock
                      size={12}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-nb-text-muted pointer-events-none"
                    />
                    <input
                      type="password"
                      placeholder="Enter passphrase..."
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleDownload()}
                      className={`w-full bg-[#111] border rounded-sm font-mono text-xs text-nb-text pl-8 pr-3 py-2.5 outline-none transition-colors ${
                        passwordError
                          ? "border-nb-danger"
                          : "border-[#1e1e1e] focus:border-nb-accent"
                      }`}
                    />
                  </div>
                  {passwordError && (
                    <p className="font-mono text-[11px] text-nb-danger mt-1.5">
                      ✗ {passwordError}
                    </p>
                  )}
                </div>
              )}

              {/* Download button / progress */}
              {phase === "downloading" || phase === "decrypting" ? (
                <ProgressBar
                  progress={progress}
                  label={phaseLabel[phase]}
                />
              ) : (
                <button
                  onClick={handleDownload}
                  disabled={info.hasPassword && !password}
                  className="w-full bg-nb-accent text-black font-mono text-xs font-bold tracking-[0.08em] py-3.5 rounded-sm transition-all hover:bg-nb-accent-hover hover:-translate-y-px disabled:opacity-30 disabled:pointer-events-none"
                >
                  DOWNLOAD FILE
                </button>
              )}

              {error && (
                <p className="font-mono text-xs text-nb-danger mt-3">
                  ✗ {error}
                </p>
              )}
            </>
          )}

          {/* Security footer */}
          <div className="flex items-start gap-2 mt-8 pt-5 border-t border-[#1e1e1e]">
            <Shield size={12} className="text-nb-accent mt-0.5 flex-shrink-0" />
            <p className="text-xs text-nb-text-muted leading-relaxed">
              File is decrypted locally in your browser. Nothing is sent to the server during decryption.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
