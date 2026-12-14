"use client";

import { useState } from "react";
import { formatMoney, cn } from "@/lib/api";
import { PHASE_LABELS, SELECTION_PHASES, type SelectionPhase } from "@/lib/stages";

type Line = {
  selection_id: number;
  product: string;
  sku?: string;
  image?: string;
  colour?: string;
  qty?: number;
  unit_price?: number | null;
  line_total?: number | null;
  status?: string;
  phase?: string;
};

type Sub = { subcategory: { id: number | null; label: string }; lines: Line[] };
type Cat = { category: { id: number | null; label: string }; subcategories: Sub[] };
type PhaseBlock = {
  phase: SelectionPhase | string;
  label?: string;
  status: string;
  totals?: { lines: number; amount: number };
  categories: Cat[];
};

export function SelectionStack({
  phases,
  mode = "by-phase",
  className,
}: {
  phases: PhaseBlock[];
  mode?: "by-phase" | "by-subcategory";
  className?: string;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (mode === "by-subcategory") {
    const buckets: Record<string, { label: string; lines: Line[]; subtotal: number }> = {};
    for (const ph of phases) {
      for (const cat of ph.categories || []) {
        for (const sub of cat.subcategories || []) {
          const key = `${cat.category.label}::${sub.subcategory.label}`;
          if (!buckets[key]) {
            buckets[key] = { label: `${cat.category.label} › ${sub.subcategory.label}`, lines: [], subtotal: 0 };
          }
          for (const ln of sub.lines) {
            buckets[key].lines.push({ ...ln, phase: ph.phase });
            buckets[key].subtotal += ln.line_total || 0;
          }
        }
      }
    }
    return (
      <div className={cn("space-y-4", className)}>
        {Object.entries(buckets).map(([key, b]) => (
          <section key={key} className="rounded-2xl border border-stone-200 bg-white p-4">
            <div className="flex justify-between text-sm font-semibold">
              <span>{b.label}</span>
              <span>{formatMoney(b.subtotal)}</span>
            </div>
            <ul className="mt-2 space-y-1 text-sm text-stone-600">
              {b.lines.map((ln) => (
                <li key={ln.selection_id} className="flex justify-between gap-2">
                  <span>
                    {ln.product}
                    {ln.colour ? ` · ${ln.colour}` : ""}
                    <span className="ml-2 text-[10px] uppercase text-stone-400">{ln.phase}</span>
                  </span>
                  <span>{formatMoney(ln.line_total || 0)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className={cn("space-y-4", className)}>
      {SELECTION_PHASES.map((p) => {
        const block = phases.find((x) => x.phase === p);
        const status = block?.status || "locked";
        const isOpen = open[p] ?? status !== "locked";
        return (
          <section key={p} className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
            <button
              type="button"
              className="flex w-full items-center justify-between px-4 py-3 text-left"
              onClick={() => setOpen((o) => ({ ...o, [p]: !isOpen }))}
            >
              <div>
                <div className="text-sm font-semibold text-stone-900">{PHASE_LABELS[p]}</div>
                <div className="text-[11px] uppercase tracking-wide text-stone-400">{status}</div>
              </div>
              <div className="text-sm text-stone-600">
                {block?.totals?.lines ?? 0} lines · {formatMoney(block?.totals?.amount || 0)}
              </div>
            </button>
            {isOpen && (
              <div className="border-t border-stone-100 px-4 py-3">
                {!block || status === "locked" ? (
                  <p className="text-sm text-stone-400">
                    {status === "locked"
                      ? `Opens after prior phases are approved`
                      : `No selections made in ${PHASE_LABELS[p]}`}
                  </p>
                ) : (block.categories || []).length === 0 ? (
                  <p className="text-sm text-stone-400">No selections made in {PHASE_LABELS[p]}</p>
                ) : (
                  block.categories.map((cat, i) => (
                    <div key={i} className="mb-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                        {cat.category.label}
                      </div>
                      {cat.subcategories.map((sub, j) => (
                        <div key={j} className="ml-2 mt-1">
                          <div className="text-xs text-stone-400">{sub.subcategory.label}</div>
                          <ul className="space-y-1 text-sm">
                            {sub.lines.map((ln) => (
                              <li key={ln.selection_id} className="flex justify-between">
                                <span>
                                  {ln.product}
                                  {ln.colour ? ` · ${ln.colour}` : ""}
                                  <span
                                    className={cn(
                                      "ml-2 text-[10px] uppercase",
                                      ln.status === "approved" ? "text-emerald-600" : "text-amber-600"
                                    )}
                                  >
                                    {ln.status}
                                  </span>
                                </span>
                                <span>{formatMoney(ln.line_total || 0)}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
