import Link from "next/link";
import { Shield } from "lucide-react";

interface HeaderProps {
  right?: React.ReactNode;
}

export function Header({ right }: HeaderProps) {
  return (
    <header className="flex items-center gap-3 mb-10">
      {/* Logo */}
      <Link
        href="/"
        className="flex items-center gap-2.5 group no-underline"
      >
        <div className="w-7 h-7 flex items-center justify-center border border-nb-accent rounded-sm">
          <span className="font-mono text-xs font-bold text-nb-accent">
            N
          </span>
        </div>
        <span className="font-mono text-sm font-bold tracking-[0.08em] text-nb-text">
          nullbox
        </span>
      </Link>

      <div className="flex-1" />

      {right ?? (
        <nav className="flex items-center gap-4">
          <a
            href="https://github.com/dotlabshq/nullbox"
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-xs text-nb-text-muted hover:text-nb-text transition-colors"
          >
            docs
          </a>
          <span className="text-[#1e1e1e]">·</span>
          <Link
            href="/auth/signin"
            className="font-mono text-xs text-nb-text-muted hover:text-nb-text transition-colors"
          >
            sign in
          </Link>
        </nav>
      )}
    </header>
  );
}

export function SecurityNote() {
  return (
    <div className="flex items-start gap-2 mt-8 pt-5 border-t border-[#1e1e1e]">
      <Shield size={12} className="text-nb-accent mt-0.5 flex-shrink-0" />
      <p className="text-xs text-nb-text-muted leading-relaxed">
        Files are encrypted in your browser before upload using AES-GCM 256-bit.
        The server never sees your content.
      </p>
    </div>
  );
}
