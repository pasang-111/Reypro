"use client";

/**
 * Staff pipeline — force one stage at a time.
 * Path rail + single focus card with approve / revision / force / reopen.
 * Approving advances project.current_stage so clients unlock the next step.
 */

import { askPaymentException } from "@/lib/payment-exception";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PhaseContextPanel } from "@/components/supervisor/PhaseContextPanel";
import {
  STAGE_LABELS,
  STAGE_ORDER,
  statusTone,
  type ProjectStageKey,
} from "@/lib/stages";
import { progressFromStages } from "@/lib/workflow";
import { cn } from "@/lib/api";
import { getAccessToken } from "@/lib/auth-storage";
import { API_BASE } from "@/lib/api";

const API = API_BASE;

function authHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const token = getAccessToken("staff");
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

type Stage = {
  id: number;
  stage_key: string;
  label?: string;
  status: string;
  feedback?: string;
  is_locked?: boolean;
  lock_override?: string;
  reopen_requested_at?: string | null;
  reopen_request_note?: string;
};

type StageUpdate = {
  id: number;
  title?: string;
  body: string;
  is_client_visible?: boolean;
  created_by_name?: string;
  created_at: string;
};

type PathState = "done" | "current" | "locked";

export function StaffStageManager({ projectId }: { projectId: string | number }) {
  const [stages, setStages] = useState<Stage[]>([]);
  const [currentStage, setCurrentStage] = useState("");
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState("");
  const [showDetail, setShowDetail] = useState(false);
  const [updates, setUpdates] = useState<StageUpdate[]>([]);
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newVisible, setNewVisible] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [shake, setShake] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setMsg("");
    try {
      const res = await fetch(`${API}/api/supervisor/projects/${projectId}/`, {
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Could not load project");
      const data = await res.json();
      setCurrentStage(data.current_stage || "");
      const list = data.approval_stages || data.timeline || [];
      const mapped = (Array.isArray(list) ? list : []).map((s: any) => ({
        id: s.id,
        stage_key: s.stage_key || s.key,
        label:
          STAGE_LABELS[(s.stage_key || s.key) as ProjectStageKey] ||
          s.label ||
          s.stage_key ||
          s.key,
        status: s.status || s.approval_status || "pending",
        feedback: s.feedback || "",
        is_locked: s.is_locked,
        lock_override: s.lock_override,
      }));
      setStages(mapped);
      setProgress(
        progressFromStages(mapped, data.progress_percent ?? 0)
      );
    } catch (e: any) {
      setMsg(e.message || "Load failed");
      setStages([]);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const ordered = useMemo(() => {
    return [...stages].sort((a, b) => {
      const ia = STAGE_ORDER.indexOf(a.stage_key as ProjectStageKey);
      const ib = STAGE_ORDER.indexOf(b.stage_key as ProjectStageKey);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  }, [stages]);

  /** Path state per stage — force sequential staff review */
  const pathMeta = useMemo(() => {
    const currentIdx = STAGE_ORDER.indexOf(currentStage as ProjectStageKey);
    return ordered.map((s) => {
      const idx = STAGE_ORDER.indexOf(s.stage_key as ProjectStageKey);
      const approved =
        s.status === "approved" || s.status === "overridden";
      let state: PathState = "locked";
      if (approved) state = "done";
      else if (s.stage_key === currentStage || idx === currentIdx) state = "current";
      else if (idx >= 0 && currentIdx >= 0 && idx < currentIdx) {
        // past pipeline index but not approved — still actionable as catch-up
        state = "current";
      } else state = "locked";
      return { ...s, state, idx };
    });
  }, [ordered, currentStage]);

  const focusIndex = useMemo(() => {
    const currentOnes = pathMeta
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.state === "current");
    if (currentOnes.length) {
      // Prefer the earliest non-done stage that is current
      return currentOnes[0].i;
    }
    const firstLocked = pathMeta.findIndex((s) => s.state === "locked");
    if (pathMeta.every((s) => s.state === "done")) return pathMeta.length - 1;
    return firstLocked >= 0 ? firstLocked : 0;
  }, [pathMeta]);

  const focus = pathMeta[focusIndex];

  async function loadUpdates(stageKey: string) {
    try {
      const res = await fetch(
        `${API}/api/supervisor/projects/${projectId}/stages/${stageKey}/updates/`,
        { headers: authHeaders() }
      );
      if (!res.ok) return;
      const data = await res.json();
      setUpdates(Array.isArray(data) ? data : []);
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    if (focus?.stage_key) {
      loadUpdates(focus.stage_key);
      setShowDetail(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.stage_key, projectId]);

  async function review(
    stageId: number,
    action: "approve" | "reject" | "override" | "reopen" | "lock" | "unlock",
    exceptionReason = ""
  ) {
    if (action === "reject" && !(feedback[stageId] || "").trim()) {
      setMsg("Feedback is required when requesting a revision.");
      return;
    }
    setBusyId(stageId);
    setMsg("");
    try {
      const res = await fetch(`${API}/api/supervisor/stages/${stageId}/review/`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action, feedback: feedback[stageId] || "", exception_reason: exceptionReason }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Could not ${action}`);

      if (action === "approve" || action === "override") {
        setMsg(
          "Stage approved. Progress advanced — client unlocks the next selection step."
        );
      } else if (action === "lock") {
        setMsg("Stage locked. Client can no longer change it.");
      } else if (action === "unlock") {
        setMsg("Stage unlocked. Client can edit and re-submit; staff must approve again.");
      } else if (action === "reopen") {
        setMsg(
          "Stage reopened. Client can change selections; staff must approve again."
        );
      } else {
        setMsg("Revision requested. Client sees a bottleneck on their path.");
      }
      await load();
    } catch (e: any) {
      const reason = exceptionReason ? "" : askPaymentException(e.message || "");
      if (reason) return review(stageId, action, reason);
      setMsg(e.message || "Review failed");
    } finally {
      setBusyId(null);
    }
  }

  async function createUpdate(stageKey: string) {
    const body = newBody.trim();
    if (!body) {
      setMsg("Update body is required.");
      return;
    }
    setSaving(true);
    setMsg("");
    try {
      const res = await fetch(
        `${API}/api/supervisor/projects/${projectId}/stages/${stageKey}/updates/`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            title: newTitle.trim(),
            body,
            is_client_visible: newVisible,
          }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Could not create update");
      }
      setNewTitle("");
      setNewBody("");
      setNewVisible(true);
      await loadUpdates(stageKey);
      setMsg(
        newVisible
          ? "Update posted — visible on the client stage page."
          : "Internal update saved."
      );
    } catch (e: any) {
      setMsg(e.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  function onLockedTap() {
    setShake(true);
    window.setTimeout(() => setShake(false), 450);
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-16 animate-pulse rounded-2xl bg-slate-100" />
        <div className="h-48 animate-pulse rounded-[1.75rem] bg-slate-100" />
      </div>
    );
  }

  const doneCount = pathMeta.filter((s) => s.state === "done").length;
  const allDone = pathMeta.length > 0 && pathMeta.every((s) => s.state === "done");
  const locked = focus
    ? focus.status === "approved" || focus.status === "overridden"
    : false;

  return (
    <div className="mx-auto max-w-xl space-y-5">
      {/* Header */}
      <div className="rounded-2xl border-2 border-[var(--rc-border)] bg-white px-5 py-4 shadow-[0_3px_0_0_#e7e5e4]">
        <div className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--rc-muted-2)]">
          Staff approval path
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-extrabold text-[var(--rc-ink)]">
            {STAGE_LABELS[currentStage as ProjectStageKey] || currentStage || "—"}
            <span className="ml-2 font-bold text-[var(--rc-muted)]">· {progress}%</span>
          </div>
          <p className="text-xs font-medium text-[var(--rc-muted)]">
            Force one stage — approve to unlock the next for the client
          </p>
        </div>
      </div>

      {msg && (
        <div
          className={cn(
            "rounded-2xl px-4 py-3 text-sm font-bold",
            msg.toLowerCase().includes("fail") ||
              msg.toLowerCase().includes("required")
              ? "bg-rose-50 text-rose-800 border-2 border-rose-200"
              : "bg-emerald-50 text-emerald-900 border-2 border-emerald-200"
          )}
        >
          {msg}
        </div>
      )}

      {!ordered.length && (
        <p className="text-sm font-medium text-slate-400">No stages on this project yet.</p>
      )}

      {/* Compact path rail — not a long list */}
      <div className="overflow-x-auto no-scrollbar pb-2">
        <div className="flex min-w-max items-center justify-center gap-0 px-2">
          {pathMeta.map((s, i) => (
            <div key={s.stage_key} className="flex items-center">
              <button
                type="button"
                onClick={() => {
                  if (s.state === "locked") onLockedTap();
                }}
                className={cn(
                  "flex flex-col items-center gap-1",
                  s.state === "locked" && "cursor-not-allowed"
                )}
                title={s.label}
              >
                <div
                  className={cn(
                    "flex h-11 w-11 items-center justify-center rounded-full border-4 text-sm font-extrabold transition",
                    s.state === "done" &&
                      "border-[var(--rc-green-dark)] bg-[var(--rc-green)] text-white shadow-[0_3px_0_0_var(--rc-green-dark)]",
                    s.state === "current" &&
                      "border-amber-500 bg-[var(--rc-yellow)] text-[var(--rc-ink)] shadow-[0_3px_0_0_#e6a800] animate-pulse-green",
                    s.state === "locked" &&
                      "border-slate-300 bg-slate-200 text-slate-400 shadow-[0_3px_0_0_#cbd5e1]",
                    shake && s.state === "locked" && "animate-lock-shake"
                  )}
                >
                  {s.state === "done" ? "✓" : s.state === "locked" ? "🔒" : i + 1}
                </div>
                <span
                  className={cn(
                    "max-w-[3.5rem] truncate text-center text-[9px] font-extrabold",
                    s.state === "done" && "text-[var(--rc-green-dark)]",
                    s.state === "current" && "text-amber-800",
                    s.state === "locked" && "text-slate-400"
                  )}
                >
                  {s.label || s.stage_key}
                </span>
              </button>
              {i < pathMeta.length - 1 && (
                <div
                  className={cn(
                    "mx-1 h-1.5 w-5 rounded-full sm:w-7",
                    pathMeta[i].state === "done"
                      ? "bg-[var(--rc-green)]"
                      : "bg-slate-200"
                  )}
                />
              )}
            </div>
          ))}
        </div>
      </div>

      <p className="text-center text-xs font-bold text-[var(--rc-muted)]">
        {allDone
          ? "All stages approved"
          : `${doneCount} of ${pathMeta.length} approved · review the active stage only`}
      </p>

      {/* Single focus card */}
      {focus && (
        <div
          className={cn(
            "overflow-hidden rounded-[1.75rem] border-2 bg-white shadow-[0_6px_0_0_#e7e5e4] animate-scale-in",
            focus.state === "current" && "border-amber-400",
            focus.state === "done" && "border-[var(--rc-green)]",
            focus.state === "locked" && "border-slate-200"
          )}
        >
          <div
            className={cn(
              "px-5 py-4",
              focus.state === "current" && "bg-amber-50",
              focus.state === "done" && "bg-[var(--rc-green-soft)]",
              focus.state === "locked" && "bg-slate-50"
            )}
          >
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-extrabold text-[var(--rc-ink)]">
                {focus.label || focus.stage_key}
              </h2>
              {focus.state === "current" && (
                <span className="rounded-full bg-amber-200 px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-amber-900">
                  Review now
                </span>
              )}
              {focus.state === "done" && (
                <span className="rounded-full bg-emerald-200 px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-emerald-900">
                  Approved
                </span>
              )}
              {focus.state === "locked" && (
                <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-slate-600">
                  Locked
                </span>
              )}
              <span
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[10px] font-bold capitalize",
                  statusTone(focus.status)
                )}
              >
                {focus.status.replace(/_/g, " ")}
              </span>
            </div>
            <p className="mt-1 text-xs font-bold text-[var(--rc-muted)]">
              Step {focusIndex + 1} of {pathMeta.length} · staff actions apply here only
            </p>
            {focus.feedback && (
              <p className="mt-2 text-xs font-medium text-slate-600">
                Last feedback: {focus.feedback}
              </p>
            )}
          </div>

          <div className="space-y-4 px-5 py-5">
            {focus.state === "locked" && (
              <div
                className={cn(
                  "rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-600",
                  shake && "animate-lock-shake"
                )}
              >
                🔒 Finish earlier stages first. This step unlocks when the pipeline reaches it.
              </div>
            )}

            {/* Actions for current / done */}
            {(focus.state === "current" || focus.state === "done") && (
              <>
                {!locked && (
                  <>
                    <input
                      className="w-full rounded-2xl border-2 border-slate-200 px-4 py-3 text-sm font-medium outline-none focus:border-[var(--rc-gold)]"
                      placeholder="Feedback for client (required for revision)…"
                      value={feedback[focus.id] || ""}
                      onChange={(e) =>
                        setFeedback((f) => ({ ...f, [focus.id]: e.target.value }))
                      }
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyId === focus.id}
                        className="rc-btn rc-btn-primary flex-1 text-sm disabled:opacity-50"
                        onClick={() => review(focus.id, "approve")}
                      >
                        {busyId === focus.id ? "…" : "Approve & advance →"}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === focus.id}
                        className="rounded-2xl bg-amber-500 px-4 py-3 text-sm font-extrabold text-white shadow-[0_3px_0_0_#d97706] disabled:opacity-50"
                        onClick={() => review(focus.id, "reject")}
                      >
                        Request revision
                      </button>
                      <button
                        type="button"
                        disabled={busyId === focus.id}
                        className="rounded-2xl border-2 border-slate-300 bg-white px-4 py-3 text-sm font-extrabold text-slate-800 disabled:opacity-50"
                        onClick={() => review(focus.id, "override")}
                      >
                        Force advance
                      </button>
                    </div>
                  </>
                )}
                {focus.reopen_requested_at && (
                  <div className="rounded-2xl border-2 border-sky-300 bg-sky-50 px-4 py-3 text-sm text-sky-900">
                    <strong>Client asked to reopen this phase.</strong>
                    {focus.reopen_request_note ? ` “${focus.reopen_request_note}”` : ""}
                  </div>
                )}
                {locked && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-slate-500">
                      Locked after approval. Reopen to let the client change selections — you must
                      approve again.
                    </p>
                    <button
                      type="button"
                      disabled={busyId === focus.id}
                      className="rounded-2xl border-2 border-sky-300 bg-sky-50 px-4 py-3 text-sm font-extrabold text-sky-900 disabled:opacity-50"
                      onClick={() => review(focus.id, "reopen")}
                    >
                      {busyId === focus.id ? "…" : "Reopen for re-approval"}
                    </button>
                  </div>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyId === focus.id}
                    className="flex-1 rounded-2xl border-2 border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm font-extrabold text-emerald-900 disabled:opacity-50"
                    onClick={() => review(focus.id, "unlock")}
                  >
                    🔓 Unlock
                  </button>
                  <button
                    type="button"
                    disabled={busyId === focus.id}
                    className="flex-1 rounded-2xl border-2 border-slate-300 bg-white px-4 py-2.5 text-sm font-extrabold text-slate-800 disabled:opacity-50"
                    onClick={() => review(focus.id, "lock")}
                  >
                    🔒 Lock
                  </button>
                </div>

                <button
                  type="button"
                  className="w-full rounded-2xl border-2 border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-extrabold text-amber-900"
                  onClick={() => setShowDetail((v) => !v)}
                >
                  {showDetail ? "Hide phase detail" : "View full phase detail"}
                </button>

                {showDetail && (
                  <PhaseContextPanel
                    projectId={Number(projectId)}
                    stageKey={focus.stage_key}
                    onClose={() => setShowDetail(false)}
                    onChanged={() => loadUpdates(focus.stage_key)}
                  />
                )}

                {/* Updates for this stage only */}
                <div className="border-t-2 border-slate-100 pt-4">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-400">
                    Stage updates
                  </p>
                  {updates.length === 0 ? (
                    <p className="mt-2 text-sm text-slate-400">No updates yet.</p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {updates.map((u) => (
                        <li
                          key={u.id}
                          className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold">{u.title || "Update"}</span>
                            <span className="text-[11px] text-slate-400">
                              {u.is_client_visible ? "Client visible" : "Internal"}
                            </span>
                          </div>
                          <p className="mt-0.5 whitespace-pre-wrap text-slate-600">{u.body}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-3 space-y-2 rounded-2xl border-2 border-dashed border-slate-200 p-3">
                    <input
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      placeholder="Title (optional)"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                    />
                    <textarea
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      rows={3}
                      placeholder="Write an update for this stage…"
                      value={newBody}
                      onChange={(e) => setNewBody(e.target.value)}
                    />
                    <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
                      <input
                        type="checkbox"
                        checked={newVisible}
                        onChange={(e) => setNewVisible(e.target.checked)}
                      />
                      Visible to client
                    </label>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => createUpdate(focus.stage_key)}
                      className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-extrabold text-white disabled:opacity-50"
                    >
                      {saving ? "Saving…" : "Post update"}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}