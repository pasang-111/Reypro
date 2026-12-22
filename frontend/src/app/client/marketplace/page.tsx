"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, apiFetchCached } from "@/lib/api";
import {
  SELECTION_PHASES,
  SELECTION_PHASE_META,
  type SelectionPhase,
  getActiveProjectId,
  pickProject,
} from "@/lib/stages";
import type { ProjectSummary } from "@/lib/types";

type Access = { phase: SelectionPhase; state: string; reason?: string };
type Counts = Record<SelectionPhase, { products: number; selected: number }>;

const COPY: Record<SelectionPhase, { title: string; text: string }> = {
  sof: { title: "Exterior", text: "Cladding, roof, windows, glazing and your front entry." },
  internal: { title: "Interior", text: "Kitchen, bathrooms, flooring and fittings. Upgrades show their price." },
};

export default function MarketplaceHubPage() {
  const [access, setAccess] = useState<Access[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const fetchFor = (id: number) => {
      const accessP = apiFetch<Access[]>(`/api/client/projects/${id}/phase-access/`).catch(() =>
        SELECTION_PHASES.map((ph) => ({ phase: ph, state: "open" }))
      );
      // The counts only decorate the cards, so the page never waits for them
      const countsP = apiFetch<Counts>(`/api/client/catalog-counts/?project=${id}`).catch(() => null);
      return { accessP, countsP };
    };
    (async () => {
      setError(null);
      try {
        const pinned = getActiveProjectId();
        const listP = apiFetchCached<ProjectSummary[] | { results: ProjectSummary[] }>(
          "/api/client/projects/",
          { ttlMs: 60_000 }
        );
        const early = pinned ? fetchFor(pinned) : null;

        const list = await listP;
        const projects = Array.isArray(list) ? list : list.results || [];
        if (!projects.length) {
          if (!cancelled) setError("No project linked to your account.");
          return;
        }
        const id = (pickProject(projects) || projects[0]).id;
        const { accessP, countsP } = early && id === pinned ? early : fetchFor(id);

        countsP.then((c) => {
          if (!cancelled && c) setCounts(c);
        });
        const rows = await accessP;
        if (!cancelled) setAccess(rows);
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
      <h1 className="font-display text-3xl font-extrabold text-stone-900">Marketplace</h1>
      <p className="mb-8 text-sm text-stone-500">Choose the finishes and fittings for your home.</p>

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-2xl bg-stone-100" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">{error}</div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {SELECTION_PHASES.map((p) => {
            const a = access.find((x) => x.phase === p);
            const c = counts?.[p];
            const locked = a?.state === "locked";
            const body = (
              <>
                <h2 className="font-display text-2xl font-bold text-stone-900">{COPY[p].title}</h2>
                <p className="mt-1 text-sm text-stone-600">{COPY[p].text}</p>
                <p className="mt-6 text-sm text-stone-500">
                  {c ? `${c.selected} chosen, ${c.products} products to browse` : "\u00a0"}
                </p>
                <p className={`mt-3 text-sm font-bold ${locked ? "text-stone-500" : "text-emerald-700"}`}>
                  {locked ? a?.reason || "Opens after the previous stage is approved" : c?.selected ? "Continue choosing ›" : "Start choosing ›"}
                </p>
              </>
            );
            const box = "block rounded-2xl border border-stone-200 p-6";
            return locked ? (
              <div key={p} className={`${box} bg-stone-50`}>{body}</div>
            ) : (
              <Link key={p} href={SELECTION_PHASE_META[p].route} className={`${box} bg-white transition hover:border-stone-900`}>
                {body}
              </Link>
            );
          })}
        </div>
      )}
    </ClientLuxuryShell>
  );
}
