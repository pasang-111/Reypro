"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { DocumentVault } from "@/components/DocumentVault";
import { apiFetch, formatMoney, cn } from "@/lib/api";
import {
  STAGE_LABELS,
  STAGE_STATUS_LABELS,
  STAGE_TO_PHASE,
  parseProjectSlug,
  projectSlug,
  statusTone,
  type ProjectStageKey,
} from "@/lib/stages";
import type { ClientStageDetail, ProjectDetail, SelectionItem } from "@/lib/types";

export default function ClientStageDetailPage() {
  const params = useParams<{ slug: string; stageKey: string }>();
  const router = useRouter();
  const slug = Array.isArray(params.slug) ? params.slug[0] : params.slug;
  const stageKey = (Array.isArray(params.stageKey) ? params.stageKey[0] : params.stageKey) || "";
  const projectId = parseProjectSlug(slug || "");

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [detail, setDetail] = useState<ClientStageDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    if (!projectId || !stageKey) {
      setError("Invalid project or stage");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [proj, stage] = await Promise.all([
        apiFetch<ProjectDetail>(`/api/client/projects/${projectId}/`),
        apiFetch<ClientStageDetail>(`/api/client/projects/${projectId}/stages/${stageKey}/`),
      ]);
      setProject(proj);
      setDetail(stage);
    } catch (e: any) {
      setError(e.message || "Could not load stage");
    } finally {
      setLoading(false);
    }
  }, [projectId, stageKey]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSubmit() {
    if (!projectId || !stageKey) return;
    setSubmitting(true);
    setMsg("");
    try {
      await apiFetch(`/api/client/projects/${projectId}/stages/${stageKey}/submit/`, {
        method: "POST",
        body: JSON.stringify({ note: note.trim() || undefined }),
      });
      setMsg("Submitted for review. Your supervisor has been notified.");
      setNote("");
      await load();
    } catch (e: any) {
      setMsg(e.message || "Submit failed");
    } finally {
      setSubmitting(false);
    }
  }

  const label = STAGE_LABELS[stageKey as ProjectStageKey] || stageKey;
  const status = detail?.status || "pending";
  const canSubmit =
    status === "pending" || status === "revision_requested";
  const phase = STAGE_TO_PHASE[stageKey as ProjectStageKey];
  const baseSlug = project ? projectSlug(project.id, project.title) : slug;

  if (loading) {
    return (
      <ClientLuxuryShell>
        <div className="mx-auto max-w-3xl px-4 py-16">
          <div className="h-6 w-40 animate-pulse rounded bg-stone-100" />
          <div className="mt-6 h-32 animate-pulse rounded-2xl bg-stone-100" />
        </div>
      </ClientLuxuryShell>
    );
  }

  if (error || !detail) {
    return (
      <ClientLuxuryShell>
        <div className="mx-auto max-w-lg px-4 py-20 text-center">
          <p className="text-rose-700">{error || "Stage not found"}</p>
          <button
            type="button"
            onClick={() => router.back()}
            className="mt-4 text-sm text-[var(--rc-gold)] underline"
          >
            Go back
          </button>
        </div>
      </ClientLuxuryShell>
    );
  }

  return (
    <ClientLuxuryShell clientName={project?.client_name} siteAddress={project?.site_address}>
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
        <Link
          href={`/client/projects/${baseSlug}`}
          className="text-sm text-stone-500 transition hover:text-[var(--rc-gold)]"
        >
          ← Back to pipeline
        </Link>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              {label}
            </h1>
            <p className="mt-1 text-sm text-stone-500">
              {project?.title}
            </p>
          </div>
          <span
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-semibold",
              statusTone(status)
            )}
          >
            {STAGE_STATUS_LABELS[status as keyof typeof STAGE_STATUS_LABELS] || status}
          </span>
        </div>

        {detail.feedback && (
          <div className="mt-6 rounded-2xl border border-stone-200 bg-stone-50 px-5 py-4 text-sm text-stone-700">
            <div className="text-xs font-semibold uppercase tracking-wide text-stone-400">
              Supervisor feedback
            </div>
            <p className="mt-1 whitespace-pre-wrap">{detail.feedback}</p>
          </div>
        )}

        {/* Updates */}
        <section className="mt-8">
          <h2 className="font-display text-base font-semibold">Updates</h2>
          {detail.updates?.length ? (
            <ul className="mt-3 space-y-3">
              {detail.updates.map((u) => (
                <li
                  key={u.id}
                  className="rounded-2xl border border-[var(--rc-border)] bg-white px-4 py-3 shadow-rc-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{u.title || "Update"}</span>
                    <span className="text-[11px] text-stone-400">
                      {u.created_at ? new Date(u.created_at).toLocaleDateString() : ""}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-stone-600 whitespace-pre-wrap">{u.body}</p>
                  {u.created_by_name && (
                    <p className="mt-1 text-[11px] text-stone-400">— {u.created_by_name}</p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-stone-400">No updates for this stage yet.</p>
          )}
        </section>

        {/* Documents */}
        <section className="mt-8">
          <DocumentVault
            mode="client"
            projectId={projectId ?? ""}
            canUpload={false}
            canDelete={false}
            title="Documents for this phase"
            initialStage={stageKey}
          />
        </section>

        {/* Selections for this phase */}
        <section className="mt-8">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold">Selections</h2>
            {phase && (
              <Link
                href={`/client/marketplace?phase=${phase}`}
                className="text-xs font-medium text-[var(--rc-gold)] hover:underline"
              >
                Browse catalogue →
              </Link>
            )}
          </div>
          {detail.selection_items?.length ? (
            <ul className="mt-3 divide-y divide-stone-100 rounded-2xl border border-[var(--rc-border)] bg-white">
              {detail.selection_items.map((item: SelectionItem) => (
                <li key={item.id} className="flex items-center gap-3 px-4 py-3">
                  {(item.display_image_url || item.image_url) && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.display_image_url || item.image_url}
                      alt=""
                      className="h-12 w-12 rounded-lg object-cover"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{item.name}</div>
                    <div className="text-[11px] text-stone-400">
                      {[item.category_label || item.category, item.colour, item.finish]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <div className="text-right text-sm">
                    {item.unit_price != null && (
                      <div className="font-medium">{formatMoney(item.unit_price)}</div>
                    )}
                    {item.is_approved && (
                      <div className="text-[11px] text-emerald-600">Approved</div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-stone-400">
              {phase
                ? "No approved selections for this phase yet."
                : "This stage does not have product selections."}
            </p>
          )}
        </section>

        {/* Submit for review */}
        {canSubmit && (
          <section className="mt-10 rounded-2xl border border-[var(--rc-gold)]/30 bg-[var(--rc-gold-soft)]/30 p-5">
            <h2 className="font-display text-base font-semibold">Submit for review</h2>
            <p className="mt-1 text-sm text-stone-600">
              When you are ready, send this stage to your supervisor. You can add an optional note.
            </p>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="Optional note for your supervisor…"
              className="mt-4 w-full rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm outline-none focus:border-[var(--rc-gold)] focus:ring-2 focus:ring-[var(--rc-gold)]/20"
            />
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="mt-3 rounded-xl bg-[var(--rc-charcoal)] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-black disabled:opacity-60"
            >
              {submitting ? "Submitting…" : "Submit stage for review"}
            </button>
          </section>
        )}

        {msg && (
          <p
            className={cn(
              "mt-4 rounded-xl px-4 py-3 text-sm",
              msg.includes("Submitted")
                ? "bg-emerald-50 text-emerald-800"
                : "bg-rose-50 text-rose-800"
            )}
          >
            {msg}
          </p>
        )}
      </div>
    </ClientLuxuryShell>
  );
}