"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiBlob, apiFetch, saveBlob, cn } from "@/lib/api";
import type { ProjectDocument } from "@/lib/types";
import { STAGE_ORDER, STAGE_LABELS } from "@/lib/stages";

/* ──────────────────────────────────────────────────────────────
   Shared constants
────────────────────────────────────────────────────────────── */
/** All 12 project phases. A document is attached to exactly one of them (no "General"). */
const STAGE_SHORT: Record<string, string> = {
  onboarding: "Onboarding",
  tender_contract: "Tender & Contract",
  sof_external: "SOF",
  harvey_norman: "Internal",
  window_selection: "Windows",
  sit: "SIT",
  approved_docs: "Approved Docs",
  commencement_letter: "Commencement",
  noc: "NOC",
  active_construction: "Construction",
  practical_completion: "Completion",
  handover: "Handover",
};

const STAGE_TONE: Record<string, string> = {
  onboarding: "violet",
  tender_contract: "violet",
  sof_external: "amber",
  harvey_norman: "emerald",
  window_selection: "sky",
  sit: "rose",
  approved_docs: "teal",
  commencement_letter: "teal",
  noc: "teal",
  active_construction: "orange",
  practical_completion: "orange",
  handover: "orange",
};

export const DOC_PHASES = STAGE_ORDER.map((k) => ({
  value: k as string,
  label: STAGE_SHORT[k] || STAGE_LABELS[k] || k,
  full: STAGE_LABELS[k] || k,
  tone: STAGE_TONE[k] || "stone",
}));
/** @deprecated kept for older imports — now lists all 12 phases */
export const PHASES = DOC_PHASES;

/** Legacy selection-phase values → the stage they live in. */
const LEGACY_PHASE_TO_STAGE: Record<string, string> = {
  sof: "sof_external",
  internal: "harvey_norman",
  windows: "window_selection",
};

const stageIndex = (k: string) => STAGE_ORDER.indexOf(k as any);

/** The one phase a document is attached to (old blank rows count as the first phase). */
export function docStage(d: Pick<ProjectDocument, "stage_key" | "phase">): string {
  if (d.stage_key && stageIndex(d.stage_key) >= 0) return d.stage_key;
  if (d.phase && LEGACY_PHASE_TO_STAGE[d.phase]) return LEGACY_PHASE_TO_STAGE[d.phase];
  return STAGE_ORDER[0];
}

/** Is this document shown inside phase `key`? Server-computed (approved / locked logic) when available. */
function visibleIn(d: ProjectDocument, key: string): boolean {
  if (Array.isArray(d.visible_in_stages)) return d.visible_in_stages.includes(key);
  return stageIndex(docStage(d)) <= stageIndex(key);
}

const TONES: Record<string, { chip: string; dot: string; ring: string }> = {
  amber: { chip: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500", ring: "ring-amber-300" },
  emerald: { chip: "bg-emerald-50 text-emerald-800 ring-emerald-200", dot: "bg-emerald-500", ring: "ring-emerald-300" },
  sky: { chip: "bg-sky-50 text-sky-800 ring-sky-200", dot: "bg-sky-500", ring: "ring-sky-300" },
  violet: { chip: "bg-violet-50 text-violet-800 ring-violet-200", dot: "bg-violet-500", ring: "ring-violet-300" },
  rose: { chip: "bg-rose-50 text-rose-800 ring-rose-200", dot: "bg-rose-500", ring: "ring-rose-300" },
  teal: { chip: "bg-teal-50 text-teal-800 ring-teal-200", dot: "bg-teal-500", ring: "ring-teal-300" },
  orange: { chip: "bg-orange-50 text-orange-800 ring-orange-200", dot: "bg-orange-500", ring: "ring-orange-300" },
  stone: { chip: "bg-stone-100 text-stone-600 ring-stone-200", dot: "bg-stone-400", ring: "ring-stone-300" },
};

const CATEGORIES = [
  { value: "contract", label: "Contract" },
  { value: "plan", label: "Plans / Drawings" },
  { value: "sof", label: "SOF" },
  { value: "selection", label: "Selections" },
  { value: "approval", label: "Approval" },
  { value: "variation", label: "Variation" },
  { value: "inspection", label: "Inspection" },
  { value: "photo", label: "Site Photo" },
  { value: "invoice", label: "Invoice" },
  { value: "other", label: "Other" },
];

const catLabel = (v?: string) => CATEGORIES.find((c) => c.value === v)?.label || v || "Document";
const phaseMeta = (v?: string) => {
  const key = v ? LEGACY_PHASE_TO_STAGE[v] || v : "";
  return DOC_PHASES.find((p) => p.value === key);
};

function fmtBytes(n = 0) {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

function fmtDate(iso?: string) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return iso;
  }
}

