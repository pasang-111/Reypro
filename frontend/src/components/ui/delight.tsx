"use client";
import { useEffect, useState } from "react";
import { cn } from "@/lib/api";

export function Confetti({ fire = 0 }: { fire?: number }) {
  const [pieces, setPieces] = useState<{ id: number; left: number; delay: number; color: string; rotate: number }[]>([]);
  useEffect(() => {
    if (!fire) return;
    const colors = ["#c9a227", "#34d399", "#60a5fa", "#f472b6", "#fbbf24", "#a78bfa"];
    setPieces(Array.from({ length: 28 }, (_, i) => ({
      id: fire * 100 + i, left: Math.random() * 100, delay: Math.random() * 0.4,
      color: colors[i % colors.length], rotate: Math.random() * 360,
    })));
    const t = window.setTimeout(() => setPieces([]), 1800);
    return () => window.clearTimeout(t);
  }, [fire]);
  if (!pieces.length) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[100] overflow-hidden" aria-hidden>
      {pieces.map((p) => (
        <span key={p.id} className="rc-confetti-piece absolute top-0 h-2.5 w-2.5 rounded-sm opacity-90"
          style={{ left: `${p.left}%`, background: p.color, transform: `rotate(${p.rotate}deg)`, animationDelay: `${p.delay}s` }} />
      ))}
    </div>
  );
}

export function ProgressBar({ value = 0, max = 1, label, right, tone = "gold", className }: {
  value?: number; max?: number; label?: string; right?: string; tone?: "gold" | "emerald"; className?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className={cn("w-full", className)}>
      {(label || right) && (
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[var(--rc-muted)]">{label}</span>
          <span className="text-[var(--rc-muted-2)]">{right ?? `${pct}%`}</span>
        </div>
      )}
      <div className="h-2 overflow-hidden rounded-full bg-[var(--rc-border)]">
        <div className={cn("h-full rounded-full transition-all duration-500", tone === "emerald" ? "bg-emerald-500" : "bg-[var(--rc-gold)]")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
