"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { SelectionPicker } from "@/components/selections/SelectionPicker";
import { apiFetch, apiFetchCached, cn } from "@/lib/api";
import {
  phaseAccessFromRows,
  phaseAccessState,
  getActiveProjectId,
  pickProject,
  type PhaseAccessRow,
  STAGE_STATUS_LABELS,
  type ApprovalStageLike,
  type StageStatus,
} from "@/lib/stages";
import {
  PHASE_LABELS,
  PHASE_ORDER,
  type ProjectDetail,
  type ProjectSummary,
  type SelectionPhase,
} from "@/lib/types";

const PHASE_BLURB: Record<string, string> = {
  sof:
    "Schedule of finishes including windows, glazing and external selections. Included in tender & contract — no upgrade pricing.",
  internal:
    "Internal products — kitchen, bathroom, flooring, tiles, doors and fittings. Package-priced upgrades apply.",
};

function stagesFromProject(project: ProjectDetail | null): ApprovalStageLike[] {
  if (!project) return [];
  const any = project as any;
  return any.approval_stages || any.stages || any.timeline || [];
}

export default function ClientSelectionPhasePage() {
  const params = useParams<{ phase: string }>();
  const phaseParam = (Array.isArray(params.phase) ? params.phase[0] : params.phase) || "";
  const rawPhase = (phaseParam || "").toLowerCase();
  // windows is not a separate step — fold into SOF
  const normalized =
    rawPhase === "windows" || rawPhase === "window_selection"
      ? "sof"
      : phaseParam;
  const phase = (
    PHASE_ORDER.includes(normalized as SelectionPhase) ? normalized : "sof"
  ) as SelectionPhase;

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [accessRows, setAccessRows] = useState<PhaseAccessRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const fetchFor = (id: number) =>
        Promise.all([
          apiFetch<ProjectDetail>(`/api/client/projects/${id}/?light=1`),
          apiFetch<PhaseAccessRow[] | { results: PhaseAccessRow[] }>(
            `/api/client/projects/${id}/phase-access/`
          ).catch(() => null), // fall back to local rules
        ]);
      // Returning clients: don't wait for the project list before asking for the project
      const pinned = getActiveProjectId();
      const listP = apiFetchCached<ProjectSummary[]>("/api/client/projects/", { ttlMs: 60_000 });
      const early = pinned ? fetchFor(pinned) : null;
      early?.catch(() => {}); // a stale pinned id is handled below

      const chosen = pickProject<ProjectSummary>(await listP);
      if (!chosen) {
        setProject(null);
        return;
      }
      const [detail, rows] = await (early && chosen.id === pinned ? early : fetchFor(chosen.id));
      if (rows) setAccessRows(Array.isArray(rows) ? rows : rows.results || []);
      setProject(detail);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load project");
      setProject(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const stages = stagesFromProject(project);
  const currentStage = project?.current_stage || "onboarding";
  const accessFor = (p: string) =>
    phaseAccessFromRows(p, accessRows, phaseAccessState(p, currentStage, stages));
  const access = accessFor(phase);
  const isSof = (phase as string) === "sof_external";
  const phaseLabel = PHASE_LABELS[phase] || phase;
  const stepIndex = PHASE_ORDER.indexOf(phase);
  const stepPhases = ["sof", "internal"] as SelectionPhase[];

  return (
    <ClientLuxuryShell clientName={project?.client_name} siteAddress={project?.site_address}>
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link href="/client/selections" className="text-sm text-stone-500 transition hover:text-[var(--rc-gold)]">
              ← All selection steps
            </Link>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight sm:text-3xl">{phaseLabel}</h1>
            <p className="mt-1 max-w-xl text-sm text-stone-500">{PHASE_BLURB[phase]}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {stepPhases.map((p, i) => {
              const a = accessFor(p);
              const active = p === phase;
              const cls = cn(
                "rounded-full px-3 py-1.5 text-xs font-semibold transition",
                active
                  ? "bg-[var(--rc-gold)] text-[#1c1917]"
                  : a.accessible
                    ? "bg-white text-stone-600 ring-1 ring-stone-200 hover:ring-[var(--rc-gold)]"
                    : "cursor-not-allowed bg-stone-100 text-stone-400 ring-1 ring-stone-200"
              );
              if (!a.accessible) {
                return (
                  <span key={p} className={cls} title={a.reason}>
                    🔒 {i + 1}. {PHASE_LABELS[p]}
                  </span>
                );
              }
              return (
                <Link key={p} href={`/client/selections/${p}`} className={cls}>
                  {a.locked ? "✓ " : ""}
                  {i + 1}. {PHASE_LABELS[p]}
                </Link>
              );
            })}
          </div>
        </div>

        {isSof && (
          <div className="mb-5 flex gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
            <span>📋</span>
            <div>
              <p className="font-semibold">Included in tender &amp; contract</p>
              <p className="text-sky-800/80">SOF has no upgrade price. Choose finishes only.</p>
            </div>
          </div>
        )}

        {loading ? (
          <div className="h-64 animate-pulse rounded-2xl bg-stone-100" />
        ) : error ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-8 text-center text-rose-800">
            {error}
            <button type="button" onClick={() => setRefreshKey((k) => k + 1)} className="mt-3 block w-full text-sm font-semibold underline">
              Retry
            </button>
          </div>
        ) : !project ? (
          <div className="rounded-2xl border border-dashed border-stone-200 px-5 py-12 text-center text-sm text-stone-500">
            No project on your account yet.
          </div>
        ) : access.blocked ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-6 py-10 text-center shadow-sm">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-2xl">🔒</div>
            <h2 className="font-display text-xl font-semibold text-stone-900">Phase locked</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-stone-600">{access.reason}</p>
            <p className="mt-3 text-xs text-stone-500">
              Staff approve stages on your project. When {PHASE_LABELS[phase]} unlocks, it appears here.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <Link href="/client/selections" className="rounded-xl bg-[var(--rc-charcoal,#1c1917)] px-4 py-2.5 text-sm font-semibold text-white">
                View journey
              </Link>
              {stepIndex > 0 && (
                <Link
                  href={`/client/selections/${stepPhases[Math.max(0, stepIndex - 1)]}`}
                  className="rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700"
                >
                  ← Previous step
                </Link>
              )}
            </div>
          </div>
        ) : (
          <SelectionPicker
            key={`${project.id}-${phase}-${refreshKey}`}
            projectId={project.id}
            phase={phase}
            staffMode={false}
            locked={access.locked}
            canRequestChanges={access.locked}
            onSubmitted={() => setRefreshKey((k) => k + 1)}
          />
        )}

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-6 text-sm">
          <Link href="/client/selections" className="font-medium text-stone-500 hover:text-[var(--rc-gold)]">
            ← Journey overview
          </Link>
          {access.status && (
            <span className="text-xs text-stone-400">
              Stage status:{" "}
              <strong className="text-stone-600">
                {STAGE_STATUS_LABELS[access.status as StageStatus] || access.status}
              </strong>
            </span>
          )}
        </div>
      </div>
    </ClientLuxuryShell>
  );
}