"use client";

import { cn } from "@/lib/utils";

interface ToggleGroupProps {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

export function ToggleGroup({
  label,
  options,
  value,
  onChange,
  disabled = false,
}: ToggleGroupProps) {
  return (
    <div>
      <p className="font-mono text-[10px] tracking-[0.15em] text-nb-text-muted uppercase mb-2">
        {label}
      </p>
      <div className="flex gap-1.5 flex-wrap">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            onClick={() => onChange(opt.value)}
            className={cn(
              "flex-1 min-w-0 px-3 py-2 rounded-sm border font-mono text-xs transition-all duration-150",
              "disabled:opacity-40 disabled:pointer-events-none",
              value === opt.value
                ? "border-nb-accent text-nb-accent bg-[rgba(0,212,170,0.08)]"
                : "border-[#1e1e1e] text-nb-text-dim bg-[#111] hover:border-[#2a2a2a]"
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}
