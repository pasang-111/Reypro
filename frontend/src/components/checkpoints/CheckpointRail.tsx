"use client";

/**
 * CheckpointRail — Uber-style live progress for build pipeline.
 * Used by client tracker, supervisor CRM, and admin project views.
 */

import { useMemo } from "react";
import {
  STAGE_LABELS,
  STAGE_ORDER,
  STAGE_STATUS_LABELS,
  stageIndex,
  type ProjectStageKey,
  type StageStatus,
} from "@/lib/stages";
import { cn } from "@/lib/api";
import { stageLabel, type StageGate } from "@/lib/workflow";

export type Checkpoint = {
  key: string;
  label?: string;
  status: StageStatus | string;
  feedback?: string;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  eta?: string | null;
  selection_count?: number;
  approved_count?: number;
  doc_count?: number;
};

const STATUS_META: Record<
  string,
  { dot: string; ring: string; pill: string; label: string; icon: string }
> = {
  approved: {
    dot: "bg-emerald-500",
    ring: "ring-emerald-400",
    pill: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    label: "Approved",
    icon: "✓",
  },
  overridden: {
    dot: "bg-emerald-500",
    ring: "ring-emerald-400",
    pill: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    label: "Advanced",
    icon: "✓",
  },
  submitted: {
    dot: "bg-amber-400",
    ring: "ring-amber-300",
    pill: "bg-amber-50 text-amber-900 ring-amber-200",
    label: "Submitted",
    icon: "↑",
  },
  under_review: {
    dot: "bg-sky-500 animate-pulse",
    ring: "ring-sky-300",
    pill: "bg-sky-50 text-sky-900 ring-sky-200",
    label: "Under review",
    icon: "◉",
  },
  revision_requested: {
    dot: "bg-rose-500",
    ring: "ring-rose-300",
    pill: "bg-rose-50 text-rose-800 ring-rose-200",
    label: "Needs revision",
    icon: "!",
  },
  pending: {
    dot: "bg-stone-300",
    ring: "ring-stone-200",
    pill: "bg-stone-50 text-stone-600 ring-stone-200",
    label: "Pending",
    icon: "○",
  },
};

function metaFor(status: string) {
  return STATUS_META[status] || STATUS_META.pending;
}

