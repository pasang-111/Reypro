"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, apiFetchCached, apiBlob, formatMoney, cn, peekCache, storeCache } from "@/lib/api";
import { BlobPdfModal } from "@/components/DocumentVault";
import { SelectionDetailList } from "@/components/client/SelectionDetailList";
import {
  phaseAccessFromRows,
  phaseAccessState,
  getActiveProjectId,
  pickProject,
  type PhaseAccessRow,
  STAGE_LABELS,
  type ApprovalStageLike,
  type ProjectStageKey,
} from "@/lib/stages";
import {
  PHASE_LABELS,
  PHASE_ORDER,
  type ProjectDetail,
  type ProjectSummary,
  type SelectionItem,
  type SelectionPhase,
} from "@/lib/types";

const STEPS: {
  phase: SelectionPhase;
  title: string;
  blurb: string;
  icon: string;
}[] = [
  {
    phase: "sof",
    title: "SOF",
    blurb:
      "Schedule of finishes including windows and external selections. Included in tender — no upgrade price. Finish this step first.",
    icon: "📋",
  },
  {
    phase: "internal",
    title: "Internal",
    blurb:
      "Kitchen, bathroom, flooring, tiles and fittings. Package upgrades apply. Unlocks only after SOF is approved.",
    icon: "🛋️",
  },
];

function stagesFrom(project: ProjectDetail | null): ApprovalStageLike[] {
  if (!project) return [];
  const any = project as any;
  return any.approval_stages || any.stages || any.timeline || [];
}

type StepState = "done" | "current" | "locked";

