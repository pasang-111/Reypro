"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { setActiveProjectId } from "@/lib/stages";
import { apiFetch, formatMoney, cn, apiBlob, saveBlob, mediaUrl, swrFetch, peekCache } from "@/lib/api";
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

/** Selections and attachments that belong to this phase only (nothing carried over). */
function PhaseRecords({ projectId, stageKey, documents, items, phase }: {
  projectId: number | string; stageKey: string; documents: any[]; items: any[]; phase?: string;
}) {
  const [uploads, setUploads] = useState<any[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    apiFetch<any[]>(`/api/client/projects/${projectId}/contributions/?phase=${stageKey}`)
      .then(setUploads)
      .catch((e) => setError(e.message));
  }, [projectId, stageKey]);

  const docs = documents.filter((d) => d.stage_key === stageKey);
  // Windows is chosen inside SOF, so its page lists only the window and glazing lines.
  const lines = stageKey === "window_selection"
    ? items.filter((l) => /window|glaz/i.test(`${l.category_label} ${l.subcategory_label} ${l.name}`))
    : items;

  async function download(d: any) {
    try {
      const { blob, filename } = await apiBlob(`${d.preview_url}?download=1`);
      saveBlob(blob, filename || d.file_name || d.title);
    } catch (e: any) {
      setError(e.message);
    }
  }

  const box = "mt-3 divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white";
  const none = "mt-3 text-sm text-stone-400";

  return (
    <>
      {error && <p className="mt-4 text-sm text-rose-700">{error}</p>}

      <section className="mt-8">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold">Selections ({lines.length})</h2>
          {phase && <Link href={`/client/marketplace/${phase}`} className="text-xs underline">Marketplace</Link>}
        </div>
        {lines.length ? (
          <ul className={box}>
            {lines.map((l) => (
              <li key={l.id} className="flex gap-3 px-4 py-3">
                {l.display_image_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img loading="lazy" decoding="async" src={mediaUrl(l.display_image_url, 160)} alt="" className="h-14 w-14 rounded-lg object-cover" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{l.name}</div>
                  <div className="text-xs text-stone-500">
                    {[l.category_label, l.subcategory_label, l.colour, l.finish, `×${Number(l.quantity || 1)}`, l.product_code]
                      .filter(Boolean).join(" · ")}
                  </div>
                  {l.line_notes && <div className="text-xs text-stone-500">Note: {l.line_notes}</div>}
                  <div className="mt-1 flex flex-wrap gap-2">
                    {(l.images || []).map((im: any) => (
                      <a key={im.id} href={mediaUrl(im.display_url)} target="_blank" rel="noreferrer" className="text-xs underline">
                        {im.colour_label || "Attached photo"}
                      </a>
                    ))}
                  </div>
                </div>
                <div className="text-right text-xs">
                  {Number(l.unit_price) > 0 && <div className="font-medium">{formatMoney(l.unit_price)}</div>}
                  {l.is_approved && <div className="text-emerald-600">Approved</div>}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className={none}>{phase ? "No selections in this phase yet." : "This phase has no product selections."}</p>
        )}
      </section>

      <section className="mt-8">
        <h2 className="font-display text-base font-semibold">Documents ({docs.length})</h2>
        {docs.length ? (
          <ul className={box}>
            {docs.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <div className="truncate font-medium">{d.title || d.file_name}</div>
                  <div className="text-xs text-stone-500">
                    {[d.category, d.file_size_display, d.created_at?.slice(0, 10)].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <button type="button" onClick={() => download(d)} className="text-xs underline">Download</button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={none}>No documents for this phase yet.</p>
        )}
      </section>

      <section className="mt-8">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold">Your attachments ({uploads.length})</h2>
          <Link href="/client/contributions" className="text-xs underline">Add</Link>
        </div>
        {uploads.length ? (
          <ul className={box}>
            {uploads.map((u) => (
              <li key={u.id} className="px-4 py-3 text-sm">
                <div className="font-medium">{u.title || "Note"}{u.room ? ` · ${u.room}` : ""}</div>
                {u.body && <p className="text-xs text-stone-500">{u.body}</p>}
                <div className="mt-1 flex flex-wrap gap-2">
                  {(u.files || []).map((f: any, n: number) => (
                    <a key={f.id} href={mediaUrl(f.url)} target="_blank" rel="noreferrer" className="text-xs underline">
                      {f.caption || `File ${n + 1}`}
                    </a>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className={none}>Nothing attached to this phase yet.</p>
        )}
      </section>
    </>
  );
}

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
    const projectPath = `/api/client/projects/${projectId}/`;
    const stagePath = `/api/client/projects/${projectId}/stages/${stageKey}/`;
    if (!peekCache(projectPath, "client") || !peekCache(stagePath, "client")) setLoading(true);
    setError("");
    try {
      setActiveProjectId(projectId);
      let hasProject = false;
      let hasStage = false;
      const done = () => { if (hasProject && hasStage) setLoading(false); };
      await Promise.all([
        swrFetch<ProjectDetail>(projectPath, (p) => { setProject(p); hasProject = true; done(); }, { role: "client" }),
        swrFetch<ClientStageDetail>(stagePath, (d) => { setDetail(d); hasStage = true; done(); }, { role: "client" }),
      ]);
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

        <PhaseRecords
          projectId={projectId!}
          stageKey={stageKey as string}
          documents={(detail as any).documents || []}
          items={detail.selection_items || []}
          phase={phase}
        />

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
