"use client";

import { askPaymentException } from "@/lib/payment-exception";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, formatMoney, cn, peekCache, storeCache } from "@/lib/api";
import { Button, Modal, Select, Textarea } from "@/components/ui/primitives";
import { PHASE_LABELS, normalizePhase } from "@/lib/stages";
import { PhaseContextPanel } from "@/components/supervisor/PhaseContextPanel";

type Row = {
  stage_id: number;
  stage_key: string;
  phase?: string;
  status: string;
  project_id: number;
  project_title: string;
  client_name: string;
  item_count: number;
  pending_count: number;
  total_amount: number;
  submitted_at?: string | null;
  last_activity_at?: string | null;
  is_locked?: boolean;
  lock_override?: string;
  reopen_requested_at?: string | null;
  reopen_request_note?: string;
};

type Payload = {
  results: Row[];
  counters: {
    awaiting_review: number;
    changes_requested: number;
    approved_this_week: number;
    reopen_requests?: number;
  };
};

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-stone-100 text-stone-700",
  submitted: "bg-sky-100 text-sky-800",
  under_review: "bg-amber-100 text-amber-900",
  approved: "bg-emerald-100 text-emerald-800",
  revision_requested: "bg-rose-100 text-rose-800",
  overridden: "bg-violet-100 text-violet-800",
};

