"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, swrFetch, peekCache } from "@/lib/api";
import { projectSlug, STAGE_LABELS, statusTone } from "@/lib/stages";
import type { ProjectSummary } from "@/lib/types";

export default function ClientProjectsPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const path = "/api/client/projects/";
    if (peekCache(path) !== undefined) setLoading(false); // remembered list paints instantly
    swrFetch<ProjectSummary[]>(path, (data) => {
      if (cancelled) return;
      const list = Array.isArray(data) ? data : [];
      setProjects(list);
      setLoading(false);
      // Single project → go straight to tracker
      if (list.length === 1) {
        router.replace(`/client/projects/${projectSlug(list[0].id, list[0].title)}`);
      }
    }).catch((e: any) => {
      if (cancelled) return;
      setError(e.message || "Could not load projects");
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <ClientLuxuryShell>
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <h1 className="font-display text-3xl font-semibold tracking-tight">Your builds</h1>
        <p className="mt-2 text-sm text-stone-500">
          Track tender, selections, approvals, NOC and handover in one place.
        </p>

        {loading && (
          <div className="mt-10 animate-pulse space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-24 rounded-2xl bg-stone-100" />
            ))}
          </div>
        )}

        {error && (
          <div className="mt-8 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800">
            {error}
          </div>
        )}

        {!loading && !error && projects.length === 0 && (
          <div className="mt-10 rounded-2xl border border-dashed border-stone-200 bg-white px-6 py-12 text-center">
            <p className="text-stone-600">No active builds yet.</p>
            <p className="mt-1 text-sm text-stone-400">Your site supervisor will link your project soon.</p>
          </div>
        )}

        <ul className="mt-8 space-y-3">
          {projects.map((p) => (
            <li key={p.id}>
              <Link
                href={`/client/projects/${projectSlug(p.id, p.title)}`}
                className="group flex items-center gap-5 rounded-2xl border border-[var(--rc-border)] bg-white p-5 shadow-rc-sm transition hover:border-[var(--rc-gold)]/40 hover:shadow-rc-md"
              >
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--rc-gold-soft)] font-display text-lg font-semibold text-[var(--rc-gold)]">
                  {Math.round(p.progress_percent || 0)}%
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-[var(--rc-charcoal)] group-hover:text-[var(--rc-gold)]">
                    {p.title}
                  </div>
                  <div className="mt-0.5 truncate text-sm text-stone-500">
                    {p.site_address || p.lot_number || "—"}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
                      {STAGE_LABELS[p.current_stage as keyof typeof STAGE_LABELS] || p.stage_label || p.current_stage}
                    </span>
                    {p.is_bottleneck && (
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                        Action needed
                      </span>
                    )}
                  </div>
                </div>
                <span className="text-stone-300 transition group-hover:text-[var(--rc-gold)]">→</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </ClientLuxuryShell>
  );
}
