"use client";

/**
 * Selection Integrity (M11) — stale drafts, non-priced lines with price,
 * UNAVAILABLE items still on carts, free-text awaiting review.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, formatMoney, cn, apiFetchAll } from "@/lib/api";
import { PHASE_LABELS, normalizePhase, phasePricingMode } from "@/lib/stages";

type Line = {
  id: number;
  project: number;
  project_title?: string;
  name: string;
  phase?: string;
  unit_price?: number | null;
  price_state?: string;
  price_source?: string;
  package_code?: string;
  is_approved?: boolean;
  is_custom_item?: boolean;
  catalog_product?: number | null;
};

type Bucket = {
  key: string;
  title: string;
  blurb: string;
  tone: string;
  lines: Line[];
};

export default function SelectionIntegrityPage() {
  const [lines, setLines] = useState<Line[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      // Prefer office integrity endpoint when present; fall back to projects + selections scan
      try {
        const rep = await apiFetch<any>("/api/office/reports/?kind=selection_integrity");
        if (rep?.lines) {
          setLines(rep.lines);
          return;
        }
      } catch {
        /* fall through */
      }
      const projects = await apiFetchAll<any>("/api/supervisor/projects/");
      const list = Array.isArray(projects) ? projects : projects?.results || [];
      const all: Line[] = [];
      for (const pr of list.slice(0, 40)) {
        try {
          const sels = await apiFetch<any>(`/api/supervisor/projects/${pr.id}/selections/`);
          const rows = Array.isArray(sels) ? sels : sels?.results || sels?.items || [];
          for (const r of rows) {
            all.push({
              id: r.id,
              project: pr.id,
              project_title: pr.title || pr.name || `Project ${pr.id}`,
              name: r.name,
              phase: r.phase,
              unit_price: r.unit_price,
              price_state: r.price_state,
              price_source: r.price_source,
              package_code: r.package_code,
              is_approved: r.is_approved,
              is_custom_item: r.is_custom_item,
              catalog_product: r.catalog_product,
            });
          }
        } catch {
          /* skip project */
        }
      }
      setLines(all);
    } catch (e: any) {
      setError(e?.message || "Could not load integrity data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const buckets: Bucket[] = useMemo(() => {
    const nonPricedPriced: Line[] = [];
    const custom: Line[] = [];
    const zeroState: Line[] = [];
    const draftPriced: Line[] = [];
    for (const l of lines) {
      const phase = normalizePhase(l.phase || "internal");
      const mode = phasePricingMode(phase);
      if (l.is_custom_item) custom.push(l);
      if (mode === "none" && Number(l.unit_price || 0) > 0) nonPricedPriced.push(l);
      if (!l.price_state && l.catalog_product) zeroState.push(l);
      if (!l.is_approved && Number(l.unit_price || 0) > 0) draftPriced.push(l);
    }
    return [
      {
        key: "legacy_nonpriced",
        title: "Priced lines on non-priced phases (SOF)",
        blurb: "These should be $0 — SOF is specification only.",
        tone: "border-amber-200 bg-amber-50",
        lines: nonPricedPriced,
      },
      {
        key: "custom",
        title: "Free-text items awaiting review",
        blurb: "Quote-required lines not driven by the package matrix.",
        tone: "border-sky-200 bg-sky-50",
        lines: custom,
      },
      {
        key: "no_snapshot",
        title: "Lines without price snapshot",
        blurb: "Created before server-authoritative pricing — reprice drafts.",
        tone: "border-violet-200 bg-violet-50",
        lines: zeroState,
      },
      {
        key: "draft_upgrades",
        title: "Draft upgrade lines",
        blurb: "Unapproved selections that will feed the variation when submitted.",
        tone: "border-stone-200 bg-white",
        lines: draftPriced,
      },
    ];
  }, [lines]);

  async function repriceDrafts() {
    setBusy(true);
    setMsg("");
    try {
      await apiFetch("/api/office/reports/", {
        method: "POST",
        body: JSON.stringify({ action: "reprice_drafts" }),
      });
      setMsg("Reprice requested. Refreshing…");
      await load();
    } catch (e: any) {
      setMsg(e?.message || "Reprice endpoint not available yet — use project reopen + client re-save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <OfficeShell
      title="Selection Integrity"
      subtitle="Find stale prices, non-priced phase charges, and free-text lines"
      actions={
        <button
          type="button"
          disabled={busy}
          onClick={repriceDrafts}
          className="rounded-lg bg-stone-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? "Working…" : "Reprice drafts"}
        </button>
      }
    >
      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {msg && (
        <div className="mb-4 rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700">
          {msg}
        </div>
      )}
      {loading ? (
        <p className="text-sm text-stone-500">Scanning projects…</p>
      ) : (
        <div className="space-y-6">
          {buckets.map((b) => (
            <section key={b.key} className={cn("rounded-xl border p-4", b.tone)}>
              <div className="flex items-baseline justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-stone-900">{b.title}</h2>
                  <p className="text-xs text-stone-600">{b.blurb}</p>
                </div>
                <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-xs font-bold text-stone-700">
                  {b.lines.length}
                </span>
              </div>
              {b.lines.length === 0 ? (
                <p className="mt-3 text-sm text-stone-500">None found.</p>
              ) : (
                <ul className="mt-3 divide-y divide-stone-200/80">
                  {b.lines.slice(0, 50).map((l) => (
                    <li key={`${b.key}-${l.id}`} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                      <span className="font-medium text-stone-900">{l.name}</span>
                      <span className="text-xs text-stone-500">
                        {l.project_title || `Project #${l.project}`} ·{" "}
                        {PHASE_LABELS[normalizePhase(l.phase || "")] || l.phase || "—"}
                      </span>
                      <span className="ml-auto font-mono text-xs">
                        {l.unit_price != null ? formatMoney(Number(l.unit_price)) : "—"}
                      </span>
                      {l.price_state && (
                        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold uppercase text-stone-600">
                          {l.price_state}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </OfficeShell>
  );
}
