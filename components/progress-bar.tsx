import { cn } from "@/lib/utils";

interface ProgressBarProps {
  progress: number; // 0–100
  label?: string;
  className?: string;
}

export function ProgressBar({ progress, label, className }: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, progress));

  return (
    <div className={cn("space-y-2", className)}>
      {label && (
        <div className="flex justify-between items-center">
          <span className="font-mono text-xs text-nb-text-muted">
            {label}
          </span>
          <span className="font-mono text-xs text-nb-accent">
            {Math.round(pct)}%
          </span>
        </div>
      )}
      <div className="h-px bg-[#1e1e1e] rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-100"
          style={{
            width: `${pct}%`,
            background: "var(--color-nb-accent)",
            boxShadow: "0 0 8px rgba(0, 212, 170, 0.6)",
          }}
        />
      </div>
    </div>
  );
}
