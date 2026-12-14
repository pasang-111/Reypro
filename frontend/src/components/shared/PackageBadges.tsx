"use client";

import { cn } from "@/lib/api";

const TIER_STYLES: Record<string, string> = {
  essential: "border-stone-300 bg-stone-50 text-stone-700",
  luxury: "border-amber-300 bg-amber-50 text-amber-800",
  premium: "border-emerald-300 bg-emerald-50 text-emerald-800",
};

/** Inclusion-package chip. Admin-created packages fall back to a neutral style. */
export function PackageBadge({
  code,
  name,
  className,
}: {
  code?: string | null;
  name?: string | null;
  className?: string;
}) {
  const label = name || code;
  if (!label) return null;
  const tone = TIER_STYLES[(code || "").toLowerCase()] ?? "border-stone-300 bg-white text-stone-700";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide",
        tone,
        className,
      )}
    >
      {label}
    </span>
  );
}

export default PackageBadge;
