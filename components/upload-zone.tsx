"use client";

import { useRef, useState, useCallback } from "react";
import { Upload, File, X } from "lucide-react";
import { cn, formatBytes } from "@/lib/utils";

interface UploadZoneProps {
  onFile: (file: File) => void;
  file: File | null;
  onClear: () => void;
  disabled?: boolean;
  maxMb?: number;
}

export function UploadZone({
  onFile,
  file,
  onClear,
  disabled = false,
  maxMb = 2048,
}: UploadZoneProps) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      if (disabled) return;
      const dropped = e.dataTransfer.files[0];
      if (dropped) onFile(dropped);
    },
    [disabled, onFile]
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (selected) onFile(selected);
  };

  const ext = file?.name.split(".").pop()?.toUpperCase() ?? "FILE";

  return (
    <div
      className={cn(
        "relative rounded-sm border border-dashed transition-all duration-200 cursor-pointer select-none",
        "border-[#1e1e1e] hover:border-nb-accent",
        dragging && "border-nb-accent bg-[rgba(0,212,170,0.04)]",
        disabled && "pointer-events-none opacity-50",
        file && "cursor-default"
      )}
      style={{ padding: file ? "20px 24px" : "48px 24px" }}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => !file && !disabled && inputRef.current?.click()}
    >
      {/* Radial glow on hover */}
      <div
        className={cn(
          "absolute inset-0 rounded-sm transition-opacity duration-300 pointer-events-none",
          "bg-[radial-gradient(circle_at_center,rgba(0,212,170,0.06)_0%,transparent_70%)]",
          dragging ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        )}
      />

      <input
        ref={inputRef}
        type="file"
        className="hidden"
        onChange={handleChange}
        disabled={disabled}
      />

      {file ? (
        /* File selected state */
        <div className="flex items-center gap-4">
          <div className="flex-shrink-0 w-10 h-10 flex items-center justify-center rounded-sm border border-[#2a2a2a] bg-[rgba(0,212,170,0.08)]">
            <File size={18} className="text-nb-accent" />
          </div>

          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate text-nb-text">
              {file.name}
            </p>
            <p className="font-mono text-xs text-nb-text-muted mt-0.5">
              {formatBytes(file.size)} · {ext}
            </p>
          </div>

          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onClear(); }}
            className="flex-shrink-0 p-1.5 rounded-sm text-nb-text-muted hover:text-nb-text hover:bg-[#1e1e1e] transition-colors"
          >
            <X size={14} />
          </button>
        </div>
      ) : (
        /* Empty state */
        <div className="flex flex-col items-center gap-3 text-center">
          <Upload size={28} className="text-nb-accent opacity-80" />
          <div>
            <p className="text-sm font-light text-nb-text-dim">
              Drop file here
            </p>
            <p className="font-mono text-xs text-nb-text-muted mt-1">
              or click to browse · max {maxMb >= 1024 ? `${maxMb / 1024} GB` : `${maxMb} MB`}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