function fileKind(d: ProjectDocument): "pdf" | "image" | "sheet" | "word" | "zip" | "file" {
  const name = (d.file_name || d.title || "").toLowerCase();
  if (d.is_pdf || d.mime_type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (d.is_image || (d.mime_type || "").startsWith("image/") || /\.(png|jpe?g|gif|webp|avif)$/.test(name)) return "image";
  if (/\.(xlsx?|csv)$/.test(name)) return "sheet";
  if (/\.(docx?|rtf)$/.test(name)) return "word";
  if (/\.(zip|rar|7z)$/.test(name)) return "zip";
  return "file";
}

const KIND_STYLE: Record<string, { label: string; cls: string }> = {
  pdf: { label: "PDF", cls: "from-rose-50 to-rose-100 text-rose-700 ring-rose-200" },
  image: { label: "IMG", cls: "from-violet-50 to-violet-100 text-violet-700 ring-violet-200" },
  sheet: { label: "XLS", cls: "from-emerald-50 to-emerald-100 text-emerald-700 ring-emerald-200" },
  word: { label: "DOC", cls: "from-sky-50 to-sky-100 text-sky-700 ring-sky-200" },
  zip: { label: "ZIP", cls: "from-amber-50 to-amber-100 text-amber-700 ring-amber-200" },
  file: { label: "FILE", cls: "from-stone-50 to-stone-100 text-stone-600 ring-stone-200" },
};

function previewPath(d: ProjectDocument, projectId: string | number) {
  return d.preview_url || `/api/supervisor/projects/${projectId}/documents/${d.id}/file/`;
}

/* ──────────────────────────────────────────────────────────────
   Small UI atoms
────────────────────────────────────────────────────────────── */
function Icon({ name, className = "h-4 w-4" }: { name: string; className?: string }) {
  const p: Record<string, string> = {
    eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zm10 3a3 3 0 100-6 3 3 0 000 6z",
    download: "M12 3v12m0 0l-4-4m4 4l4-4M4 21h16",
    trash: "M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3",
    upload: "M12 16V4m0 0L8 8m4-4l4 4M4 20h16",
    x: "M6 6l12 12M18 6L6 18",
    eyeoff: "M3 3l18 18M10.6 10.6a3 3 0 004.2 4.2M9.9 5.2A9.8 9.8 0 0112 5c6.5 0 10 7 10 7a17 17 0 01-3.2 4M6.2 6.3A17 17 0 002 12s3.5 7 10 7a9.6 9.6 0 004-.9",
    folder: "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z",
    sparkle: "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3z",
    ext: "M14 4h6v6m0-6L10 14M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5",
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={p[name] || p.folder} />
    </svg>
  );
}

/** Accepts a stage key (any of the 12) or a legacy phase (sof | internal | windows). */
export function PhaseChip({ phase, className }: { phase?: string; className?: string }) {
  const meta = phaseMeta(phase);
  if (!meta) return null;
  const t = TONES[meta.tone || "stone"];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", t.chip, className)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", t.dot)} />
      {meta.label}
    </span>
  );
}