export default function ClientSelectionsOverviewPage() {
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [items, setItems] = useState<SelectionItem[]>([]);
  const [accessRows, setAccessRows] = useState<PhaseAccessRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [shake, setShake] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<Blob | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pinned = getActiveProjectId();

        // Instant paint from SWR memory/session cache
        if (pinned) {
          const cachedDetail = peekCache<ProjectDetail>(`/api/client/projects/${pinned}/`);
          const cachedAccess = peekCache<PhaseAccessRow[] | { results: PhaseAccessRow[] }>(
            `/api/client/projects/${pinned}/phase-access/`
          );
          const cachedSels = peekCache<any>(`/api/client/projects/${pinned}/selections/`);
          if (cachedDetail && !cancelled) {
            setProject(cachedDetail);
            const sel =
              cachedDetail.selection_items ||
              (Array.isArray(cachedSels) ? cachedSels : cachedSels?.results || cachedSels?.items || []);
            if (sel?.length) setItems(sel);
            setLoading(false);
          }
          if (cachedAccess && !cancelled) {
            setAccessRows(Array.isArray(cachedAccess) ? cachedAccess : cachedAccess?.results || []);
          }
        }

        // Parallel bootstrap — list + detail/access/selections for pinned id
        const listP = apiFetchCached<ProjectSummary[] | { results: ProjectSummary[] }>(
          "/api/client/projects/",
          { ttlMs: 60_000 }
        );
        const detailEarlyP = pinned
          ? apiFetch<ProjectDetail>(`/api/client/projects/${pinned}/`).catch(() => null)
          : Promise.resolve(null);
        const accessEarlyP = pinned
          ? apiFetch<PhaseAccessRow[] | { results: PhaseAccessRow[] }>(
              `/api/client/projects/${pinned}/phase-access/`
            ).catch(() => null)
          : Promise.resolve(null);
        const selsEarlyP = pinned
          ? apiFetch<any>(`/api/client/projects/${pinned}/selections/`).catch(() => null)
          : Promise.resolve(null);

        const [listRaw, detailEarly, accessEarly, selsEarly] = await Promise.all([
          listP,
          detailEarlyP,
          accessEarlyP,
          selsEarlyP,
        ]);
        if (cancelled) return;

        const list = Array.isArray(listRaw) ? listRaw : (listRaw as any)?.results || [];
        if (!list?.length) {
          setLoading(false);
          return;
        }
        const chosenProject = pickProject(list)!;
        const pid = chosenProject.id;

        const needRefetch = !pinned || pinned !== pid;
        const [detail, accessRaw, selsRaw] = needRefetch
          ? await Promise.all([
              apiFetch<ProjectDetail>(`/api/client/projects/${pid}/`),
              apiFetch<PhaseAccessRow[] | { results: PhaseAccessRow[] }>(
                `/api/client/projects/${pid}/phase-access/`
              ).catch(() => null),
              apiFetch<any>(`/api/client/projects/${pid}/selections/`).catch(() => null),
            ])
          : [
              detailEarly || (await apiFetch<ProjectDetail>(`/api/client/projects/${pid}/`)),
              accessEarly,
              selsEarly,
            ];

        if (cancelled) return;
        setProject(detail);
        storeCache(`/api/client/projects/${pid}/`, "client", detail);

        if (accessRaw) {
          const rows = Array.isArray(accessRaw) ? accessRaw : accessRaw?.results || [];
          setAccessRows(rows);
          storeCache(`/api/client/projects/${pid}/phase-access/`, "client", accessRaw);
        }

        let sel = detail.selection_items || [];
        if (!sel.length && selsRaw) {
          sel = Array.isArray(selsRaw) ? selsRaw : selsRaw?.results || selsRaw?.items || [];
        }
        if (selsRaw) storeCache(`/api/client/projects/${pid}/selections/`, "client", selsRaw);
        setItems(sel);
      } catch {
        /* empty */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const stages = stagesFrom(project);
  const currentStage = project?.current_stage || "onboarding";

  const stepMeta = useMemo(() => {
    return STEPS.map((step) => {
      const access = phaseAccessFromRows(
        step.phase,
        accessRows,
        phaseAccessState(step.phase, currentStage, stages)
      );
      // blocked = closed until the previous step is approved; locked = approved (read-only)
      let state: StepState;
      if (access.blocked) state = "locked";
      else if (access.locked) state = "done";
      else state = "current";
      return { ...step, access, state };
    });
  }, [currentStage, stages, accessRows]);

  /** Force one step: first non-done becomes the focus */
  const focusIndex = useMemo(() => {
    const i = stepMeta.findIndex((s) => s.state === "current");
    if (i >= 0) return i;
    const allDone = stepMeta.every((s) => s.state === "done");
    if (allDone) return stepMeta.length - 1;
    return stepMeta.findIndex((s) => s.state === "locked") >= 0
      ? stepMeta.findIndex((s) => s.state !== "done")
      : 0;
  }, [stepMeta]);

  const focus = stepMeta[focusIndex] || stepMeta[0];

  const counts = useMemo(() => {
    const map: Record<string, { total: number; approved: number; spend: number }> =
      {};
    for (const p of PHASE_ORDER) map[p] = { total: 0, approved: 0, spend: 0 };
    for (const item of items) {
      const phase = item.phase || "other";
      if (!map[phase]) map[phase] = { total: 0, approved: 0, spend: 0 };
      map[phase].total += 1;
      if (item.is_approved) map[phase].approved += 1;
      const isSof = phase === "sof" || (phase as string) === "sof_external";
      if (!isSof && item.unit_price != null) {
        map[phase].spend +=
          Number(item.unit_price) * Number(item.quantity || 1);
      }
    }
    return map;
  }, [items]);

  const focusCounts = counts[focus?.phase || ""] || {
    total: 0,
    approved: 0,
    spend: 0,
  };
  const isSof =
    focus?.phase === "sof" || (focus?.phase as string) === "sof_external";

  function onLockedTap() {
    setShake(true);
    window.setTimeout(() => setShake(false), 450);
  }

  const allDone = stepMeta.every((s) => s.state === "done");
  const doneCount = stepMeta.filter((s) => s.state === "done").length;

  return (
    <ClientLuxuryShell
      clientName={project?.client_name}
      siteAddress={project?.site_address}
    >
      <div className="mx-auto max-w-lg">
        {/* Header */}
        <div className="text-center">
          <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--rc-gold)]">
            Selection journey
          </p>
          <h1 className="mt-1 font-display text-3xl font-extrabold tracking-tight text-[var(--rc-ink)]">
            One step at a time
          </h1>
          <p className="mx-auto mt-2 max-w-sm text-sm font-medium text-[var(--rc-muted)]">
            Complete and get approval for the current step. The next stays locked
            until staff approve.
          </p>
          {project && (
            <p className="mt-2 text-xs font-medium text-[var(--rc-muted-2)]">
              Build stage:{" "}
              <span className="font-bold text-[var(--rc-text)]">
                {STAGE_LABELS[currentStage as ProjectStageKey] || currentStage}
              </span>
            </p>
          )}
          {project && (
            <button
              type="button"
              disabled={pdfBusy}
              className="mt-3 inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-4 py-1.5 text-xs font-semibold text-stone-700 shadow-sm transition hover:bg-stone-50 disabled:opacity-60"
              onClick={async () => {
                setPdfBusy(true);
                try {
                  const { blob } = await apiBlob(`/api/client/projects/${project.id}/selections-pdf/?mode=by_phase&inline=1`);
                  setPdfPreview(blob);
                } catch (e) {
                  alert(e instanceof Error ? e.message : "PDF download failed");
                } finally {
                  setPdfBusy(false);
                }
              }}
            >
              {pdfBusy && <span className="h-3 w-3 animate-spin rounded-full border-2 border-stone-300 border-t-stone-700" />}
              View selection PDF
            </button>
          )}
        </div>

        {loading ? (
          <div className="mt-10 space-y-4">
            <div className="mx-auto h-16 w-full max-w-xs animate-pulse rounded-full bg-stone-100" />
            <div className="h-56 animate-pulse rounded-[1.75rem] bg-stone-100" />
          </div>
        ) : (
          <>
            {/* Compact path rail — not a long vertical list */}
            <div className="mt-8 flex items-center justify-center gap-0 px-2">
              {stepMeta.map((s, i) => (
                <div key={s.phase} className="flex items-center">
                  <button
                    type="button"
                    onClick={() => {
                      if (s.state === "locked") onLockedTap();
                    }}
                    className={cn(
                      "flex flex-col items-center gap-1.5",
                      s.state === "locked" && "cursor-not-allowed"
                    )}
                    aria-label={`${s.title} — ${s.state}`}
                  >
                    <div
                      className={cn(
                        "rc-path-node text-lg",
                        s.state === "done" && "completed",
                        s.state === "current" && "current",
                        s.state === "locked" && "locked",
                        shake && s.state === "locked" && "animate-lock-shake"
                      )}
                    >
                      {s.state === "done"
                        ? "✓"
                        : s.state === "locked"
                        ? "🔒"
                        : s.icon}
                    </div>
                    <span
                      className={cn(
                        "max-w-[4.5rem] text-center text-[10px] font-extrabold leading-tight",
                        s.state === "done" && "text-[var(--rc-green-dark)]",
                        s.state === "current" && "text-amber-700",
                        s.state === "locked" && "text-[var(--rc-muted-2)]"
                      )}
                    >
                      {s.title}
                    </span>
                  </button>
                  {i < stepMeta.length - 1 && (
                    <div
                      className={cn(
                        "mx-2 h-1.5 w-10 rounded-full sm:w-14",
                        stepMeta[i].state === "done"
                          ? "bg-[var(--rc-green)]"
                          : "bg-[var(--rc-border)]"
                      )}
                    />
                  )}
                </div>
              ))}
            </div>

            <p className="mt-3 text-center text-xs font-bold text-[var(--rc-muted)]">
              {allDone
                ? "All steps approved"
                : `${doneCount} of ${stepMeta.length} approved · next is locked until staff sign off`}
            </p>

            {/* Single focused step card — force one */}
            {focus && (
              <div
                className={cn(
                  "mt-8 overflow-hidden rounded-[1.75rem] border-2 bg-white shadow-[0_6px_0_0_#e7e5e4] animate-scale-in",
                  focus.state === "current" && "border-[var(--rc-gold)]",
                  focus.state === "done" && "border-[var(--rc-green)]",
                  focus.state === "locked" && "border-[var(--rc-border)] opacity-95"
                )}
              >
                <div
                  className={cn(
                    "px-6 py-4",
                    focus.state === "current" && "bg-[var(--rc-gold-soft)]",
                    focus.state === "done" && "bg-[var(--rc-green-soft)]",
                    focus.state === "locked" && "bg-[var(--rc-surface-3)]"
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={cn(
                        "flex h-14 w-14 items-center justify-center rounded-2xl text-2xl border-4",
                        focus.state === "done" &&
                          "border-[var(--rc-green-dark)] bg-[var(--rc-green)] text-white shadow-[0_3px_0_0_var(--rc-green-dark)]",
                        focus.state === "current" &&
                          "border-amber-500 bg-[var(--rc-yellow)] shadow-[0_3px_0_0_#e6a800] animate-pulse-green",
                        focus.state === "locked" &&
                          "border-slate-300 bg-slate-200 text-slate-400 shadow-[0_3px_0_0_#cbd5e1]"
                      )}
                    >
                      {focus.state === "done"
                        ? "✓"
                        : focus.state === "locked"
                        ? "🔒"
                        : focus.icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-display text-xl font-extrabold text-[var(--rc-ink)]">
                          {focus.title}
                        </h2>
                        {focus.state === "current" && (
                          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-amber-800">
                            Your turn
                          </span>
                        )}
                        {focus.state === "done" && (
                          <span className="rounded-full bg-[var(--rc-green-soft)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-[var(--rc-green-dark)]">
                            Approved
                          </span>
                        )}
                        {focus.state === "locked" && (
                          <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-slate-600">
                            Locked
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs font-bold text-[var(--rc-muted)]">
                        Step {focusIndex + 1} of {stepMeta.length}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="px-6 py-5">
                  <p className="text-sm font-medium leading-relaxed text-[var(--rc-muted)]">
                    {focus.blurb}
                  </p>

                  {focus.state === "locked" && focus.access.reason && (
                    <div className="mt-4 rounded-2xl border-2 border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">
                      🔒 {focus.access.reason}
                    </div>
                  )}

                  {focusCounts.total > 0 && (
                    <p className="mt-4 text-xs font-bold text-[var(--rc-muted-2)]">
                      {focusCounts.total} item
                      {focusCounts.total === 1 ? "" : "s"}
                      {focusCounts.approved
                        ? ` · ${focusCounts.approved} approved`
                        : ""}
                      {!isSof && focusCounts.spend > 0
                        ? ` · ${formatMoney(focusCounts.spend)} upgrades`
                        : ""}
                      {isSof ? " · Included in tender" : ""}
                    </p>
                  )}

                  <div className="mt-6">
                    {focus.state === "current" && (
                      <Link
                        href={`/client/marketplace?phase=${focus.phase}&project=${project?.id ?? ""}`}
                        className="rc-btn rc-btn-primary flex w-full text-base"
                      >
                        Start {focus.title} →
                      </Link>
                    )}
                    {focus.state === "done" && (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Link
                          href={`/client/selections/${focus.phase}`}
                          className="rc-btn rc-btn-outline flex-1 text-sm"
                        >
                          View / request changes
                        </Link>
                        {!allDone && (
                          <span className="flex flex-1 items-center justify-center rounded-2xl bg-[var(--rc-green-soft)] px-4 py-3 text-center text-xs font-extrabold text-[var(--rc-green-dark)]">
                            Waiting for next unlock after approval
                          </span>
                        )}
                      </div>
                    )}
                    {focus.state === "locked" && (
                      <button
                        type="button"
                        onClick={onLockedTap}
                        className={cn(
                          "rc-btn flex w-full cursor-not-allowed border-2 border-slate-200 bg-slate-100 text-slate-500 shadow-none",
                          shake && "animate-lock-shake"
                        )}
                      >
                        🔒 Complete previous step first
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Mini legend for the other steps — no long scroll list */}
            <div className="mt-6 grid grid-cols-3 gap-2">
              {stepMeta.map((s, i) => (
                <div
                  key={s.phase}
                  className={cn(
                    "rounded-2xl border-2 px-2 py-3 text-center",
                    i === focusIndex
                      ? "border-[var(--rc-gold)] bg-[var(--rc-gold-soft)]"
                      : "border-[var(--rc-border)] bg-white"
                  )}
                >
                  <div className="text-lg">
                    {s.state === "done" ? "✅" : s.state === "current" ? s.icon : "🔒"}
                  </div>
                  <div className="mt-1 text-[10px] font-extrabold text-[var(--rc-ink)]">
                    {s.title}
                  </div>
                  <div className="text-[9px] font-bold uppercase tracking-wide text-[var(--rc-muted-2)]">
                    {s.state === "done"
                      ? "Done"
                      : s.state === "current"
                      ? "Active"
                      : "Locked"}
                  </div>
                </div>
              ))}
            </div>

          </>
        )}
      </div>

      {/* Full product selection detail (wider than the step journey above) */}
      {!loading && items.length > 0 && (
        <div className="mx-auto max-w-3xl pb-10">
          <SelectionDetailList items={items} />
        </div>
      )}
      {pdfPreview && project && (
        <BlobPdfModal
          blob={pdfPreview}
          title="My selection schedule"
          filename={`my_selections_${project.id}.pdf`}
          onClose={() => setPdfPreview(null)}
        />
      )}
    </ClientLuxuryShell>
  );
}
