"use client";

/**
 * Full phase detail for supervisor / admin.
 * Shows status, feedback, selection lines with multi-images,
 * documents, and stage updates. Supports reopen messaging.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, formatMoney, mediaUrl, cn } from "@/lib/api";
import { DocumentPreviewModal, PhaseChip } from "@/components/DocumentVault";
import {
  STAGE_LABELS,
  STAGE_ORDER,
  STAGE_STATUS_LABELS,
  STAGE_TO_PHASE,
  type ProjectStageKey,
} from "@/lib/stages";

type Props = {
  projectId: number | string;
  stageKey: string;
  onClose?: () => void;
  onChanged?: () => void;
};

type SelectionRow = {
  id: number;
  name: string;
  phase?: string;
  category?: string;
  category_label?: string;
  subcategory_label?: string;
  colour?: string;
  finish?: string;
  supplier?: string;
  product_code?: string;
  unit_price?: number | null;
  quantity?: number;
  unit?: string;
  is_approved?: boolean;
  display_image_url?: string;
  image_url?: string;
  description?: string;
  line_notes?: string;
  notes?: string;
  images?: { id?: number; display_url?: string; url?: string; colour_label?: string }[];
  selection_category?: { id: number; label: string; phase?: string } | null;
};

type DocRow = {
  id: number;
  title: string;
  category?: string;
  stage_key?: string;
  description?: string;
  is_client_visible?: boolean;
  file_url?: string;
  file?: string;
  download_url?: string;
  created_at?: string;
  phase?: string;
  phase_label?: string;
  visible_in_stages?: string[];
  preview_url?: string;
  is_pdf?: boolean;
  is_image?: boolean;
  file_name?: string;
  file_size?: number;
  mime_type?: string;
};

type UpdateRow = {
  id: number;
  title?: string;
  body?: string;
  note?: string;
  created_at?: string;
  is_client_visible?: boolean;
  created_by_name?: string;
};

type StageMeta = {
  id?: number;
  stage_key: string;
  status?: string;
  feedback?: string;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  is_locked?: boolean;
};

function statusBadge(status?: string) {
  const s = (status || "pending").toLowerCase();
  const map: Record<string, string> = {
    pending: "bg-stone-100 text-stone-700",
    submitted: "bg-sky-100 text-sky-800",
    under_review: "bg-amber-100 text-amber-900",
    approved: "bg-emerald-100 text-emerald-800",
    revision_requested: "bg-rose-100 text-rose-800",
    overridden: "bg-violet-100 text-violet-800",
  };
  return map[s] || map.pending;
}

function collectImages(row: SelectionRow): string[] {
  const out: string[] = [];
  if (Array.isArray(row.images)) {
    row.images.forEach((im) => {
      const u = im.display_url || im.url;
      if (u) out.push(mediaUrl(u) || u);
    });
  }
  const primary = row.display_image_url || row.image_url;
  if (primary) {
    const u = mediaUrl(primary) || primary;
    if (!out.includes(u)) out.unshift(u);
  }
  return out;
}

export function PhaseContextPanel({ projectId, stageKey, onClose, onChanged }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [stage, setStage] = useState<StageMeta | null>(null);
  const [selections, setSelections] = useState<SelectionRow[]>([]);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [updates, setUpdates] = useState<UpdateRow[]>([]);
  const [note, setNote] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [msg, setMsg] = useState("");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<string[] | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState(0);
  const [previewDoc, setPreviewDoc] = useState<DocRow | null>(null);

  const label = STAGE_LABELS[stageKey as ProjectStageKey] || stageKey.replace(/_/g, " ");
  const selectionPhase = STAGE_TO_PHASE[stageKey as ProjectStageKey];
  // This phase's own documents plus everything carried forward from earlier phases.
  const stageIdx = STAGE_ORDER.indexOf(stageKey as ProjectStageKey);
  const docOrigin = (d: DocRow) =>
    d.stage_key || (d.phase === "sof" || d.phase === "windows" ? "sof_external" : d.phase === "internal" ? "harvey_norman" : STAGE_ORDER[0]);
  const phaseDocs = docs.filter((d: any) =>
    Array.isArray(d.visible_in_stages)
      ? d.visible_in_stages.includes(stageKey)
      : STAGE_ORDER.indexOf(docOrigin(d) as ProjectStageKey) <= stageIdx
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [proj, selRes, docRes, updRes] = await Promise.all([
        apiFetch<any>(`/api/supervisor/projects/${projectId}/`),
        apiFetch<any>(
          selectionPhase
            ? `/api/supervisor/projects/${projectId}/selections/?phase=${selectionPhase}`
            : `/api/supervisor/projects/${projectId}/selections/`
        ).catch(() => []),
        apiFetch<any>(`/api/supervisor/projects/${projectId}/documents/`).catch(() => []),
        apiFetch<any>(
          `/api/supervisor/projects/${projectId}/stages/${stageKey}/updates/`
        ).catch(() => []),
      ]);

      const stages: StageMeta[] = proj?.approval_stages || [];
      const thisStage =
        stages.find((s) => s.stage_key === stageKey) || {
          stage_key: stageKey,
          status: "pending",
        };
      setStage(thisStage);

      let selList: SelectionRow[] = Array.isArray(selRes)
        ? selRes
        : selRes?.results || selRes?.items || selRes?.selection_items || [];

      if (selectionPhase && selList.length === 0) {
        const all = proj?.selection_items || [];
        selList = (all as SelectionRow[]).filter((i) => {
          const p = (i.phase || "").toLowerCase();
          if (selectionPhase === "sof") return p.includes("sof") || p.includes("window") || p.includes("external");
          return p.includes("internal") || p.includes("product") || p.includes("harvey");
        });
      }

      setSelections(selList);
      setDocs(Array.isArray(docRes) ? docRes : docRes?.results || []);
      setUpdates(Array.isArray(updRes) ? updRes : updRes?.results || []);
    } catch (e: any) {
      setError(e?.message || "Failed to load phase detail");
    } finally {
      setLoading(false);
    }
  }, [projectId, stageKey, selectionPhase]);

  useEffect(() => {
    load();
  }, [load]);

  const total = useMemo(
    () =>
      selections.reduce(
        (sum, s) => sum + (Number(s.unit_price) || 0) * (Number(s.quantity) || 1),
        0
      ),
    [selections]
  );

  async function postNote() {
    if (!note.trim()) return;
    setSavingNote(true);
    setMsg("");
    try {
      await apiFetch(
        `/api/supervisor/projects/${projectId}/stages/${stageKey}/updates/`,
        {
          method: "POST",
          body: JSON.stringify({
            title: "Staff note",
            body: note.trim(),
            is_client_visible: true,
          }),
        }
      );
      setNote("");
      setMsg("Note posted");
      await load();
      onChanged?.();
    } catch (e: any) {
      setMsg(e?.message || "Could not post note");
    } finally {
      setSavingNote(false);
    }
  }

  if (loading) {
    return (
      <div className="mt-3 space-y-3">
        <div className="h-20 animate-pulse rounded-xl bg-stone-100" />
        <div className="h-32 animate-pulse rounded-xl bg-stone-100" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
        {error}
        <button type="button" className="ml-2 underline" onClick={load}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="mt-3 space-y-5 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-stone-900">{label}</h3>
          <p className="text-xs text-stone-500">
            Phase key: {stageKey}
            {selectionPhase ? ` · selection phase: ${selectionPhase}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "rounded-full px-2.5 py-1 text-xs font-semibold capitalize",
              statusBadge(stage?.status)
            )}
          >
            {(stage?.status || "pending").replace(/_/g, " ")}
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 hover:bg-stone-50"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {stage?.feedback && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-semibold">Feedback: </span>
          {stage.feedback}
        </div>
      )}

      {/* Selections with multi-images */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-sm font-semibold text-stone-800">
            Selections ({selections.length})
          </h4>
          {selections.length > 0 && (
            <span className="text-sm font-medium text-stone-600">
              Total {formatMoney(total)}
            </span>
          )}
        </div>

        {selections.length === 0 ? (
          <p className="rounded-xl border border-dashed border-stone-200 bg-stone-50 px-4 py-6 text-center text-sm text-stone-500">
            No selections submitted for this phase yet.
          </p>
        ) : (
          <ul className="space-y-3">
            {selections.map((row) => {
              const imgs = collectImages(row);
              const open = expandedId === row.id;
              return (
                <li
                  key={row.id}
                  className="overflow-hidden rounded-xl border border-stone-200 bg-stone-50/50"
                >
                  <button
                    type="button"
                    className="flex w-full items-start gap-3 p-3 text-left hover:bg-stone-50"
                    onClick={() => setExpandedId(open ? null : row.id)}
                  >
                    {/* Thumb */}
                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-stone-200">
                      {imgs[0] ? (
                        <img src={imgs[0]} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full items-center justify-center text-lg text-stone-400">
                          📦
                        </div>
                      )}
                      {imgs.length > 1 && (
                        <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-[9px] text-white">
                          {imgs.length}
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-stone-900">{row.name}</span>
                        {row.is_approved && (
                          <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                            Approved
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-stone-500">
                        {[row.category_label || row.category, row.subcategory_label]
                          .filter(Boolean)
                          .join(" › ")}
                        {row.colour ? ` · ${row.colour}` : ""}
                        {row.finish ? ` · ${row.finish}` : ""}
                      </p>
                      <p className="mt-1 text-sm font-medium text-stone-800">
                        {row.unit_price != null
                          ? formatMoney(Number(row.unit_price) * (row.quantity || 1))
                          : "—"}
                        <span className="ml-1 text-xs font-normal text-stone-400">
                          (qty {row.quantity || 1}
                          {row.unit ? ` ${row.unit}` : ""})
                        </span>
                      </p>
                    </div>

                    <span className="text-stone-400">{open ? "▾" : "▸"}</span>
                  </button>

                  {/* Expanded full detail */}
                  {open && (
                    <div className="border-t border-stone-200 bg-white px-3 py-3">
                      {/* Image gallery */}
                      {imgs.length > 0 && (
                        <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
                          {imgs.map((src, i) => (
                            <button
                              key={i}
                              type="button"
                              className="h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-stone-200"
                              onClick={() => {
                                setLightbox(imgs);
                                setLightboxIdx(i);
                              }}
                            >
                              <img
                                src={src}
                                alt=""
                                className="h-full w-full object-cover"
                              />
                            </button>
                          ))}
                        </div>
                      )}

                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                        {row.supplier && (
                          <>
                            <dt className="text-stone-500">Supplier</dt>
                            <dd className="text-stone-900">{row.supplier}</dd>
                          </>
                        )}
                        {row.product_code && (
                          <>
                            <dt className="text-stone-500">Code</dt>
                            <dd className="font-mono text-stone-900">{row.product_code}</dd>
                          </>
                        )}
                        {row.colour && (
                          <>
                            <dt className="text-stone-500">Colour</dt>
                            <dd className="text-stone-900">{row.colour}</dd>
                          </>
                        )}
                        {row.finish && (
                          <>
                            <dt className="text-stone-500">Finish</dt>
                            <dd className="text-stone-900">{row.finish}</dd>
                          </>
                        )}
                        {row.description && (
                          <>
                            <dt className="col-span-2 text-stone-500">Description</dt>
                            <dd className="col-span-2 text-stone-800">{row.description}</dd>
                          </>
                        )}
                        {(row.line_notes || row.notes) && (
                          <>
                            <dt className="col-span-2 text-stone-500">Notes</dt>
                            <dd className="col-span-2 text-stone-800">
                              {row.line_notes || row.notes}
                            </dd>
                          </>
                        )}
                      </dl>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Documents attached to this phase */}
      <section>
        <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-stone-800">
          Phase documents
          <span className="rounded-full bg-stone-900 px-1.5 py-0.5 text-[11px] font-semibold text-white">{phaseDocs.length}</span>
        </h4>
        {phaseDocs.length === 0 ? (
          <p className="rounded-xl border border-dashed border-stone-200 px-3 py-4 text-center text-sm text-stone-400">
            Nothing attached to this phase (or carried forward) yet. Upload from the <strong className="font-semibold text-stone-500">Documents</strong> tab and pick this phase.
          </p>
        ) : (
          <ul className="space-y-2">
            {phaseDocs.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(d)}
                  className="flex w-full items-center gap-3 rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-left transition hover:-translate-y-0.5 hover:border-[var(--rc-gold)]/50 hover:shadow-md"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-rose-50 to-rose-100 text-[10px] font-bold text-rose-700 ring-1 ring-inset ring-rose-200">
                    {d.is_pdf ? "PDF" : d.is_image ? "IMG" : "FILE"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-stone-900">{d.title || "Document"}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-[11px] text-stone-400">
                      <PhaseChip phase={docOrigin(d)} />
                      {docOrigin(d) !== stageKey && <span>↳ carried forward</span>}
                      {d.is_client_visible === false ? "Staff only" : "Shared with client"}
                    </span>
                  </span>
                  <span className="text-xs font-semibold text-[var(--rc-gold-muted)]">View</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {previewDoc && (
          <DocumentPreviewModal doc={previewDoc as any} projectId={projectId} onClose={() => setPreviewDoc(null)} />
        )}
      </section>

      {/* Updates + note */}
      <section>
        <h4 className="mb-2 text-sm font-semibold text-stone-800">Stage updates</h4>
        {updates.length === 0 ? (
          <p className="mb-2 text-sm text-stone-400">No updates yet.</p>
        ) : (
          <ul className="mb-3 space-y-2">
            {updates.map((u) => (
              <li
                key={u.id}
                className="rounded-lg border border-stone-100 bg-stone-50 px-3 py-2 text-sm"
              >
                {u.title && (
                  <div className="font-medium text-stone-800">{u.title}</div>
                )}
                <div className="text-stone-700">{u.body || u.note}</div>
                <div className="mt-1 text-[11px] text-stone-400">
                  {u.created_by_name || "Staff"}
                  {u.created_at
                    ? ` · ${new Date(u.created_at).toLocaleString()}`
                    : ""}
                  {u.is_client_visible ? " · visible to client" : ""}
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="flex gap-2">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a note for the client…"
            className="flex-1 rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-stone-400"
          />
          <button
            type="button"
            disabled={savingNote || !note.trim()}
            onClick={postNote}
            className="rounded-xl bg-stone-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {savingNote ? "…" : "Post"}
          </button>
        </div>
        {msg && <p className="mt-2 text-xs text-stone-500">{msg}</p>}
      </section>

      {/* Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            className="absolute right-4 top-4 text-2xl text-white"
            onClick={() => setLightbox(null)}
          >
            ×
          </button>
          {lightbox.length > 1 && (
            <>
              <button
                type="button"
                className="absolute left-4 top-1/2 -translate-y-1/2 rounded-full bg-white/20 px-3 py-2 text-white"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx((i) => (i - 1 + lightbox.length) % lightbox.length);
                }}
              >
                ‹
              </button>
              <button
                type="button"
                className="absolute right-4 top-1/2 -translate-y-1/2 rounded-full bg-white/20 px-3 py-2 text-white"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx((i) => (i + 1) % lightbox.length);
                }}
              >
                ›
              </button>
            </>
          )}
          <img
            src={lightbox[lightboxIdx]}
            alt=""
            className="max-h-[85vh] max-w-full rounded-lg object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}