function FileTile({ doc, projectId, size = "md" }: { doc: ProjectDocument; projectId: string | number; size?: "md" | "lg" }) {
  const kind = fileKind(doc);
  const k = KIND_STYLE[kind];
  const [thumb, setThumb] = useState<string | null>(null);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    if (kind === "image") {
      apiBlob(previewPath(doc, projectId))
        .then(({ blob }) => {
          if (cancelled) return;
          url = URL.createObjectURL(blob);
          setThumb(url);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc.id, kind, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const dim = size === "lg" ? "h-16 w-16" : "h-12 w-12";
  if (thumb) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={thumb} alt="" className={cn(dim, "shrink-0 rounded-xl object-cover ring-1 ring-stone-200")} />;
  }
  return (
    <div className={cn(dim, "relative flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-[11px] font-bold tracking-wider ring-1 ring-inset", k.cls)}>
      {k.label}
      <span className="absolute right-0 top-0 h-3 w-3 rounded-bl-md rounded-tr-xl bg-white/70" />
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────
   Preview modal — PDFs render inline from an authenticated blob
────────────────────────────────────────────────────────────── */
export function DocumentPreviewModal({
  doc,
  projectId,
  onClose,
}: {
  doc: ProjectDocument;
  projectId: string | number;
  onClose: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [error, setError] = useState("");
  const kind = fileKind(doc);
  const canInline = kind === "pdf" || kind === "image";

  useEffect(() => {
    let revoked: string | null = null;
    let cancelled = false;
    if (!canInline) return;
    apiBlob(previewPath(doc, projectId))
      .then(({ blob }) => {
        if (cancelled) return;
        // Force the right type so the browser's PDF viewer kicks in even if the server guessed wrong.
        const typed = kind === "pdf" && blob.type !== "application/pdf" ? new Blob([blob], { type: "application/pdf" }) : blob;
        revoked = URL.createObjectURL(typed);
        setBlob(typed);
        setUrl(revoked);
      })
      .catch((e) => !cancelled && setError(e?.message || "Could not load this file"));
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [doc.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  async function download() {
    try {
      const b = blob ? { blob, filename: doc.file_name || "" } : await apiBlob(`${previewPath(doc, projectId)}?download=1`);
      saveBlob(b.blob, doc.file_name || b.filename || `${doc.title}.pdf`);
    } catch (e: any) {
      setError(e?.message || "Download failed");
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-stretch justify-center bg-stone-950/70 p-0 backdrop-blur-sm sm:p-6" onClick={onClose} role="dialog" aria-modal="true" aria-label={doc.title}>
      <div className="flex h-full w-full max-w-6xl flex-col overflow-hidden bg-white shadow-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex flex-wrap items-center gap-3 border-b border-stone-200 bg-gradient-to-r from-stone-50 to-white px-5 py-3.5">
          <FileTile doc={doc} projectId={projectId} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-display text-base font-semibold text-stone-900">{doc.title}</h3>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
              <PhaseChip phase={docStage(doc)} />
              <span>{catLabel(doc.category)}</span>
              {doc.file_size ? <span>· {fmtBytes(doc.file_size)}</span> : null}
              <span>· {fmtDate(doc.created_at)}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {url && (
              <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 transition hover:bg-stone-50">
                <Icon name="ext" className="h-3.5 w-3.5" /> New tab
              </a>
            )}
            <button onClick={download} className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-stone-800">
              <Icon name="download" className="h-3.5 w-3.5" /> Download
            </button>
            <button onClick={onClose} aria-label="Close" className="rounded-xl p-2 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900">
              <Icon name="x" className="h-5 w-5" />
            </button>
          </div>
        </header>

        <div className="relative flex-1 bg-stone-100">
          {error ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
              <div className="text-sm font-medium text-rose-700">{error}</div>
              <button onClick={download} className="text-xs font-semibold text-stone-600 underline">Try downloading instead</button>
            </div>
          ) : !canInline ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <FileTile doc={doc} projectId={projectId} size="lg" />
              <p className="max-w-sm text-sm text-stone-600">This file type can’t be previewed in the browser. Download it to open it on your device.</p>
              <button onClick={download} className="rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white">Download file</button>
            </div>
          ) : !url ? (
            <div className="flex h-full items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-stone-300 border-t-[var(--rc-gold)]" />
            </div>
          ) : kind === "pdf" ? (
            <iframe title={doc.title} src={`${url}#view=FitH&toolbar=1&navpanes=0`} className="h-full w-full border-0 bg-white" />
          ) : (
            <div className="flex h-full items-center justify-center overflow-auto p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={doc.title} className="max-h-full max-w-full rounded-xl object-contain shadow-lg" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Preview an in-memory PDF (e.g. a freshly generated selection schedule). */
export function BlobPdfModal({ blob, title, filename, onClose }: { blob: Blob; title: string; filename: string; onClose: () => void }) {
  const url = useMemo(() => URL.createObjectURL(new Blob([blob], { type: "application/pdf" })), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[100] flex items-stretch justify-center bg-stone-950/70 p-0 backdrop-blur-sm sm:p-6" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex h-full w-full max-w-6xl flex-col overflow-hidden bg-white shadow-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-stone-200 bg-gradient-to-r from-stone-50 to-white px-5 py-3.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-rose-50 to-rose-100 text-[11px] font-bold text-rose-700 ring-1 ring-inset ring-rose-200">PDF</div>
          <h3 className="min-w-0 flex-1 truncate font-display text-base font-semibold text-stone-900">{title}</h3>
          <button onClick={() => saveBlob(blob, filename)} className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-stone-800">
            <Icon name="download" className="h-3.5 w-3.5" /> Download
          </button>
          <button onClick={onClose} aria-label="Close" className="rounded-xl p-2 text-stone-500 hover:bg-stone-100"><Icon name="x" className="h-5 w-5" /></button>
        </header>
        <iframe title={title} src={`${url}#view=FitH&navpanes=0`} className="h-full w-full flex-1 border-0 bg-stone-100" />
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────
   Document card
────────────────────────────────────────────────────────────── */
function DocumentCard({
  doc,
  projectId,
  staff,
  busy,
  onOpen,
  onDownload,
  onDelete,
  onPhase,
  onToggleVisible,
  viewStage,
}: {
  doc: ProjectDocument;
  projectId: string | number;
  staff: boolean;
  busy: boolean;
  /** phase tab currently being viewed — used to flag documents carried forward from earlier phases */
  viewStage?: string;
  onOpen: () => void;
  onDownload: () => void;
  onDelete: () => void;
  onPhase: (phase: string) => void;
  onToggleVisible: () => void;
}) {
  const hidden = doc.is_client_visible === false;
  const origin = docStage(doc);
  const carried = !!viewStage && viewStage !== "all" && origin !== viewStage;
  return (
    <article className={cn("group relative flex flex-col gap-3 rounded-2xl border bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_30px_-12px_rgba(28,25,23,0.18)]", hidden ? "border-dashed border-stone-300" : "border-stone-200 hover:border-[var(--rc-gold)]/50", busy && "opacity-60")}>
      <div className="flex items-start gap-3">
        <button onClick={onOpen} className="shrink-0 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rc-gold)]" aria-label={`Preview ${doc.title}`}>
          <FileTile doc={doc} projectId={projectId} />
        </button>
        <div className="min-w-0 flex-1">
          <button onClick={onOpen} className="block w-full truncate text-left text-sm font-semibold text-stone-900 hover:text-[var(--rc-gold-muted)]" title={doc.title}>
            {doc.title}
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <PhaseChip phase={origin} />
            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600">{catLabel(doc.category)}</span>
            {carried && (
              <span className="rounded-full bg-stone-900/5 px-2 py-0.5 text-[11px] font-medium text-stone-500" title={`Attached to ${phaseMeta(origin)?.full}. Carried forward into this phase.`}>
                ↳ from {phaseMeta(origin)?.label}
              </span>
            )}
            {staff && hidden && (
              <span className="inline-flex items-center gap-1 rounded-full bg-stone-900 px-2 py-0.5 text-[11px] font-medium text-white">
                <Icon name="eyeoff" className="h-3 w-3" /> Staff only
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="text-[11px] text-stone-400">
        {[fmtDate(doc.created_at), doc.file_size ? fmtBytes(doc.file_size) : doc.file_size_display, doc.uploaded_by_name && `by ${doc.uploaded_by_name}`].filter(Boolean).join(" · ")}
      </div>

      {doc.description && <p className="line-clamp-2 text-xs text-stone-500">{doc.description}</p>}

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3">
        <button onClick={onOpen} className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-stone-700">
          <Icon name="eye" className="h-3.5 w-3.5" /> View
        </button>
        <button onClick={onDownload} className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50">
          <Icon name="download" className="h-3.5 w-3.5" /> Save
        </button>

        {staff && (
          <>
            <select
              value={origin}
              onChange={(e) => onPhase(e.target.value)}
              disabled={busy}
              aria-label="Attached to phase"
              title="Attached to phase"
              className="ml-auto max-w-[9.5rem] rounded-lg border border-stone-200 bg-stone-50 px-2 py-1.5 text-xs font-medium text-stone-700 focus:border-[var(--rc-gold)] focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)]"
            >
              {DOC_PHASES.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </select>
            <button onClick={onToggleVisible} disabled={busy} title={hidden ? "Share with client" : "Hide from client"} className="rounded-lg border border-stone-200 p-1.5 text-stone-500 transition hover:bg-stone-50 hover:text-stone-900">
              <Icon name={hidden ? "eyeoff" : "eye"} className="h-4 w-4" />
            </button>
            <button onClick={onDelete} disabled={busy} title="Delete" className="rounded-lg border border-transparent p-1.5 text-stone-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600">
              <Icon name="trash" className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/* ──────────────────────────────────────────────────────────────
   Main component (used by Admin/Supervisor and Client)
────────────────────────────────────────────────────────────── */
export function DocumentVault({
  projectId,
  canUpload = true,
  canDelete = true,
  title = "Documents",
  mode = "staff",
  initialPhase = "all",
  initialStage,
}: {
  projectId: string | number;
  canUpload?: boolean;
  canDelete?: boolean;
  title?: string;
  mode?: "staff" | "client";
  /** @deprecated use initialStage */
  initialPhase?: "all" | "sof" | "internal";
  /** any of the 12 stage keys, or "all" */
  initialStage?: string;
}) {
  const staff = mode === "staff";
  const [docs, setDocs] = useState<ProjectDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const startTab = initialStage || (initialPhase !== "all" ? LEGACY_PHASE_TO_STAGE[initialPhase] : "") || "all";
  const [tab, setTab] = useState<string>(startTab);
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<ProjectDocument | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [generating, setGenerating] = useState<string | null>(null);

  // upload form
  const [showUpload, setShowUpload] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [docTitle, setDocTitle] = useState("");
  const [category, setCategory] = useState("other");
  const [phase, setPhase] = useState<string>(stageIndex(startTab) >= 0 ? startTab : STAGE_ORDER[0]);
  const [pdfStage, setPdfStage] = useState<string>(stageIndex(startTab) >= 0 ? startTab : "sof_external");
  const [clientVisible, setClientVisible] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const flash = useCallback((text: string, tone: "ok" | "err" = "ok") => {
    setToast({ text, tone });
    window.setTimeout(() => setToast(null), 3500);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<any>(`/api/supervisor/projects/${projectId}/documents/`);
      const list: ProjectDocument[] = Array.isArray(data) ? data : data?.results || [];
      setDocs(staff ? list : list.filter((d) => d.is_client_visible !== false));
    } catch (e: any) {
      setError(e?.message || "Could not load documents");
      setDocs([]);
    } finally {
      setLoading(false);
    }
  }, [projectId, staff]);

  useEffect(() => {
    if (projectId) load();
  }, [projectId, load]);

  // Each phase tab = documents attached to it PLUS those carried forward from earlier phases
  // (for clients: only from approved phases — the server decides via visible_in_stages).
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: docs.length };
    DOC_PHASES.forEach((p) => {
      c[p.value] = docs.filter((d) => visibleIn(d, p.value)).length;
    });
    return c;
  }, [docs]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter((d) => {
      if (tab !== "all" && !visibleIn(d, tab)) return false;
      if (!q) return true;
      return [d.title, d.file_name, d.category, d.description].some((x) => (x || "").toLowerCase().includes(q));
    });
  }, [docs, tab, query]);

  /* ───────── actions ───────── */
  function pickFile(f: File | null) {
    setFile(f);
    if (f && !docTitle) setDocTitle(f.name.replace(/\.[^/.]+$/, ""));
    if (f && /\.pdf$/i.test(f.name) && category === "other") setCategory("plan");
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return flash("Choose a file to upload.", "err");
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", docTitle || file.name.replace(/\.[^/.]+$/, ""));
      fd.append("category", category);
      fd.append("stage_key", phase);
      fd.append("is_client_visible", clientVisible ? "true" : "false");
      await apiFetch(`/api/supervisor/projects/${projectId}/documents/`, { method: "POST", body: fd });
      setFile(null);
      setDocTitle("");
      setCategory("other");
      if (inputRef.current) inputRef.current.value = "";
      setShowUpload(false);
      setTab(phase);
      flash(`Document attached to ${phaseMeta(phase)?.full || "phase"}.`);
      await load();
    } catch (err: any) {
      flash(err?.message || "Upload failed", "err");
    } finally {
      setUploading(false);
    }
  }

  async function patchDoc(d: ProjectDocument, body: Record<string, unknown>, okText: string) {
    setBusyId(d.id);
    try {
      const updated = await apiFetch<ProjectDocument>(`/api/supervisor/projects/${projectId}/documents/${d.id}/`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setDocs((prev) => prev.map((x) => (x.id === d.id ? { ...x, ...updated } : x)));
      flash(okText);
    } catch (e: any) {
      flash(e?.message || "Update failed", "err");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(d: ProjectDocument) {
    if (!confirm(`Delete “${d.title}”? This can’t be undone.`)) return;
    setBusyId(d.id);
    try {
      await apiFetch(`/api/supervisor/projects/${projectId}/documents/${d.id}/`, { method: "DELETE" });
      setDocs((prev) => prev.filter((x) => x.id !== d.id));
      flash("Document deleted.");
    } catch (e: any) {
      flash(e?.message || "Could not delete", "err");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDownload(d: ProjectDocument) {
    try {
      const { blob, filename } = await apiBlob(`${previewPath(d, projectId)}?download=1`);
      saveBlob(blob, d.file_name || filename || d.title);
    } catch (e: any) {
      flash(e?.message || "Download failed", "err");
    }
  }

  async function generatePdf(kind: string) {
    // kind: "all" | "consolidated" | any of the 12 stage keys
    setGenerating(kind);
    try {
      const body: Record<string, string> =
        kind === "all" ? { mode: "by_phase" } : kind === "consolidated" ? { mode: "consolidated" } : { stage: kind };
      const res = await apiFetch<{ document: ProjectDocument }>(`/api/supervisor/projects/${projectId}/selections-pdf/`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      await load();
      if (res?.document) setTab(docStage(res.document));
      flash("Selection PDF generated and attached to its phase.");
      if (res?.document) setPreview(res.document);
    } catch (e: any) {
      flash(e?.message || "PDF generation failed", "err");
    } finally {
      setGenerating(null);
    }
  }

  // Staff get all 12 phases; clients only see phases that actually hold something for them.
  const tabs = [
    { key: "all", label: "All", tone: "stone" },
    ...DOC_PHASES.filter((p) => staff || (counts[p.value] ?? 0) > 0 || tab === p.value).map((p) => ({
      key: p.value,
      label: p.label,
      tone: p.tone,
    })),
  ];

  return (
    <section className="overflow-hidden rounded-3xl border border-stone-200 bg-gradient-to-b from-white to-stone-50/60 shadow-[0_1px_2px_rgba(28,25,23,0.04)]">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 px-6 pt-6">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--rc-gold-muted)]">Document vault</p>
          <h3 className="mt-0.5 font-display text-xl font-semibold text-stone-900">{title}</h3>
          <p className="mt-1 max-w-xl text-sm text-stone-500">
            {staff ? "Attach every file to one of the 12 phases. It then piles up into each later phase once its phase is approved. Clients only see what you mark visible." : "Everything shared with you for this build, organised by phase. Documents from approved phases carry forward."}
          </p>
        </div>
        {staff && canUpload && (
          <button
            onClick={() => setShowUpload((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-b from-[#d4b03a] to-[var(--rc-gold)] px-4 py-2.5 text-sm font-semibold text-stone-900 shadow-[0_6px_18px_-6px_rgba(201,162,39,0.6)] transition hover:-translate-y-0.5 hover:brightness-105"
          >
            <Icon name={showUpload ? "x" : "upload"} className="h-4 w-4" />
            {showUpload ? "Close" : "Upload"}
          </button>
        )}
      </div>

      {/* Upload panel */}
      {staff && canUpload && showUpload && (
        <form onSubmit={handleUpload} className="mx-6 mt-5 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files?.[0] || null); }}
            onClick={() => inputRef.current?.click()}
            className={cn("flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-7 text-center transition", dragging ? "border-[var(--rc-gold)] bg-[var(--rc-gold-soft)]" : "border-stone-300 bg-stone-50 hover:border-[var(--rc-gold)]/60 hover:bg-[var(--rc-gold-soft)]/40")}
          >
            <Icon name="upload" className="h-6 w-6 text-stone-400" />
            {file ? (
              <div className="text-sm font-medium text-stone-900">{file.name} <span className="font-normal text-stone-400">· {fmtBytes(file.size)}</span></div>
            ) : (
              <div className="text-sm text-stone-600"><span className="font-semibold text-stone-900">Drop a file here</span> or click to browse</div>
            )}
            <div className="text-xs text-stone-400">PDF, images, Word, Excel, DWG, ZIP</div>
            <input ref={inputRef} type="file" hidden accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.dwg,.zip" onChange={(e) => pickFile(e.target.files?.[0] || null)} />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-stone-600">
              Title
              <input value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder={file?.name || "Document title"} className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm font-normal text-stone-900 focus:border-[var(--rc-gold)] focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)]" />
            </label>
            <label className="block text-xs font-semibold text-stone-600">
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm font-normal text-stone-900 focus:border-[var(--rc-gold)] focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)]">
                {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </label>
          </div>

          <div className="mt-4">
            <div className="text-xs font-semibold text-stone-600">Attach to phase <span className="font-normal text-stone-400">· shows here and in every later phase</span></div>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {DOC_PHASES.map((p) => {
                const on = phase === p.value;
                const t = TONES[p.tone];
                return (
                  <button type="button" key={p.value} onClick={() => setPhase(p.value)} className={cn("inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition", on ? cn("bg-white ring-2", t.ring, "border-transparent text-stone-900 shadow-sm") : "border-stone-200 bg-white text-stone-600 hover:border-stone-300")}>
                    <span className={cn("h-2 w-2 rounded-full", t.dot)} /> {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-stone-700">
              <button type="button" role="switch" aria-checked={clientVisible} onClick={() => setClientVisible((v) => !v)} className={cn("relative h-6 w-11 rounded-full transition", clientVisible ? "bg-emerald-500" : "bg-stone-300")}>
                <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", clientVisible ? "left-[1.375rem]" : "left-0.5")} />
              </button>
              Visible to client
            </label>
            <button type="submit" disabled={uploading || !file} className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40">
              {uploading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
              {uploading ? "Uploading…" : "Upload document"}
            </button>
          </div>
        </form>
      )}

      {/* Generate PDFs (staff) */}
      {staff && (
        <div className="mx-6 mt-5 flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--rc-gold)]/25 bg-[var(--rc-gold-soft)] px-4 py-3">
          <div className="mr-1 flex items-center gap-2 text-sm font-semibold text-stone-800">
            <Icon name="sparkle" className="h-4 w-4 text-[var(--rc-gold-muted)]" /> Selection PDFs
          </div>
          <select
            value={pdfStage}
            onChange={(e) => setPdfStage(e.target.value)}
            aria-label="Phase for the selection PDF"
            className="rounded-lg border border-white/70 bg-white/80 px-2.5 py-1.5 text-xs font-semibold text-stone-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)]"
          >
            {DOC_PHASES.map((p) => <option key={p.value} value={p.value}>{p.full}</option>)}
          </select>
          <button onClick={() => generatePdf(pdfStage)} disabled={!!generating} className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-stone-700 disabled:opacity-50">
            {generating === pdfStage && <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
            Generate for this phase
          </button>
          {([["all", "All phases"], ["consolidated", "SIT consolidated"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => generatePdf(k)} disabled={!!generating} className="inline-flex items-center gap-1.5 rounded-lg border border-white/70 bg-white/80 px-3 py-1.5 text-xs font-semibold text-stone-800 shadow-sm transition hover:bg-white disabled:opacity-50">
              {generating === k && <span className="h-3 w-3 animate-spin rounded-full border-2 border-stone-300 border-t-stone-700" />}
              {l}
            </button>
          ))}
          <span className="ml-auto hidden text-[11px] text-stone-500 md:inline">Attached to its phase and shared with the client.</span>
        </div>
      )}

      {/* Phase tabs + search */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-6 pb-0">
        <div className="-mb-px flex max-w-full gap-1 overflow-x-auto" role="tablist">
          {tabs.map((t) => {
            const on = tab === t.key;
            return (
              <button key={t.key} role="tab" aria-selected={on} onClick={() => setTab(t.key)} className={cn("inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 pb-3 pt-1 text-sm font-medium transition", on ? "border-[var(--rc-gold)] text-stone-900" : "border-transparent text-stone-500 hover:text-stone-800")}>
                {t.key !== "all" && <span className={cn("h-2 w-2 rounded-full", TONES[t.tone].dot)} />}
                {t.label}
                <span className={cn("rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums", on ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-500")}>{counts[t.key] ?? 0}</span>
              </button>
            );
          })}
        </div>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search documents…" className="mb-3 w-full rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-sm placeholder:text-stone-400 focus:border-[var(--rc-gold)] focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)] sm:w-56" />
      </div>

      {tab !== "all" && (
        <p className="px-6 pt-4 text-xs text-stone-500">
          Showing <strong className="font-semibold text-stone-700">{phaseMeta(tab)?.full}</strong> documents, plus everything carried forward from {staff ? "earlier phases" : "earlier approved phases"}.
        </p>
      )}

      {/* Body */}
      <div className="p-6">
        {error && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
            <button onClick={load} className="font-semibold underline">Retry</button>
          </div>
        )}

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[1, 2, 3].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-stone-100" />)}
          </div>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-stone-300 bg-white/60 px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-400"><Icon name="folder" className="h-6 w-6" /></div>
            <div className="text-sm font-semibold text-stone-800">{query ? "No documents match your search" : tab === "all" ? "No documents yet" : "Nothing in this phase yet"}</div>
            <p className="max-w-xs text-xs text-stone-500">{staff ? "Upload a file and attach it to a phase, or generate a selection PDF above." : "Documents appear here as each phase is approved."}</p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {visible.map((d) => (
              <DocumentCard
                key={d.id}
                doc={d}
                viewStage={tab}
                projectId={projectId}
                staff={staff}
                busy={busyId === d.id}
                onOpen={() => setPreview(d)}
                onDownload={() => handleDownload(d)}
                onDelete={() => canDelete && handleDelete(d)}
                onPhase={(p) => patchDoc(d, { stage_key: p }, `Attached to ${phaseMeta(p)?.full}.`)}
                onToggleVisible={() => patchDoc(d, { is_client_visible: d.is_client_visible === false }, d.is_client_visible === false ? "Shared with client." : "Hidden from client.")}
              />
            ))}
          </div>
        )}
      </div>

      {toast && (
        <div className={cn("fixed bottom-6 left-1/2 z-[110] -translate-x-1/2 rounded-full px-5 py-2.5 text-sm font-medium text-white shadow-xl", toast.tone === "ok" ? "bg-stone-900" : "bg-rose-600")} role="status">
          {toast.text}
        </div>
      )}

      {preview && <DocumentPreviewModal doc={preview} projectId={projectId} onClose={() => setPreview(null)} />}
    </section>
  );
}

export default DocumentVault;