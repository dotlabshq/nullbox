"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Copy, Check, AlertTriangle, Trash2 } from "lucide-react";
import { Header } from "@/components/header";
import { formatBytes, formatExpiry, formatCountdown } from "@/lib/utils";

interface SharePageProps {
  params: { fileId: string };
}

export default function SharePage() {
  const params = useParams();
  const fileId = params.fileId as string;

  const [shareUrl, setShareUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [showQR, setShowQR] = useState(false);

  // Canary ping — fire-and-forget when share page is viewed
  // This acts as a "page opened" event, not the leaked-link detector
  // The actual canary URL is NOT pinged here — it's stored in sessionStorage
  // and would be embedded in emails/SMS shares (Phase 2 feature)

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = `${window.location.origin}/d/${fileId}${window.location.hash}`;
    setShareUrl(url);
  }, [fileId]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback for browsers without clipboard API
      const el = document.createElement("textarea");
      el.value = shareUrl;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleRevoke = async () => {
    const ownerToken = sessionStorage.getItem(`owner:${fileId}`);
    if (!ownerToken) {
      setRevokeError("Owner token not found. You can only revoke from the original device/tab.");
      return;
    }

    setRevoking(true);
    setRevokeError(null);

    try {
      const res = await fetch(`/api/v1/file/${fileId}/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerToken }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error ?? "Revoke failed");
      }

      sessionStorage.removeItem(`owner:${fileId}`);
      setRevoked(true);
    } catch (err) {
      setRevokeError(err instanceof Error ? err.message : "Failed to revoke");
    } finally {
      setRevoking(false);
    }
  };

  if (revoked) {
    return (
      <main className="min-h-screen bg-nb-bg flex flex-col items-center justify-start py-12 px-4">
        <div className="relative w-full max-w-md">
          <div className="bg-nb-bg border border-[#1e1e1e] rounded-sm p-8">
            <Header right={<Link href="/" className="font-mono text-xs text-nb-text-muted hover:text-nb-text transition-colors">+ new file</Link>} />
            <div className="text-center py-8">
              <div className="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[#2a2a2a] rounded-sm">
                <Trash2 size={20} className="text-nb-danger" />
              </div>
              <p className="text-sm font-light text-nb-text-dim mb-1">Link revoked</p>
              <p className="font-mono text-xs text-nb-text-muted">
                File has been deleted from storage.
              </p>
            </div>
          </div>
        </div>
      </main>
    );
  }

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
              <Link
                href="/"
                className="font-mono text-xs text-nb-text-muted hover:text-nb-text transition-colors"
              >
                + new file
              </Link>
            }
          />

          {/* Success indicator */}
          <div className="text-center mb-8">
            <div className="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[rgba(0,212,170,0.3)] rounded-sm bg-[rgba(0,212,170,0.06)]">
              <Check size={22} className="text-nb-accent" />
            </div>
            <p className="text-base font-light text-nb-text mb-1">
              Your file is ready
            </p>
            <p className="font-mono text-xs text-nb-text-muted">
              Encrypted · Share the link below
            </p>
          </div>

          {/* Link */}
          <div className="mb-4">
            <p className="font-mono text-[10px] tracking-[0.15em] text-nb-text-muted uppercase mb-2">
              Share link
            </p>
            <button
              onClick={handleCopy}
              className="w-full text-left bg-[#111] border border-[#1e1e1e] hover:border-nb-accent rounded-sm p-3.5 font-mono text-xs text-nb-accent break-all leading-relaxed transition-colors group relative"
            >
              {shareUrl || `${typeof window !== "undefined" ? window.location.origin : ""}/d/${fileId}#...`}
              <span className="absolute top-3 right-3 text-nb-text-muted group-hover:text-nb-accent transition-colors">
                <Copy size={12} />
              </span>
            </button>
          </div>

          {/* Copy button */}
          <div className="flex gap-2 mb-6">
            <button
              onClick={handleCopy}
              className="flex-1 bg-nb-accent text-black font-mono text-xs font-bold tracking-[0.08em] py-3 rounded-sm transition-all hover:bg-nb-accent-hover hover:-translate-y-px"
            >
              {copied ? "✓ COPIED" : "COPY LINK"}
            </button>
            <button
              onClick={() => setShowQR(!showQR)}
              className="border border-[#1e1e1e] text-nb-text-muted hover:border-[#2a2a2a] hover:text-nb-text font-mono text-xs px-4 rounded-sm transition-colors"
            >
              QR
            </button>
          </div>

          {/* QR Placeholder */}
          {showQR && (
            <div className="mb-6 p-6 border border-[#1e1e1e] rounded-sm bg-[#111] flex flex-col items-center gap-3 animate-fade-in">
              {/* Decorative QR placeholder — real QR would use a library like qrcode.react */}
              <svg width="96" height="96" viewBox="0 0 96 96" fill="none">
                {/* Corner squares */}
                {[[0,0],[68,0],[0,68]].map(([x,y],i) => (
                  <rect key={i} x={x+1} y={y+1} width="26" height="26" rx="2" fill="none" stroke="#00d4aa" strokeWidth="2"/>
                ))}
                {[[4,4],[72,4],[4,72]].map(([x,y],i) => (
                  <rect key={i} x={x} y={y} width="18" height="18" rx="1" fill="#00d4aa" opacity="0.8"/>
                ))}
                {/* Random data dots */}
                {[32,40,48,36,44,52,34,46,50,38,42,56].map((x,i) => (
                  <rect key={i} x={x} y={12+(i%6)*8} width="6" height="6" rx="1" fill="#00d4aa" opacity="0.6"/>
                ))}
              </svg>
              <p className="font-mono text-[10px] text-nb-text-muted">
                Scan to download
              </p>
              <p className="font-mono text-[9px] text-[#444] text-center">
                Install <code>qrcode.react</code> to render real QR codes
              </p>
            </div>
          )}

          {/* Warning */}
          <div className="flex items-start gap-2.5 bg-[#1a0f00] border border-[rgba(255,170,0,0.2)] rounded-sm p-3 mb-6">
            <AlertTriangle size={13} className="text-nb-warning mt-0.5 flex-shrink-0" />
            <p className="font-mono text-[11px] text-nb-warning leading-relaxed">
              This link cannot be recovered. Save it now.
            </p>
          </div>

          {/* Revoke */}
          <div className="text-center">
            <button
              onClick={handleRevoke}
              disabled={revoking}
              className="font-mono text-xs text-nb-text-muted hover:text-nb-danger border border-transparent hover:border-[rgba(255,68,68,0.3)] rounded-sm px-4 py-2 transition-all disabled:opacity-40"
            >
              {revoking ? "Revoking..." : "Revoke & delete link"}
            </button>

            {revokeError && (
              <p className="font-mono text-[11px] text-nb-danger mt-2">
                ✗ {revokeError}
              </p>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
