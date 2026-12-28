"use client";

import { askPaymentException } from "@/lib/payment-exception";
import { getAccessToken } from "@/lib/auth-storage";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ProgressTimeline, ProgressRing } from "@/components/ProgressTimeline";
import { DocumentVault } from "@/components/DocumentVault";
import { SelectionManager } from "@/components/SelectionManager";
import { StaffStageManager } from "@/components/supervisor/StaffStageManager";
import { API_BASE } from "@/lib/api";

const API = API_BASE;

function authHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const token = getAccessToken("staff");
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (token) h["Authorization"] = `Bearer ${token}`;
  return h;
}

type Tab = "pipeline" | "spec" | "documents" | "variations" | "logs" | "audit";

export function ProjectControlWorkspace({ projectId }: { projectId: string }) {
  const [tab, setTab] = useState<Tab>("pipeline");
  const [project, setProject] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState("");
  const [actionMsg, setActionMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, logRes, auditRes] = await Promise.all([
        fetch(`${API}/api/supervisor/projects/${projectId}/`, { headers: authHeaders() }),
        fetch(`${API}/api/supervisor/projects/${projectId}/site-logs/`, { headers: authHeaders() }),
        fetch(`${API}/api/supervisor/projects/${projectId}/audit/`, { headers: authHeaders() }),
      ]);
      if (pRes.ok) setProject(await pRes.json());
      if (logRes.ok) setLogs(await logRes.json());
      if (auditRes.ok) setAudit(await auditRes.json());
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  async function reviewStage(stageId: number, action: "approve" | "reject" | "override", exceptionReason = "") {
    setActionMsg("");
    const res = await fetch(`${API}/api/supervisor/stages/${stageId}/review/`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ action, feedback, exception_reason: exceptionReason }),
    });
    if (res.ok) {
      setActionMsg(`Stage ${action} successful. Client notified by email.`);
      setFeedback("");
      load();
    } else {
      const err = await res.json().catch(() => ({}));
      const reason = exceptionReason ? "" : askPaymentException(err.detail || "");
      if (reason) return reviewStage(stageId, action, reason);
      setActionMsg(err.detail || "Action failed");
    }
  }

  async function createVariation(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const payload = {
      title: fd.get("title"),
      description: fd.get("description"),
      cost_delta: fd.get("cost_delta") || 0,
      days_delay: fd.get("days_delay") || 0,
      send_to_client: fd.get("send_to_client") === "on",
    };
    const res = await fetch(`${API}/api/supervisor/projects/${projectId}/variations/`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setActionMsg("Variation created" + (payload.send_to_client ? " and sent to client." : "."));
      load();
      e.currentTarget.reset();
    }
  }

  async function postSiteLog(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const payload = {
      log_type: fd.get("log_type"),
      title: fd.get("title"),
      notes: fd.get("notes"),
      is_client_visible: fd.get("is_client_visible") === "on",
      pass_fail: fd.get("pass_fail") || "na",
    };
    const res = await fetch(`${API}/api/supervisor/projects/${projectId}/site-logs/`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setActionMsg("Site log saved.");
      load();
      e.currentTarget.reset();
    }
  }

  if (loading || !project) {
    return <div className="py-20 text-center text-slate-400">Loading project workspace…</div>;
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "pipeline", label: "Approval Pipeline" },
    { id: "spec", label: "Master Spec Sheet" },
    { id: "documents", label: "Documents" },
    { id: "variations", label: "Variations" },
    { id: "logs", label: "Site QA & Logs" },
    { id: "audit", label: "Audit Trail" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/supervisor/dashboard" className="text-xs text-slate-500 hover:underline">
            ← Command Center
          </Link>
          <h1 className="text-2xl font-bold text-[var(--brand-primary)] mt-1">{project.title}</h1>
          <p className="text-sm text-slate-500">
            {project.client_name} · Lot {project.lot_number} · {project.site_address}
          </p>
          <div className="mt-2 flex items-center gap-3">
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium capitalize">
              {project.stage_label || project.current_stage?.replace(/_/g, " ")}
            </span>
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[var(--brand-secondary)]"
                style={{ width: `${project.progress_percent}%` }}
              />
            </div>
            <span className="text-xs text-slate-500">{project.progress_percent}%</span>
          </div>
        </div>
        {project.brand && (
          <span
            className="rounded-full px-3 py-1 text-xs font-semibold"
            style={{
              backgroundColor: `${project.brand.primary_color}15`,
              color: project.brand.primary_color,
            }}
          >
            {project.brand.name}
          </span>
        )}
      </div>

      {actionMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          {actionMsg}
        </div>
      )}

      {project.timeline && project.timeline.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
              Build progress
            </h2>
            <ProgressRing percent={project.progress_percent || 0} size={72} stroke={7} />
          </div>
          <ProgressTimeline steps={project.timeline} orientation="horizontal" />
        </div>
      )}

      <div className="flex gap-1 border-b border-slate-200 overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`whitespace-nowrap px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === t.id
                ? "border-[var(--brand-secondary)] text-[var(--brand-primary)]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "pipeline" && (
        <>
          <StaffStageManager projectId={projectId} />
          <div className="my-6 border-t border-[var(--rc-border)]" />

          <div className="space-y-4">
            {(project.approval_stages || []).map((stage: any) => (
              <div
                key={stage.id}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold capitalize">
                      {stage.stage_key?.replace(/_/g, " ")}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Status: <span className="font-medium">{stage.status}</span>
                      {stage.reviewed_at &&
                        ` · Reviewed ${new Date(stage.reviewed_at).toLocaleString()}`}
                    </div>
                  </div>
                  {["submitted", "under_review", "pending"].includes(stage.status) && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => reviewStage(stage.id, "approve")}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                      >
                        Approve & Unlock
                      </button>
                      <button
                        type="button"
                        onClick={() => reviewStage(stage.id, "reject")}
                        className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-600"
                      >
                        Request Revision
                      </button>
                      <button
                        type="button"
                        onClick={() => reviewStage(stage.id, "override")}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
                      >
                        Override
                      </button>
                    </div>
                  )}
                </div>
                {stage.feedback && (
                  <p className="mt-2 text-sm text-slate-600 bg-slate-50 rounded-lg p-2">
                    {stage.feedback}
                  </p>
                )}
              </div>
            ))}
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                Feedback / revision note (required for reject)
              </label>
              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                rows={2}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                placeholder="Optional note sent to client on reject / override…"
              />
            </div>
          </div>
        </>
      )}

      {tab === "spec" && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <SelectionManager projectId={projectId} brandSlug={project.brand?.slug} />
        </div>
      )}

      {tab === "documents" && (
        <DocumentVault projectId={projectId} canUpload canDelete title="Project documents" />
      )}

      {tab === "variations" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={createVariation}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
          >
            <h3 className="font-semibold">Raise Variation Order</h3>
            <input
              name="title"
              required
              placeholder="Title"
              className="w-full rounded-lg border px-3 py-2 text-sm"
            />
            <textarea
              name="description"
              required
              placeholder="Description / scope"
              rows={3}
              className="w-full rounded-lg border px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                name="cost_delta"
                type="number"
                step="0.01"
                placeholder="Cost delta ($)"
                className="rounded-lg border px-3 py-2 text-sm"
              />
              <input
                name="days_delay"
                type="number"
                placeholder="Days delay"
                className="rounded-lg border px-3 py-2 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="send_to_client" /> Send to client for sign-off (email)
            </label>
            <button
              type="submit"
              className="rounded-lg bg-[var(--brand-primary)] px-4 py-2 text-sm font-medium text-white"
            >
              Create Variation
            </button>
          </form>
          <div className="space-y-2">
            {(project.variations || []).map((v: any) => (
              <div key={v.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
                <div className="font-medium">{v.title}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {v.status} · ${v.cost_delta} · {v.days_delay}d
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "logs" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={postSiteLog}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
          >
            <h3 className="font-semibold">New Site Log / QA</h3>
            <select name="log_type" className="w-full rounded-lg border px-3 py-2 text-sm">
              <option value="DAILY_LOG">Daily Site Log</option>
              <option value="SIT_CHECK">SIT Checklist</option>
              <option value="QA_INSPECTION">QA Inspection</option>
              <option value="DEFECT">Defect</option>
              <option value="MILESTONE">Milestone</option>
            </select>
            <input
              name="title"
              placeholder="Title"
              className="w-full rounded-lg border px-3 py-2 text-sm"
            />
            <textarea
              name="notes"
              placeholder="Notes"
              rows={3}
              className="w-full rounded-lg border px-3 py-2 text-sm"
            />
            <select name="pass_fail" className="w-full rounded-lg border px-3 py-2 text-sm">
              <option value="na">N/A</option>
              <option value="pass">Pass</option>
              <option value="fail">Fail</option>
            </select>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="is_client_visible" /> Publish to client portal
            </label>
            <button
              type="submit"
              className="rounded-lg bg-[var(--brand-primary)] px-4 py-2 text-sm font-medium text-white"
            >
              Save Log
            </button>
          </form>
          <div className="space-y-2 max-h-[28rem] overflow-y-auto">
            {logs.map((l) => (
              <div key={l.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
                <div className="flex justify-between">
                  <span className="font-medium">{l.title || l.log_type}</span>
                  <span className="text-xs text-slate-400">
                    {new Date(l.created_at).toLocaleString()}
                  </span>
                </div>
                <p className="text-slate-600 mt-1">{l.notes}</p>
                {l.is_client_visible && (
                  <span className="text-[10px] text-emerald-600 font-medium">Client visible</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "audit" && (
        <div className="space-y-1 rounded-xl border border-slate-200 bg-white overflow-hidden">
          {audit.map((a) => (
            <div
              key={a.id}
              className="flex gap-4 border-b border-slate-50 px-4 py-2.5 text-sm last:border-0"
            >
              <div className="w-36 shrink-0 text-xs text-slate-400">
                {new Date(a.timestamp).toLocaleString()}
              </div>
              <div className="font-medium w-40 shrink-0">{a.action}</div>
              <div className="text-slate-600 flex-1">
                {a.actor_name} · {a.previous_state} → {a.new_state}
              </div>
            </div>
          ))}
          {audit.length === 0 && (
            <p className="py-10 text-center text-slate-400">No audit events yet.</p>
          )}
        </div>
      )}
    </div>
  );
}