export default function ApprovalsPage() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState("");
  const [detail, setDetail] = useState<Row | null>(null);

  // Reopen any phase
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenRow, setReopenRow] = useState<Row | null>(null);
  const [reopenFeedback, setReopenFeedback] = useState("");
  const [reopenBusy, setReopenBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  function notify(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  }

  // The queue is fetched once with a skeleton; every later refresh (poll, tab focus, button, after an
  // action) updates the table in place. Only `silent === true` is a background refresh — event
  // objects passed by onClick={load} are ignored on purpose.
  const loadedOnce = useRef(false);
  const inFlight = useRef(false);

  const APPROVALS_PATH = "/api/supervisor/approvals/?status=all";

  const load = useCallback(async (silent?: unknown) => {
    if (inFlight.current) return; // never stack requests if the server is slow
    inFlight.current = true;
    // Paint cached queue immediately on first open
    if (!loadedOnce.current) {
      const cached = peekCache<Payload>(APPROVALS_PATH);
      if (cached) {
        setData(cached);
        loadedOnce.current = true;
        setLoading(false);
      }
    }
    if (!loadedOnce.current && silent !== true) setLoading(true);
    if (silent !== true) setError(null);
    try {
      const res = await apiFetch<Payload>(APPROVALS_PATH);
      setData(res);
      storeCache(APPROVALS_PATH, "staff", res);
      setError(null);
      loadedOnce.current = true;
    } catch (e) {
      console.error(e);
      // a failed background poll must not wipe a table the person is looking at
      if (!loadedOnce.current || silent !== true) {
        setError(e instanceof Error ? e.message : "Failed to load approvals queue");
      }
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // Poll quietly, only while the tab is visible, and refresh as soon as the person comes back.
    // 60s is enough for approvals; 30s was doubling traffic while the page felt slow.
    const tick = () => {
      if (!document.hidden) load(true);
    };
    const t = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);

  const rows = (data?.results || []).filter((r) =>
    !filterStatus
      ? true
      : filterStatus === "reopen_requested"
      ? !!r.reopen_requested_at
      : r.status === filterStatus
  );
  const counters = data?.counters || {
    awaiting_review: 0,
    changes_requested: 0,
    approved_this_week: 0,
    reopen_requests: 0,
  };

  async function runReview(
    stageId: number,
    action: "approve" | "reject" | "reopen" | "override" | "lock" | "unlock",
    feedback = "",
    exceptionReason = ""
  ) {
    setReopenBusy(true);
    try {
      await apiFetch(`/api/supervisor/stages/${stageId}/review/`, {
        method: "POST",
        body: JSON.stringify({ action, feedback, exception_reason: exceptionReason }),
      });
      if (action === "lock") {
        notify("Phase locked — client cannot change it.");
      } else if (action === "unlock") {
        notify("Phase unlocked — client can edit and re-submit.");
      } else if (action === "reopen") {
        notify("Phase reopened — client can select again; must be re-approved.");
      } else if (action === "approve") {
        notify("Phase approved.");
      } else if (action === "reject") {
        notify("Revision requested.");
      } else {
        notify("Force advanced.");
      }
      setReopenOpen(false);
      setReopenRow(null);
      setReopenFeedback("");
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Action failed";
      const reason = exceptionReason ? "" : askPaymentException(message);
      if (reason) return runReview(stageId, action, feedback, reason);
      notify(message);
    } finally {
      setReopenBusy(false);
    }
  }

  function openReopen(row: Row) {
    setReopenRow(row);
    setReopenFeedback("");
    setReopenOpen(true);
  }

  return (
    <OfficeShell
      title="Selection Approvals"
      subtitle="Review submitted phases · reopen any phase for re-selection"
    >
      {/* Counters */}
      <div className="mb-4 flex flex-wrap gap-3 text-sm">
        <span className="rounded-full bg-amber-50 px-3 py-1 text-amber-800">
          {counters.awaiting_review} awaiting review
        </span>
        <span className="rounded-full bg-rose-50 px-3 py-1 text-rose-800">
          {counters.changes_requested} changes requested
        </span>
        <span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-800">
          {counters.approved_this_week} approved this week
        </span>
        <span className="rounded-full bg-sky-50 px-3 py-1 text-sky-800">
          {counters.reopen_requests ?? 0} reopen requests
        </span>
      </div>

      {/* Status filter */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFilterStatus("")}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-medium",
            !filterStatus
              ? "border-stone-900 bg-stone-900 text-white"
              : "border-stone-200 bg-white text-stone-600"
          )}
        >
          All
        </button>
        {["reopen_requested", "submitted", "under_review", "revision_requested", "approved", "pending"].map(
          (s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilterStatus(s)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium capitalize",
                filterStatus === s
                  ? "border-stone-900 bg-stone-900 text-white"
                  : "border-stone-200 bg-white text-stone-600"
              )}
            >
              {s.replace(/_/g, " ")}
            </button>
          )
        )}
        <Button size="sm" variant="ghost" onClick={load}>
          Refresh
        </Button>
      </div>

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-stone-900 px-5 py-2.5 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}

      {loading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-stone-100" />
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          {error}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-200 bg-white p-10 text-center text-sm text-stone-500">
          No stages in this filter.
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-100 bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
              <tr>
                <th className="px-4 py-3">Project</th>
                <th className="px-4 py-3">Phase / Stage</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Items</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.stage_id}
                  className="border-b border-stone-50 last:border-0 hover:bg-stone-50/80"
                >
                  <td className="px-4 py-3">
                    <div className="font-medium text-stone-900">{r.project_title}</div>
                    <div className="text-xs text-stone-500">{r.client_name}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium capitalize">
                      {r.stage_key.replace(/_/g, " ")}
                    </div>
                    {r.phase && (
                      <div className="text-xs text-stone-500">
                        {PHASE_LABELS[normalizePhase(r.phase)] || r.phase}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-medium capitalize",
                        STATUS_STYLE[r.status] || STATUS_STYLE.pending
                      )}
                    >
                      {r.status.replace(/_/g, " ")}
                    </span>
                    {r.is_locked && (
                      <span className="ml-1.5 rounded-full bg-stone-200 px-2 py-0.5 text-xs font-medium text-stone-700">
                        🔒 locked
                      </span>
                    )}
                    {r.reopen_requested_at && (
                      <div className="mt-1 max-w-[220px] rounded-lg bg-sky-50 px-2 py-1 text-xs text-sky-900">
                        <strong>Client asked to reopen</strong>
                        {r.reopen_request_note ? `: ${r.reopen_request_note}` : ""}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {r.item_count}
                    {r.pending_count > 0 && (
                      <span className="ml-1 text-xs text-amber-700">
                        ({r.pending_count} pending)
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {r.total_amount ? formatMoney(r.total_amount) : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => setDetail(r)}>
                        Detail
                      </Button>
                      {(r.status === "submitted" ||
                        r.status === "under_review") && (
                        <>
                          <Button
                            size="sm"
                            onClick={() => runReview(r.stage_id, "approve")}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-rose-700"
                            onClick={() => openReopen({ ...r, status: "revision_requested" })}
                          >
                            Request changes
                          </Button>
                        </>
                      )}
                      {/* Admin can lock / unlock ANY phase, in any order */}
                      {r.is_locked ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-emerald-700"
                          disabled={reopenBusy}
                          onClick={() => runReview(r.stage_id, "unlock")}
                        >
                          Unlock
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-stone-700"
                          disabled={reopenBusy}
                          onClick={() => runReview(r.stage_id, "lock")}
                        >
                          Lock
                        </Button>
                      )}
                      {/* Admin can reopen ANY phase for re-selection */}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-sky-700"
                        onClick={() => openReopen(r)}
                      >
                        Reopen phase
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Detail drawer */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={
          detail
            ? `${detail.project_title} · ${detail.stage_key.replace(/_/g, " ")}`
            : "Phase detail"
        }
      >
        {detail && (
          <div className="max-h-[75vh] overflow-y-auto">
            <PhaseContextPanel
              projectId={detail.project_id}
              stageKey={detail.stage_key}
              onClose={() => setDetail(null)}
              onChanged={load}
            />
            <div className="mt-4 flex flex-wrap gap-2 border-t border-stone-100 pt-4">
              {(detail.status === "submitted" ||
                detail.status === "under_review") && (
                <Button onClick={() => runReview(detail.stage_id, "approve")}>
                  Approve phase
                </Button>
              )}
              <Button
                variant="ghost"
                className="text-sky-700"
                onClick={() => {
                  setDetail(null);
                  openReopen(detail);
                }}
              >
                Reopen for re-selection
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Reopen / request-changes modal — works on ANY phase */}
      <Modal
        open={reopenOpen}
        onClose={() => {
          setReopenOpen(false);
          setReopenRow(null);
        }}
        title={
          reopenRow
            ? `Reopen · ${reopenRow.stage_key.replace(/_/g, " ")}`
            : "Reopen phase"
        }
      >
        {reopenRow && (
          <div className="space-y-4">
            <p className="text-sm text-stone-600">
              Project: <strong>{reopenRow.project_title}</strong>
              <br />
              Stage: <strong className="capitalize">{reopenRow.stage_key.replace(/_/g, " ")}</strong>
              <br />
              Current status:{" "}
              <span className="capitalize">{reopenRow.status.replace(/_/g, " ")}</span>
            </p>
            <p className="rounded-lg border border-sky-100 bg-sky-50 px-3 py-2 text-sm text-sky-900">
              Reopening unlocks this phase for the client (and staff) to change selections.
              After they re-submit, you must approve again.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">
                Message to client (optional for reopen, recommended)
              </label>
              <Textarea
                value={reopenFeedback}
                onChange={(e) => setReopenFeedback(e.target.value)}
                rows={3}
                placeholder="e.g. Please re-select roof tiles — colour discontinued."
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setReopenOpen(false);
                  setReopenRow(null);
                }}
              >
                Cancel
              </Button>
              <Button
                className="bg-rose-600 text-white hover:bg-rose-700"
                disabled={reopenBusy}
                onClick={() =>
                  runReview(reopenRow.stage_id, "reject", reopenFeedback)
                }
              >
                {reopenBusy ? "…" : "Request revision only"}
              </Button>
              <Button
                disabled={reopenBusy}
                onClick={() =>
                  runReview(reopenRow.stage_id, "reopen", reopenFeedback)
                }
              >
                {reopenBusy ? "…" : "Reopen for re-selection"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </OfficeShell>
  );
}
