"use client";

/**
 * JourneyPath — a winding, game-style path through every build stage.
 * Done = gold check · Current = pulsing charcoal node with a "Your turn / In review" bubble
 * Locked = muted padlock. Tapping a node shows its detail card (sticky on desktop).
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { cn } from "@/lib/api";
import {
  STAGE_LABELS,
  STAGE_META,
  STAGE_ORDER,
  STAGE_TO_PHASE,
  type ProjectStageKey,
} from "@/lib/stages";
import { gateFor, isDone, stageLabel, type WorkflowProject } from "@/lib/workflow";
import { ProgressBar } from "@/components/ui/delight";

type NodeState = "done" | "current" | "review" | "revision" | "locked";

const ROW_H = 118;
const W = 320;
const OFFSETS = [0, 52, 84, 52, 0, -52, -84, -52];

function xOf(i: number) {
  return W / 2 + OFFSETS[i % OFFSETS.length];
}
function yOf(i: number) {
  return 60 + i * ROW_H;
}

export function JourneyPath({
  project,
  /** Base used for the "Open details" link, e.g. "12-smith-family-home" */
  baseSlug,
}: {
  project: WorkflowProject | null | undefined;
  baseSlug?: string;
}) {
  const rows = useMemo(
    () => new Map((project?.approval_stages || []).map((s) => [s.stage_key, s])),
    [project]
  );
  const gate = gateFor(project);

  const currentKey = STAGE_ORDER.find((k) => !isDone(rows.get(k)?.status));
  const currentIdx = currentKey ? STAGE_ORDER.indexOf(currentKey) : STAGE_ORDER.length;
  const doneCount = STAGE_ORDER.filter((k) => isDone(rows.get(k)?.status)).length;

  const [picked, setPicked] = useState<ProjectStageKey | null>(null);
  const [shakeKey, setShakeKey] = useState<string | null>(null);
  const activeKey = (picked || currentKey || STAGE_ORDER[STAGE_ORDER.length - 1]) as ProjectStageKey;

  function stateOf(key: ProjectStageKey): NodeState {
    const row = rows.get(key);
    if (isDone(row?.status)) return "done";
    if (!gate[key]?.unlocked) return "locked";
    if (row?.status === "submitted" || row?.status === "under_review") return "review";
    if (row?.status === "revision_requested") return "revision";
    return "current";
  }

  const height = yOf(STAGE_ORDER.length - 1) + 70;

  // Smooth S-curve through node centres
  const pathD = (from: number, to: number) => {
    let d = `M ${xOf(from)} ${yOf(from)}`;
    for (let i = from; i < to; i++) {
      const midY = (yOf(i) + yOf(i + 1)) / 2;
      d += ` C ${xOf(i)} ${midY}, ${xOf(i + 1)} ${midY}, ${xOf(i + 1)} ${yOf(i + 1)}`;
    }
    return d;
  };
  const lastIdx = STAGE_ORDER.length - 1;
  const goldTo = Math.min(currentIdx, lastIdx);

  const activeState = stateOf(activeKey);
  const meta = STAGE_META[activeKey];
  const phase = STAGE_TO_PHASE[activeKey];
  const activeRow = rows.get(activeKey);

  const bubble: Record<NodeState, string | null> = {
    done: null,
    current: null, // set per stage below (only client-action stages say "YOUR TURN")
    review: "IN REVIEW",
    revision: "UPDATE",
    locked: null,
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      {/* Detail card first on mobile, sticky on desktop */}
      <div className="order-first lg:order-last">
        <div className="lg:sticky lg:top-24">
          <div key={activeKey} className="rc-bounce-in rc-luxe rounded-3xl p-6">
            <div className="flex items-center gap-4">
              <div
                className={cn(
                  "flex h-16 w-16 items-center justify-center rounded-2xl text-3xl ring-1 ring-white/20",
                  activeState === "locked" ? "bg-white/5 grayscale" : "bg-white/10"
                )}
              >
                {activeState === "locked" ? "🔒" : meta.icon}
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--rc-gold)]">
                  Step {STAGE_ORDER.indexOf(activeKey) + 1} of {STAGE_ORDER.length}
                </div>
                <h3 className="font-display text-2xl font-semibold leading-tight">
                  {activeState === "locked" ? "Coming up" : STAGE_LABELS[activeKey]}
                </h3>
              </div>
            </div>

            {/* Sequential reveal: locked stages only show unlock condition — no blurb, docs, or actions */}
            {activeState === "locked" ? (
              <div className="mt-4 space-y-3">
                <p className="text-sm leading-relaxed text-stone-400">
                  Details for this step unlock after the previous stage is approved.
                </p>
                <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold ring-1 ring-white/15">
                  <span className="h-2 w-2 rounded-full bg-stone-500" />
                  Opens after {stageLabel(gate[activeKey]?.blocked_by) || "the previous step"} is
                  approved
                </div>
              </div>
            ) : (
              <>
                <p className="mt-4 text-sm leading-relaxed text-stone-300">{meta.blurb}</p>

                <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold ring-1 ring-white/15">
                  <span
                    className={cn(
                      "h-2 w-2 rounded-full",
                      activeState === "done" && "bg-emerald-400",
                      activeState === "current" && "bg-[var(--rc-gold)]",
                      activeState === "review" && "bg-amber-300",
                      activeState === "revision" && "bg-rose-400"
                    )}
                  />
                  {activeState === "done" && "Approved"}
                  {activeState === "current" && (meta.clientAction ? "Waiting on you" : "We’re on it")}
                  {activeState === "review" && "With our team for review"}
                  {activeState === "revision" && "Changes requested"}
                </div>

                {activeState === "revision" && activeRow?.feedback && (
                  <p className="mt-4 rounded-xl bg-rose-500/15 p-3 text-sm text-rose-100 ring-1 ring-rose-400/30">
                    “{activeRow.feedback}”
                  </p>
                )}

                <div className="mt-6 flex flex-wrap gap-2">
                  {phase && project && (activeState === "current" || activeState === "revision") && (
                    <Link
                      href={`/client/selections/${phase}?project=${project.id}`}
                      className="rounded-xl bg-gradient-to-b from-[#d4b03a] to-[var(--rc-gold)] px-5 py-2.5 text-sm font-bold text-[var(--rc-charcoal)] shadow-rc-gold transition hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98]"
                    >
                      {meta.clientAction || "Continue"} →
                    </Link>
                  )}
                  {baseSlug && (
                    <Link
                      href={`/client/projects/${baseSlug}/stages/${activeKey}`}
                      className="rounded-xl border border-white/25 px-4 py-2.5 text-sm font-semibold text-white/90 transition hover:bg-white/10"
                    >
                      Updates & documents
                    </Link>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="mt-4 rounded-2xl border border-[var(--rc-border)] bg-white p-4 shadow-rc-sm">
            <ProgressBar
              value={doneCount}
              max={STAGE_ORDER.length}
              label="Your build"
              right={`${doneCount} of ${STAGE_ORDER.length} stages complete`}
            />
          </div>
        </div>
      </div>

      {/* The path */}
      <div className="relative mx-auto w-full" style={{ maxWidth: W, height }}>
        <svg viewBox={`0 0 ${W} ${height}`} className="absolute inset-0 h-full w-full" aria-hidden>
          <path
            d={pathD(0, lastIdx)}
            fill="none"
            stroke="#d6d3d1"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray="2 12"
          />
          {goldTo > 0 && (
            <path
              d={pathD(0, goldTo)}
              fill="none"
              stroke="url(#rcGold)"
              strokeWidth="8"
              strokeLinecap="round"
              className="rc-path-draw"
              style={{ ["--len" as any]: 3000 }}
            />
          )}
          <defs>
            <linearGradient id="rcGold" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e8cf7a" />
              <stop offset="100%" stopColor="#c9a227" />
            </linearGradient>
          </defs>
        </svg>

        {STAGE_ORDER.map((key, i) => {
          const st = stateOf(key);
          const selected = key === activeKey;
          const m = STAGE_META[key];
          const isHere = key === currentKey;
          return (
            <div
              key={key}
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: xOf(i), top: yOf(i) }}
            >
              {isHere && (bubble[st] || st === "current") && (
                <div className="rc-float absolute -top-11 left-1/2 -translate-x-1/2 whitespace-nowrap">
                  <div className="relative rounded-xl border-2 border-[var(--rc-gold)] bg-white px-3 py-1 text-[11px] font-extrabold tracking-wider text-[var(--rc-charcoal)] shadow-rc-md">
                    {bubble[st] || (m.clientAction ? "YOUR TURN" : "IN PROGRESS")}
                    <span className="absolute -bottom-[7px] left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-b-2 border-r-2 border-[var(--rc-gold)] bg-white" />
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setPicked(key);
                  if (st === "locked") {
                    setShakeKey(key + Date.now());
                    window.setTimeout(() => setShakeKey(null), 450);
                  }
                }}
                aria-label={`${STAGE_LABELS[key]} — ${st}`}
                aria-pressed={selected}
                key={shakeKey?.startsWith(key) ? shakeKey : key}
                style={{ ["--edge" as any]: st === "done" ? "#a8861c" : st === "locked" ? "#d6d3d1" : "#000" }}
                className={cn(
                  "rc-node rc-node-3d flex h-[72px] w-[72px] items-center justify-center rounded-full text-3xl",
                  st === "done" && "bg-gradient-to-b from-[#e8cf7a] to-[var(--rc-gold)] text-[var(--rc-charcoal)]",
                  (st === "current" || st === "revision") &&
                    "rc-node-pulse bg-[var(--rc-charcoal)] text-white ring-4 ring-[var(--rc-gold)]/60",
                  st === "review" && "bg-amber-100 text-amber-900 ring-4 ring-amber-300/70",
                  st === "locked" && "bg-stone-200 text-stone-400",
                  selected && "outline outline-2 outline-offset-4 outline-[var(--rc-gold)]",
                  shakeKey?.startsWith(key) && "rc-shake"
                )}
              >
                {st === "done" ? (
                  <svg viewBox="0 0 24 24" className="rc-check h-9 w-9" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 13l4 4L19 7" />
                  </svg>
                ) : st === "locked" ? (
                  <span className="text-2xl">🔒</span>
                ) : (
                  <span>{m.icon}</span>
                )}
              </button>
              <div
                className={cn(
                  "pointer-events-none absolute left-1/2 top-[84px] w-32 -translate-x-1/2 text-center text-[11px] font-semibold leading-tight",
                  st === "locked" ? "text-stone-400" : "text-stone-700"
                )}
              >
                {STAGE_LABELS[key]}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
