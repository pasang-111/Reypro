"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { ProgressRing } from "@/components/ProgressTimeline";
import { DocumentVault } from "@/components/DocumentVault";
import { apiFetch, formatMoney, cn, swrFetch, peekCache } from "@/lib/api";
import {
  STAGE_ORDER,
  STAGE_LABELS,
  STAGE_STATUS_LABELS,
  parseProjectSlug,
  projectSlug,
  statusTone,
  stageIndex,
  openPhasesForStage,
} from "@/lib/stages";
import { resolveProgressPercent } from "@/lib/workflow";
import type {
  ProjectDetail,
  ApprovalStage,
  ProjectDocument,
  StageUpdate,
} from "@/lib/types";
import { PHASE_LABELS, type SelectionPhase } from "@/lib/types";

export default function ClientProjectTrackerPage() {
  const params = useParams<{ slug: string }>();
  const slug = Array.isArray(params.slug) ? params.slug[0] : params.slug;
  const projectId = parseProjectSlug(slug || "");

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!projectId) {
      setError("Invalid project");
      setLoading(false);
      return;
    }
    const path = `/api/client/projects/${projectId}/`;
    if (!peekCache(path, "client")) setLoading(true);
    setError("");
    try {
      await swrFetch<ProjectDetail>(path, (data) => {
        setProject(data);
        setLoading(false);
      }, { role: "client" });
    } catch (e: any) {
      setError(e.message || "Could not load project");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const stagesByKey = useMemo(() => {
    const map = new Map<string, ApprovalStage>();
    (project?.approval_stages || []).forEach((s) => map.set(s.stage_key, s));
    return map;
  }, [project]);

  const currentIdx = stageIndex(project?.current_stage || "onboarding");
  const openPhases = openPhasesForStage(
    project?.current_stage || "onboarding",
    (project as any)?.approval_stages || (project as any)?.stages
  );

  const recentUpdates = useMemo(() => {
    const list = [...(project?.stage_updates || [])];
    list.sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
    return list.slice(0, 5);
  }, [project]);

  const docs = project?.documents || [];

  if (loading) {
    return (
      <ClientLuxuryShell>
        <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6">
          <div className="h-8 w-48 animate-pulse rounded-lg bg-stone-100" />
          <div className="mt-8 h-40 animate-pulse rounded-3xl bg-stone-100" />
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-stone-100" />
            ))}
          </div>
        </div>
      </ClientLuxuryShell>
    );
  }

  if (error || !project) {
    return (
      <ClientLuxuryShell>
        <div className="mx-auto max-w-lg px-4 py-20 text-center">
          <p className="text-rose-700">{error || "Project not found"}</p>
          <Link href="/client/projects" className="mt-4 inline-block text-sm text-[var(--rc-gold)] underline">
            Back to builds
          </Link>
        </div>
      </ClientLuxuryShell>
    );
  }

  const baseSlug = projectSlug(project.id, project.title);

  return (
    <ClientLuxuryShell clientName={project.client_name} siteAddress={project.site_address}>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        {/* Header */}
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-[var(--rc-gold)]">
              Project tracker
            </p>
            <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight text-[var(--rc-charcoal)]">
              {project.title}
            </h1>
            <p className="mt-1.5 text-sm text-stone-500">
              {[project.lot_number, project.site_address].filter(Boolean).join(" · ") || "—"}
            </p>
          </div>
          <div className="flex items-center gap-4 rounded-2xl border border-[var(--rc-border)] bg-white px-5 py-4 shadow-rc-sm">
            <ProgressRing percent={resolveProgressPercent(project)} size={64} />
            <div>
              <div className="text-xs text-stone-500">Overall progress</div>
              <div className="font-semibold text-[var(--rc-charcoal)]">
                {STAGE_LABELS[project.current_stage as keyof typeof STAGE_LABELS] ||
                  project.stage_label ||
                  project.current_stage}
              </div>
            </div>
          </div>
        </div>

        {project.is_bottleneck && (
          <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
            <span className="font-semibold">Action needed.</span>{" "}
            {project.bottleneck_reason || "Your supervisor is waiting on a step from you."}
          </div>
        )}

        {/* Pipeline */}
        <section className="mt-10">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold">Build pipeline</h2>
            <span className="text-xs text-stone-400">
              {currentIdx + 1} of {STAGE_ORDER.length} stages
            </span>
          </div>

          <ol className="relative space-y-0">
            {STAGE_ORDER.map((key, i) => {
              const st = stagesByKey.get(key);
              const status = (st?.status || "pending") as string;
              const isCurrent = key === project.current_stage;
              const isDone =
                status === "approved" ||
                status === "overridden" ||
                i < currentIdx;
              const isUpcoming = i > currentIdx && !isDone;

              return (
                <li key={key} className="relative flex gap-4 pb-6 last:pb-0">
                  {i < STAGE_ORDER.length - 1 && (
                    <span
                      className={cn(
                        "absolute left-[15px] top-8 h-[calc(100%-8px)] w-px",
                        isDone ? "bg-emerald-300" : "bg-stone-200"
                      )}
                    />
                  )}
                  <div
                    className={cn(
                      "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold",
                      isDone && "border-emerald-500 bg-emerald-500 text-white",
                      isCurrent && !isDone && "border-[var(--rc-gold)] bg-[var(--rc-gold)] text-white",
                      isUpcoming && "border-stone-200 bg-white text-stone-400"
                    )}
                  >
                    {isDone ? "✓" : i + 1}
                  </div>
                  <Link
                    href={`/client/projects/${baseSlug}/stages/${key}`}
                    className={cn(
                      "min-w-0 flex-1 rounded-2xl border px-4 py-3 transition",
                      isCurrent
                        ? "border-[var(--rc-gold)]/40 bg-[var(--rc-gold-soft)]/40 shadow-rc-sm"
                        : "border-[var(--rc-border)] bg-white hover:border-[var(--rc-gold)]/30"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[var(--rc-charcoal)]">
                        {STAGE_LABELS[key]}
                      </span>
                      <span
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                          statusTone(status)
                        )}
                      >
                        {STAGE_STATUS_LABELS[status as keyof typeof STAGE_STATUS_LABELS] || status}
                      </span>
                    </div>
                    {st?.feedback && isCurrent && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-stone-500">{st.feedback}</p>
                    )}
                    <p className="mt-1 text-[11px] text-stone-400">View details, documents & selections →</p>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Open selection phases */}
        {openPhases.length > 0 && (
          <section className="mt-10">
            <h2 className="font-display text-lg font-semibold">Open for selection</h2>
            <p className="mt-1 text-sm text-stone-500">
              You can browse and confirm products in these phases right now.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {openPhases.map((phase) => (
                <Link
                  key={phase}
                  href={`/client/marketplace?phase=${phase}`}
                  className="rounded-full border border-[var(--rc-gold)]/30 bg-[var(--rc-gold-soft)] px-4 py-2 text-sm font-medium text-[var(--rc-charcoal)] transition hover:bg-[var(--rc-gold)] hover:text-white"
                >
                  {PHASE_LABELS[phase as SelectionPhase] || phase}
                </Link>
              ))}
            </div>
          </section>
        )}

        <div className="mt-10 grid gap-6 lg:grid-cols-2">
          {/* Recent updates */}
          <section className="rounded-2xl border border-[var(--rc-border)] bg-white p-5 shadow-rc-sm">
            <h2 className="font-display text-base font-semibold">Latest updates</h2>
            {recentUpdates.length === 0 ? (
              <p className="mt-4 text-sm text-stone-400">No updates shared with you yet.</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {recentUpdates.map((u: StageUpdate) => (
                  <li key={u.id} className="border-t border-stone-100 pt-3 first:border-0 first:pt-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--rc-gold)]">
                        {STAGE_LABELS[u.stage_key as keyof typeof STAGE_LABELS] || u.stage_key}
                      </span>
                      <span className="text-[11px] text-stone-400">
                        {u.created_at ? new Date(u.created_at).toLocaleDateString() : ""}
                      </span>
                    </div>
                    {u.title && <div className="mt-0.5 text-sm font-medium">{u.title}</div>}
                    <p className="mt-0.5 line-clamp-2 text-sm text-stone-600">{u.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Documents — organised by phase, PDFs open inline */}
        <div className="mt-8">
          <DocumentVault mode="client" projectId={project.id} canUpload={false} canDelete={false} title="Your documents" />
        </div>

        {/* Contract value */}
        {project.contract_value != null && (
          <p className="mt-8 text-center text-sm text-stone-400">
            Contract value {formatMoney(project.contract_value)}
          </p>
        )}
      </div>
    </ClientLuxuryShell>
  );
}
