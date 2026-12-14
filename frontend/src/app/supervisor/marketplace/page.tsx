"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, formatMoney } from "@/lib/api";
import {
  SELECTION_PHASES,
  SELECTION_PHASE_META,
  type SelectionPhase,
} from "@/lib/stages";
import type { ProjectSummary } from "@/lib/types";

type Access = { phase: SelectionPhase; state: string; reason?: string };
type Counts = Record<SelectionPhase, { products: number; selected: number }>;

export default function MarketplaceHubPage() {
  const [access, setAccess] = useState<Access[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const list = await apiFetch<ProjectSummary[] | { results: ProjectSummary[] }>(
          "/api/client/projects/"
        );
        const projects = Array.isArray(list) ? list : list.results || [];
        if (!projects.length) {
          setError("No project linked to your account.");
          return;
        }
        const id = projects[0].id;
        let accessRows: Access[] = [];
        // Retry once; if the API still can't answer, FAIL CLOSED: only the first
        // step stays open so Internal / Windows are never unlocked by a timeout.
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            accessRows = await apiFetch<Access[]>(`/api/client/projects/${id}/phase-access/`);
            break;
          } catch (e) {
            if (attempt === 1) {
              console.warn("phase-access unavailable, showing locked steps", e);
              accessRows = SELECTION_PHASES.map((p, i) => ({
                phase: p,
                state: i === 0 ? "open" : "locked",
                reason: i === 0 ? undefined : "Couldn't verify access — please refresh.",
              }));
            }
          }
        }
        const productCounts = await Promise.all(
          SELECTION_PHASES.map(async (p) => {
            try {
              const rows = await apiFetch<any[]>(
                `/api/client/catalog-products/?phase=${p}&project=${id}`
              );
              return Array.isArray(rows) ? rows.length : 0;
            } catch (e) {
              console.error(e);
              return 0;
            }
          })
        );
        let selectedCounts = [0, 0, 0];
        try {
          const sels = await apiFetch<any[]>(`/api/client/projects/${id}/selections/`);
          const arr = Array.isArray(sels) ? sels : [];
          selectedCounts = SELECTION_PHASES.map(
            (p) => arr.filter((s) => (s.phase || "") === p).length
          );
        } catch (e) {
          console.error(e);
        }
        if (cancelled) return;
        setAccess(accessRows);
        setCounts({
          sof: { products: productCounts[0], selected: selectedCounts[0] },
          internal: { products: productCounts[1], selected: selectedCounts[1] },
        });
      } catch (e) {
        console.error(e);
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <ClientLuxuryShell packageTier="luxury">
      <h1 className="mb-2 text-2xl font-semibold text-stone-900">Marketplace</h1>
      <p className="mb-6 text-sm text-stone-500">
        Choose a selection phase. Each marketplace is separate — products stay in their phase.
      </p>

      {loading ? (
        <div className="grid gap-4 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-2xl bg-stone-100" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          {error}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {SELECTION_PHASES.map((p) => {
            const m = SELECTION_PHASE_META[p];
            const a = access.find((x) => x.phase === p);
            const c = counts?.[p];
            const locked = a?.state === "locked";
            return (
              <Link
                key={p}
                href={locked ? "#" : m.route}
                className={`block rounded-2xl border bg-white p-5 shadow-sm transition hover:shadow-md ${
                  locked ? "opacity-60 pointer-events-none" : ""
                }`}
                style={{ borderColor: m.accent + "66" }}
              >
                <div className="text-3xl">{m.icon}</div>
                <h2 className="mt-2 text-lg font-semibold" style={{ color: m.accent }}>
                  {m.label}
                </h2>
                <p className="mt-1 text-xs text-stone-500">{m.blurb}</p>
                <div className="mt-4 flex justify-between text-xs text-stone-600">
                  <span>{c?.products ?? 0} products</span>
                  <span>{c?.selected ?? 0} selected</span>
                </div>
                <div className="mt-2 text-[11px] font-medium uppercase tracking-wide text-stone-400">
                  {locked ? a?.reason || "Locked" : a?.state || "Open"}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </ClientLuxuryShell>
  );
}