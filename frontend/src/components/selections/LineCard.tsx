"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn, formatMoney, mediaUrl } from "@/lib/api";

/** A selected product, shown the way the marketplace shows it. Used by office pricing and client signing. */
export type SelectionLine = {
  id: number; name: string; brand: string; sku: string; category: string;
  colour: string; swatch: string; image_url: string; location: string; unit: string;
  state: "included" | "upgrade" | "quote"; quantity: number; unit_price: number | null; manual: boolean; billed: boolean;
};

export function LineCard({ line, hidePrice, children }: { line: SelectionLine; hidePrice?: boolean; children?: ReactNode }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [line.image_url]);
  const upgrade = !hidePrice && line.state === "upgrade";

  return (
    <article className={cn("flex flex-col overflow-hidden rounded-2xl border bg-white", upgrade ? "border-amber-300" : "border-stone-200")}>
      <div className="relative aspect-[4/3] bg-stone-100">
        {line.image_url && !broken ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mediaUrl(line.image_url, 480)} alt={`${line.name} ${line.colour}`} loading="lazy" decoding="async"
            onError={() => setBroken(true)} className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-xs text-stone-400">Photo coming soon</span>
        )}
        {upgrade && (
          <span className="absolute left-3 top-3 rounded-full bg-amber-500 px-3 py-1 text-xs font-bold text-stone-950 shadow">Upgrade</span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <h3 className="font-bold leading-snug text-stone-900">{line.name}</h3>
          <p className="text-xs text-stone-500">{[line.brand, line.sku, line.category, line.location].filter(Boolean).join(", ")}</p>
        </div>
        {line.colour && (
          <p className="flex items-center gap-2 text-xs font-bold text-stone-900">
            <span className="h-6 w-6 shrink-0 rounded-lg border border-stone-200 bg-stone-100" style={line.swatch ? { background: line.swatch } : undefined} />
            {line.colour}
          </p>
        )}
        <div className="mt-auto space-y-3">
          <p className="text-sm">
            {hidePrice ? (
              <span className="text-stone-500">Being priced</span>
            ) : line.state === "quote" ? (
              <span className="font-bold text-rose-700">Needs price</span>
            ) : upgrade ? (
              <span className="font-bold text-amber-800">
                Upgrade +{formatMoney(line.unit_price || 0)}
                {line.unit && <span className="font-normal text-stone-500"> per {line.unit}</span>}
              </span>
            ) : (
              <span className="font-bold text-emerald-700">Included</span>
            )}
          </p>
          {line.billed && <p className="text-xs font-bold text-stone-500">Already invoiced</p>}
          {children}
        </div>
      </div>
    </article>
  );
}