export function CheckpointRail({
  checkpoints,
  currentStage,
  progressPercent = 0,
  orientation = "vertical",
  onSelect,
  compact = false,
  showActions = false,
  onApprove,
  onRequestRevision,
  onReopen,
  busyKey,
  gate,
  /**
   * When true (default for client views), locked/upcoming stages only show name + unlock
   * condition — no selection counts, docs, feedback, or ETA until the previous stage is approved.
   * Staff views with showActions keep full detail.
   */
  sequentialReveal,
}: {
  checkpoints: Checkpoint[];
  currentStage?: string;
  progressPercent?: number;
  orientation?: "vertical" | "horizontal";
  onSelect?: (key: string) => void;
  compact?: boolean;
  showActions?: boolean;
  onApprove?: (key: string) => void;
  onRequestRevision?: (key: string) => void;
  /** Undo approve / force-advance — stage goes back under review for client edits + re-approval */
  onReopen?: (key: string) => void;
  busyKey?: string | null;
  /** Sequential lock map from the API (`stage_gate`) — locked stages show a padlock */
  gate?: StageGate;
  sequentialReveal?: boolean;
}) {
  const hideUpcomingDetail = sequentialReveal ?? !showActions;
  const isLocked = (cp: { key: string; status: string }) =>
    !!gate?.[cp.key] &&
    !gate[cp.key].unlocked &&
    cp.status !== "approved" &&
    cp.status !== "overridden";
  const ordered = useMemo<Checkpoint[]>(() => {
    if (!checkpoints?.length) {
      return STAGE_ORDER.map((key) => ({
        key,
        label: STAGE_LABELS[key],
        status: "pending" as StageStatus,
      }));
    }
    // Prefer STAGE_ORDER sequence
    const map = new Map(checkpoints.map((c) => [c.key, c]));
    return STAGE_ORDER.map((key) => {
      const found = map.get(key);
      return (
        found || {
          key,
          label: STAGE_LABELS[key],
          status: "pending" as StageStatus,
        }
      );
    });
  }, [checkpoints]);

  const currentIdx = stageIndex(currentStage || "");

  if (orientation === "horizontal") {
    return (
      <div className="w-full">
        {/* Progress bar */}
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            Build progress
          </div>
          <div className="text-sm font-bold text-[var(--rc-charcoal)]">
            {Math.round(progressPercent)}%
          </div>
        </div>
        <div className="relative mb-6 h-2 overflow-hidden rounded-full bg-stone-100">
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[var(--rc-gold)] to-emerald-400 transition-all duration-700"
            style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
          />
        </div>

        <div className="flex gap-1 overflow-x-auto pb-2">
          {ordered.map((cp, i) => {
            const m = metaFor(cp.status);
            const locked = isLocked(cp);
            const isCurrent = cp.key === currentStage || i === currentIdx;
            const isPast = i < currentIdx;
            return (
              <button
                key={cp.key}
                type="button"
                onClick={() => onSelect?.(cp.key)}
                data-current={isCurrent}
                className={cn(
                  "rc-seg flex min-w-[100px] flex-1 flex-col items-center gap-1.5 rounded-xl border px-2 py-3",
                  isCurrent
                    ? "border-[var(--rc-gold)] bg-[var(--rc-gold-soft)]/40 shadow-sm"
                    : isPast
                    ? "border-emerald-100 bg-emerald-50/40"
                    : "border-stone-100 bg-white hover:border-stone-200"
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white ring-2 ring-offset-1",
                    locked ? "bg-stone-300" : m.dot,
                    m.ring
                  )}
                >
                  {locked ? "🔒" : m.icon}
                </span>
                <span className="line-clamp-2 text-center text-[10px] font-semibold leading-tight text-stone-700">
                  {cp.label || STAGE_LABELS[cp.key as ProjectStageKey] || cp.key}
                </span>
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[9px] font-medium ring-1",
                    m.pill
                  )}
                >
                  {STAGE_STATUS_LABELS[cp.status as StageStatus] || m.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Vertical (Uber trip-style)
  return (
    <div className="relative">
      {/* Overall progress header */}
      <div className="mb-5 flex items-center gap-4 rounded-2xl border border-[var(--rc-border)] bg-white p-4 shadow-rc-sm">
        <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
          <svg className="absolute inset-0 -rotate-90" viewBox="0 0 64 64">
            <circle cx="32" cy="32" r="28" fill="none" stroke="#e7e5e4" strokeWidth="5" />
            <circle
              cx="32"
              cy="32"
              r="28"
              fill="none"
              stroke="url(#goldGrad)"
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={2 * Math.PI * 28}
              strokeDashoffset={2 * Math.PI * 28 * (1 - Math.min(100, progressPercent) / 100)}
            />
            <defs>
              <linearGradient id="goldGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#C9A227" />
                <stop offset="100%" stopColor="#34d399" />
              </linearGradient>
            </defs>
          </svg>
          <span className="text-sm font-bold text-[var(--rc-charcoal)]">
            {Math.round(progressPercent)}%
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--rc-gold)]">
            Live checkpoint
          </div>
          <div className="mt-0.5 font-display text-lg font-semibold text-[var(--rc-charcoal)]">
            {STAGE_LABELS[currentStage as ProjectStageKey] || currentStage || "Onboarding"}
          </div>
          <div className="mt-0.5 text-xs text-stone-500">
            {ordered.filter((c) => c.status === "approved" || c.status === "overridden").length} of{" "}
            {ordered.length} stages cleared
          </div>
        </div>
      </div>

      <ol className="relative space-y-0">
        {ordered.map((cp, i) => {
          const m = metaFor(cp.status);
            const locked = isLocked(cp);
          const isCurrent = cp.key === currentStage || i === currentIdx;
          const isPast = i < currentIdx || cp.status === "approved" || cp.status === "overridden";
          const isLast = i === ordered.length - 1;
          const label = cp.label || STAGE_LABELS[cp.key as ProjectStageKey] || cp.key;

          return (
            <li key={cp.key} className="relative flex gap-4">
              {/* Connector line */}
              {!isLast && (
                <span
                  className={cn(
                    "absolute left-[15px] top-10 h-[calc(100%-8px)] w-0.5",
                    isPast ? "bg-emerald-300" : "bg-stone-200"
                  )}
                />
              )}

              {/* Dot */}
              <button
                type="button"
                onClick={() => {
                  if (locked && hideUpcomingDetail) return;
                  onSelect?.(cp.key);
                }}
                className={cn(
                  "relative z-10 mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white transition",
                  locked ? "bg-stone-300" : m.dot,
                  isCurrent && "ring-4 ring-[var(--rc-gold)]/30 scale-110",
                  locked && hideUpcomingDetail && "cursor-not-allowed"
                )}
                aria-disabled={locked && hideUpcomingDetail}
              >
                {locked ? "🔒" : m.icon}
              </button>

              {/* Card */}
              <div
                className={cn(
                  "mb-3 min-w-0 flex-1 rounded-2xl border px-4 py-3 transition",
                  isCurrent
                    ? "border-[var(--rc-gold)]/50 bg-[var(--rc-gold-soft)]/25 shadow-rc-sm"
                    : isPast
                    ? "border-emerald-100 bg-emerald-50/30"
                    : "border-stone-100 bg-white hover:border-stone-200",
                  onSelect && !(locked && hideUpcomingDetail) && "cursor-pointer",
                  locked && "opacity-70"
                )}
                onClick={() => {
                  if (locked && hideUpcomingDetail) return;
                  onSelect?.(cp.key);
                }}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3
                        className={cn(
                          "font-semibold text-[var(--rc-charcoal)]",
                          compact ? "text-sm" : "text-[15px]",
                          locked && hideUpcomingDetail && "text-stone-500"
                        )}
                      >
                        {locked && hideUpcomingDetail ? "Upcoming step" : label}
                      </h3>
                      {isCurrent && (
                        <span className="rounded-full bg-[var(--rc-gold)] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                          Current
                        </span>
                      )}
                    </div>
                    {/* Sequential reveal: no status chips / counts / docs on locked upcoming stages */}
                    {!(locked && hideUpcomingDetail) && (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1",
                            m.pill
                          )}
                        >
                          {STAGE_STATUS_LABELS[cp.status as StageStatus] || m.label}
                        </span>
                        {cp.selection_count != null && cp.selection_count > 0 && (
                          <span className="rounded-full bg-stone-50 px-2 py-0.5 text-[10px] font-medium text-stone-600 ring-1 ring-stone-200">
                            {cp.approved_count ?? 0}/{cp.selection_count} selections
                          </span>
                        )}
                        {cp.doc_count != null && cp.doc_count > 0 && (
                          <span className="rounded-full bg-stone-50 px-2 py-0.5 text-[10px] font-medium text-stone-600 ring-1 ring-stone-200">
                            {cp.doc_count} docs
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {cp.eta && !(locked && hideUpcomingDetail) && (
                    <div className="text-right text-[10px] text-stone-500">
                      <div className="font-medium uppercase tracking-wide">ETA</div>
                      <div className="text-stone-700">{cp.eta}</div>
                    </div>
                  )}
                </div>

                {locked && (
                  <p className="mt-2 text-xs font-medium text-stone-500">
                    🔒 Locked
                    {gate?.[cp.key]?.blocked_by
                      ? ` — ${stageLabel(gate[cp.key].blocked_by)} must be approved first.`
                      : " — complete the previous stage first."}
                    {hideUpcomingDetail && " Details unlock after approval."}
                  </p>
                )}

                {cp.feedback && !(locked && hideUpcomingDetail) && (
                  <p className="mt-2 rounded-lg bg-white/80 px-2.5 py-1.5 text-xs text-stone-600 ring-1 ring-stone-100">
                    {cp.feedback}
                  </p>
                )}

                {/* Staff actions — Uber-style approve / revise */}
                {showActions && isCurrent && (cp.status === "submitted" || cp.status === "under_review") && (
                  <div className="mt-3 flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      disabled={busyKey === cp.key}
                      onClick={() => onApprove?.(cp.key)}
                      className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {busyKey === cp.key ? "…" : "Approve & advance"}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === cp.key}
                      onClick={() => onRequestRevision?.(cp.key)}
                      className="rounded-xl border border-rose-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                    >
                      Request revision
                    </button>
                  </div>
                )}
                {/* Reopen approved / force-advanced stages for client re-select + staff re-approval */}
                {showActions &&
                  onReopen &&
                  (cp.status === "approved" || cp.status === "overridden") && (
                    <div className="mt-3 flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        disabled={busyKey === cp.key}
                        onClick={() => onReopen(cp.key)}
                        className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-1.5 text-xs font-semibold text-sky-900 transition hover:bg-sky-100 disabled:opacity-50"
                      >
                        {busyKey === cp.key ? "…" : "Reopen for re-approval"}
                      </button>
                    </div>
                  )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Compact status strip for cards / headers */
export function CheckpointStatusPill({ status }: { status?: string }) {
  const m = metaFor(status || "pending");
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1", m.pill)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", m.dot)} />
      {STAGE_STATUS_LABELS[status as StageStatus] || m.label}
    </span>
  );
}
