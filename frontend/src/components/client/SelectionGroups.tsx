"use client";

import { ReactNode, useEffect, useState } from "react";
import { apiFetch, formatMoney, mediaUrl } from "@/lib/api";

/** Lines grouped by Category › Subcategory, with thumbnail, status and price. */
export function SelectionGroups({ lines, actions }: { lines: any[]; actions?: (l: any) => ReactNode }) {
  const groups: Record<string, any[]> = {};
  for (const l of lines) {
    const key = [l.category_label, l.subcategory_label].filter(Boolean).join(" › ") || "Other";
    (groups[key] ||= []).push(l);
  }
  return (
    <>
      {Object.entries(groups).map(([title, rows]) => (
        <div key={title} className="mb-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">{title} ({rows.length})</div>
          {rows.map((l) => (
            <div key={l.id} className="flex items-center gap-2 border-b py-2 text-sm">
              <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-stone-100">
                {l.display_image_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img loading="lazy" decoding="async" src={mediaUrl(l.display_image_url, 160)} alt="" className="h-full w-full object-cover" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{l.name}</div>
                <div className="text-xs text-stone-500">
                  {[l.colour, l.finish, `×${Number(l.quantity)}`, l.state === "upgrade" ? `+${formatMoney(l.line_total)}` : l.state === "quote" ? "To be priced" : "Included", l.status_text].filter(Boolean).join(" · ")}
                </div>
              </div>
              {actions?.(l)}
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

/** Every selection in one phase: draft, in review and approved. */
export function PhaseItems({ projectId, phase }: { projectId: number; phase: "sof" | "internal" }) {
  const [lines, setLines] = useState<any[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      apiFetch<any>(`/api/client/projects/${projectId}/cart/`),
      apiFetch<any>(`/api/client/projects/${projectId}/inclusions/`),
    ])
      .then(([cart, inc]) => {
        const tag = (rows: any[] | undefined, status_text: string) => (rows || []).map((l) => ({ ...l, status_text }));
        const draft = cart.phases?.find((p: any) => p.phase === phase);
        const done = inc.phases?.find((p: any) => p.phase === phase);
        setLines([...tag(draft?.lines, "In bag"), ...tag(done?.in_review, "In review"), ...tag(done?.approved, "Approved")]);
      })
      .catch((e) => setError(e.message));
  }, [projectId, phase]);

  if (error) return <p className="mt-3 text-sm text-rose-700">{error}</p>;
  if (!lines) return <p className="mt-3 text-sm text-stone-500">Loading selections…</p>;
  if (!lines.length) return <p className="mt-3 text-sm text-stone-500">No selections in this phase yet.</p>;
  return <div className="mt-3"><SelectionGroups lines={lines} /></div>;
}
