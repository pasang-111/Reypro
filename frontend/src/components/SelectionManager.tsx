"use client";

/**
 * Staff Selection Inspector + full CRUD from the portal.
 * - List / filter by phase + approval
 * - Create / edit / delete selection lines
 * - Multiple images per colour (upload, label, set primary, delete)
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { cn, formatMoney, mediaUrl } from "@/lib/api";
import { getAccessToken } from "@/lib/auth-storage";
import { PHASE_LABELS, PHASE_ORDER, normalizePhase, type SelectionPhase } from "@/lib/types";
import { PHASE_TO_STAGE } from "@/lib/stages";
import { API_BASE } from "@/lib/api";

const API = API_BASE;

function authHeaders(json = true): HeadersInit {
  if (typeof window === "undefined") return {};
  const token = getAccessToken("staff");
  const h: Record<string, string> = {};
  if (json) h["Content-Type"] = "application/json";
  if (token) h["Authorization"] = `Bearer ${token}`;
  return h;
}

type SelectionImage = {
  id: number;
  colour_label?: string;
  is_primary?: boolean;
  sort_order?: number;
  image_url?: string;
  display_url?: string;
  image?: string;
};

type SelectionRow = {
  id: number;
  name: string;
  category?: string;
  category_label?: string;
  phase?: string;
  colour?: string;
  finish?: string;
  supplier?: string;
  product_code?: string;
  unit_price?: number | null;
  quantity?: number;
  unit?: string;
  is_approved?: boolean;
  image_url?: string;
  display_image_url?: string;
  description?: string;
  line_notes?: string;
  notes?: string;
  selection_category?: { id: number; label: string; phase?: string } | null;
  images?: SelectionImage[];
};

type FormState = {
  name: string;
  category: string;
  phase: string;
  colour: string;
  finish: string;
  supplier: string;
  product_code: string;
  unit_price: string;
  quantity: string;
  unit: string;
  description: string;
  line_notes: string;
  image_url: string;
};

const emptyForm = (): FormState => ({
  name: "",
  category: "other",
  phase: "internal",
  colour: "",
  finish: "",
  supplier: "",
  product_code: "",
  unit_price: "",
  quantity: "1",
  unit: "ea",
  description: "",
  line_notes: "",
  image_url: "",
});

const CATEGORY_OPTIONS = [
  { value: "sof", label: "SOF" },
  { value: "kitchen", label: "Kitchen" },
  { value: "stone", label: "Stone" },
  { value: "tiles", label: "Tiles" },
  { value: "flooring", label: "Flooring" },
  { value: "wall_colour", label: "Wall Colour" },
  { value: "doors", label: "Doors" },
  { value: "garage_door", label: "Garage Door" },
  { value: "stairs", label: "Stairs" },
  
  { value: "other", label: "Other" },
];

const PHASE_ACCENT: Record<string, string> = {
  sof: "from-stone-800 to-stone-600",
  internal: "from-amber-700 to-amber-500",
  windows: "from-sky-700 to-sky-500",
  other: "from-stone-500 to-stone-400",
};

function imgSrc(img?: SelectionImage | null, fallback?: string) {
  if (!img) return mediaUrl(fallback || "");
  return mediaUrl(img.display_url || img.image_url || img.image || fallback || "");
}

export function SelectionManager({
  projectId,
  brandSlug,
  selectionItems: initialItems,
}: {
  projectId: string;
  brandSlug?: string;
  selectionItems?: SelectionRow[];
}) {
  const [items, setItems] = useState<SelectionRow[]>(initialItems || []);
  const [loading, setLoading] = useState(!initialItems?.length);
  const [phaseFilter, setPhaseFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "approved" | "pending">("all");
  const [busyId, setBusyId] = useState<number | null>(null);
  /** stage_key -> status; a line counts as approved when its phase stage is approved */
  const [stageStatus, setStageStatus] = useState<Record<string, string>>({});
  const isApproved = (it: SelectionRow) =>
    !!it.is_approved ||
    ["approved", "overridden"].includes(
      stageStatus[PHASE_TO_STAGE[normalizePhase(it.phase || it.category)] || ""] || ""
    );
  const [msg, setMsg] = useState("");

  // CRUD modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SelectionRow | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);

  // Colour images drawer
  const [galleryItem, setGalleryItem] = useState<SelectionRow | null>(null);
  const [colourLabel, setColourLabel] = useState("");
  const [colourFiles, setColourFiles] = useState<FileList | null>(null);
  const [colourUrl, setColourUrl] = useState("");
  const [uploadingImages, setUploadingImages] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setMsg("");
    try {
      const [selRes, projRes] = await Promise.all([
        fetch(`${API}/api/supervisor/projects/${projectId}/selections/`, {
          headers: authHeaders(),
        }),
        fetch(`${API}/api/supervisor/projects/${projectId}/`, {
          headers: authHeaders(),
        }),
      ]);
      let list: SelectionRow[] = [];
      if (selRes.ok) {
        const data = await selRes.json();
        list = Array.isArray(data)
          ? data
          : data.results || data.items || data.selection_items || [];
      }
      let projData: any = null;
      if (projRes.ok) {
        try {
          projData = await projRes.json();
        } catch {
          projData = null;
        }
      }
      const stMap: Record<string, string> = {};
      (projData?.approval_stages || []).forEach((s: any) => {
        if (s?.stage_key) stMap[s.stage_key] = s.status;
      });
      setStageStatus(stMap);
      if ((!list || list.length === 0) && projData) {
        list = projData.selection_items || projData.selections || [];
      }
      if (!selRes.ok && !projRes.ok) {
        throw new Error("Could not load selections — check staff login");
      }
      setItems(list || []);
    } catch (e: any) {
      setMsg(e.message || "Load failed");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (!initialItems?.length) load();
    else setItems(initialItems);
  }, [load, initialItems]);

  const normalised = useMemo(() => {
    return items.map((it) => {
      // Always canonical: sof | internal | windows (matches the API)
      const phase = normalizePhase(
        it.phase || it.selection_category?.phase || it.category
      );
      return { ...it, phase };
    });
  }, [items]);

  const filtered = useMemo(() => {
    return normalised.filter((it) => {
      if (phaseFilter !== "all" && it.phase !== phaseFilter) return false;
      if (statusFilter === "approved" && !isApproved(it)) return false;
      if (statusFilter === "pending" && isApproved(it)) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalised, phaseFilter, statusFilter, stageStatus]);

  const grouped = useMemo(() => {
    const map: Record<string, SelectionRow[]> = {
      sof: [],
      internal: [],
      windows: [],
    };
    for (const it of filtered) {
      const p = (it.phase as string) in map ? (it.phase as string) : "internal";
      map[p].push(it);
    }
    return map;
  }, [filtered]);

  const counts = useMemo(() => {
    const total = normalised.length;
    const approved = normalised.filter((i) => isApproved(i)).length;
    return { total, approved, pending: total - approved };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalised, stageStatus]);

  function openCreate(phase: string = "internal") {
    setEditing(null);
    setForm({ ...emptyForm(), phase });
    setEditorOpen(true);
  }

  function openEdit(item: SelectionRow) {
    setEditing(item);
    setForm({
      name: item.name || "",
      category: item.category || "other",
      phase: normalizePhase(item.phase),
      colour: item.colour || "",
      finish: item.finish || "",
      supplier: item.supplier || "",
      product_code: item.product_code || "",
      unit_price: item.unit_price != null ? String(item.unit_price) : "",
      quantity: item.quantity != null ? String(item.quantity) : "1",
      unit: item.unit || "ea",
      description: item.description || "",
      line_notes: item.line_notes || item.notes || "",
      image_url: item.image_url || "",
    });
    setEditorOpen(true);
  }

  async function saveItem(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      setMsg("Name is required");
      return;
    }
    setSaving(true);
    setMsg("");
    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      category: form.category,
      colour: form.colour,
      finish: form.finish,
      supplier: form.supplier,
      product_code: form.product_code,
      description: form.description,
      line_notes: form.line_notes,
      image_url: form.image_url,
      unit: form.unit || "ea",
      quantity: parseFloat(form.quantity) || 1,
    };
    if (form.unit_price !== "") {
      const n = parseFloat(form.unit_price);
      if (!Number.isNaN(n)) payload.unit_price = n;
    }
    // phase hint for category resolution on create
    payload.phase = form.phase;

    try {
      if (editing) {
        const res = await fetch(
          `${API}/api/supervisor/projects/${projectId}/selections/${editing.id}/`,
          {
            method: "PATCH",
            headers: authHeaders(),
            body: JSON.stringify(payload),
          }
        );
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.detail || "Update failed");
        }
        setMsg("Selection updated.");
      } else {
        const res = await fetch(
          `${API}/api/supervisor/projects/${projectId}/selections/`,
          {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify(payload),
          }
        );
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.detail || "Create failed");
        }
        setMsg("Selection added.");
      }
      setEditorOpen(false);
      setEditing(null);
      await load();
    } catch (err: any) {
      setMsg(err.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function deleteItem(item: SelectionRow) {
    if (!confirm(`Delete “${item.name}”? This cannot be undone.`)) return;
    setBusyId(item.id);
    setMsg("");
    try {
      const res = await fetch(
        `${API}/api/supervisor/projects/${projectId}/selections/${item.id}/`,
        { method: "DELETE", headers: authHeaders() }
      );
      if (!res.ok && res.status !== 204) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Delete failed");
      }
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      if (galleryItem?.id === item.id) setGalleryItem(null);
      setMsg("Selection deleted.");
    } catch (e: any) {
      setMsg(e.message || "Delete failed");
    } finally {
      setBusyId(null);
    }
  }

  async function toggleApprove(item: SelectionRow) {
    setBusyId(item.id);
    setMsg("");
    try {
      const res = await fetch(
        `${API}/api/supervisor/projects/${projectId}/selections/${item.id}/`,
        {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ is_approved: !item.is_approved }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Could not update approval");
      }
      const updated = await res.json().catch(() => null);
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id
            ? { ...x, is_approved: updated?.is_approved ?? !item.is_approved }
            : x
        )
      );
      setMsg(item.is_approved ? "Selection un-approved." : "Selection approved.");
    } catch (e: any) {
      setMsg(e.message || "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  async function openGallery(item: SelectionRow) {
    // Refresh item with images
    try {
      const res = await fetch(
        `${API}/api/supervisor/projects/${projectId}/selections/${item.id}/images/`,
        { headers: authHeaders() }
      );
      if (res.ok) {
        const imgs = await res.json();
        const list = Array.isArray(imgs) ? imgs : imgs.results || [];
        setGalleryItem({ ...item, images: list });
      } else {
        setGalleryItem(item);
      }
    } catch {
      setGalleryItem(item);
    }
    setColourLabel(item.colour || "");
    setColourFiles(null);
    setColourUrl("");
  }

  async function uploadColourImages(e: React.FormEvent) {
    e.preventDefault();
    if (!galleryItem) return;
    if (!colourFiles?.length && !colourUrl.trim()) {
      setMsg("Choose image file(s) or paste an image URL");
      return;
    }
    setUploadingImages(true);
    setMsg("");
    try {
      const fd = new FormData();
      if (colourFiles?.length) {
        Array.from(colourFiles).forEach((f) => fd.append("images", f));
        // Same label applied to each, or one shared
        Array.from(colourFiles).forEach(() =>
          fd.append("colour_labels", colourLabel || "")
        );
      }
      if (colourUrl.trim()) {
        fd.append("image_url", colourUrl.trim());
        fd.append("colour_label", colourLabel || "");
      }
      if (colourLabel) fd.append("colour_label", colourLabel);

      const res = await fetch(
        `${API}/api/supervisor/projects/${projectId}/selections/${galleryItem.id}/images/`,
        {
          method: "POST",
          headers: authHeaders(false),
          body: fd,
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Image upload failed");
      }
      setColourFiles(null);
      setColourUrl("");
      setMsg("Colour image(s) added.");
      await openGallery(galleryItem);
      await load();
    } catch (err: any) {
      setMsg(err.message || "Upload failed");
    } finally {
      setUploadingImages(false);
    }
  }

  async function setPrimaryImage(img: SelectionImage) {
    if (!galleryItem) return;
    setBusyId(img.id);
    try {
      const res = await fetch(
        `${API}/api/supervisor/projects/${projectId}/selections/${galleryItem.id}/images/${img.id}/`,
        {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ is_primary: true }),
        }
      );
      if (!res.ok) throw new Error("Could not set primary");
      await openGallery(galleryItem);
      await load();
    } catch (e: any) {
      setMsg(e.message || "Failed");
    } finally {
      setBusyId(null);
    }
  }

  async function updateColourLabel(img: SelectionImage, label: string) {
    if (!galleryItem) return;
    try {
      const res = await fetch(
        `${API}/api/supervisor/projects/${projectId}/selections/${galleryItem.id}/images/${img.id}/`,
        {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ colour_label: label }),
        }
      );
      if (!res.ok) throw new Error("Could not update colour label");
      await openGallery(galleryItem);
    } catch (e: any) {
      setMsg(e.message || "Failed");
    }
  }

  async function deleteImage(img: SelectionImage) {
    if (!galleryItem) return;
    if (!confirm("Remove this colour image?")) return;
    setBusyId(img.id);
    try {
      const res = await fetch(
        `${API}/api/supervisor/projects/${projectId}/selections/${galleryItem.id}/images/${img.id}/`,
        { method: "DELETE", headers: authHeaders() }
      );
      if (!res.ok && res.status !== 204) throw new Error("Delete failed");
      await openGallery(galleryItem);
      await load();
    } catch (e: any) {
      setMsg(e.message || "Failed");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-xl bg-stone-100" />
        ))}
      </div>
    );
  }

  const phasesToShow =
    phaseFilter === "all"
      ? (["sof", "internal"] as const)
      : ([phaseFilter] as const);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[var(--rc-charcoal)]">
            Client selections
          </h3>
          <p className="mt-0.5 text-sm text-stone-500">
            Full CRUD from the portal · multiple images per colour
            {brandSlug ? ` · ${brandSlug}` : ""}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold text-stone-700">
            {counts.total} total
          </span>
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200">
            {counts.approved} approved
          </span>
          <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
            {counts.pending} pending
          </span>
          <button
            type="button"
            onClick={() => openCreate(phaseFilter === "all" ? "internal" : phaseFilter)}
            className="rounded-full bg-[var(--rc-charcoal)] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:opacity-90"
          >
            + Add selection
          </button>
          <button
            type="button"
            onClick={() => load()}
            className="rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-600"
          >
            Refresh
          </button>
        </div>
      </div>

      {msg && (
        <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-700">
          {msg}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setPhaseFilter("all")}
          className={cn(
            "rounded-full px-3 py-1.5 text-xs font-semibold transition",
            phaseFilter === "all"
              ? "bg-slate-900 text-white"
              : "bg-white text-stone-600 ring-1 ring-stone-200 hover:ring-stone-300"
          )}
        >
          All phases
        </button>
        {PHASE_ORDER.filter((p) => (p as string) !== "other").map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPhaseFilter(p)}
            className={cn(
              "rounded-full px-3 py-1.5 text-xs font-semibold transition",
              phaseFilter === p
                ? "bg-slate-900 text-white"
                : "bg-white text-stone-600 ring-1 ring-stone-200 hover:ring-stone-300"
            )}
          >
            {PHASE_LABELS[p as SelectionPhase]}
            <span className="ml-1 opacity-60">({grouped[p]?.length || 0})</span>
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-stone-200" />
        {(["all", "approved", "pending"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatusFilter(s)}
            className={cn(
              "rounded-full px-3 py-1.5 text-xs font-semibold capitalize transition",
              statusFilter === s
                ? "bg-amber-600 text-white"
                : "bg-white text-stone-600 ring-1 ring-stone-200"
            )}
          >
            {s}
          </button>
        ))}
      </div>

      {/* Grouped lists */}
      {phasesToShow.map((phase) => {
        const list = grouped[phase] || [];
        if (phaseFilter === "all" && list.length === 0) return null;
        return (
          <section key={phase} className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
            <div
              className={cn(
                "flex items-center justify-between bg-gradient-to-r px-4 py-2.5 text-white",
                PHASE_ACCENT[phase] || PHASE_ACCENT.other
              )}
            >
              <h4 className="text-sm font-semibold tracking-wide">
                {PHASE_LABELS[phase as SelectionPhase] || phase}
              </h4>
              <button
                type="button"
                onClick={() => openCreate(phase)}
                className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-semibold hover:bg-white/30"
              >
                + Add
              </button>
            </div>

            {list.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-stone-500">
                No selections in this phase yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="border-b border-stone-100 bg-stone-50 text-[11px] uppercase tracking-wider text-stone-500">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Item</th>
                      <th className="hidden px-3 py-2 font-semibold sm:table-cell">Colour / finish</th>
                      <th className="px-3 py-2 font-semibold">Qty</th>
                      <th className="px-3 py-2 font-semibold">Price</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((it) => {
                      const thumb =
                        mediaUrl(it.display_image_url || it.image_url || "") ||
                        imgSrc(it.images?.[0]);
                      const colour = [it.colour, it.finish].filter(Boolean).join(" / ") || "—";
                      const imgCount = it.images?.length || 0;
                      return (
                        <tr key={it.id} className="border-b border-stone-100 last:border-0">
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-3">
                              <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg bg-stone-100">
                                {thumb ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={thumb} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center text-stone-300">
                                    ·
                                  </div>
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="truncate font-medium text-stone-900">{it.name}</div>
                                <div className="truncate text-[11px] text-stone-500">
                                  {[it.category_label || it.category, it.supplier, it.product_code]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </div>
                                {imgCount > 0 && (
                                  <div className="mt-0.5 text-[10px] text-amber-700">
                                    {imgCount} colour image{imgCount === 1 ? "" : "s"}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="hidden px-3 py-3 text-stone-600 sm:table-cell">{colour}</td>
                          <td className="px-3 py-3 text-stone-600">
                            {it.quantity ?? 1} {it.unit || "ea"}
                          </td>
                          <td className="px-3 py-3 font-medium text-stone-800">
                            {(it.phase === "sof" || it.category === "sof" || it.category === "sof_external")
                              ? <span className="text-xs text-sky-600">Included</span>
                              : it.unit_price != null ? formatMoney(it.unit_price) : "—"}
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                                isApproved(it)
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-900"
                              )}
                            >
                              {isApproved(it) ? "Approved" : "Pending"}
                            </span>
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex flex-wrap justify-end gap-1">
                              <button
                                type="button"
                                disabled={busyId === it.id}
                                onClick={() => toggleApprove(it)}
                                className="rounded-lg border border-stone-200 px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                              >
                                {it.is_approved ? "Unapprove" : "Approve"}
                              </button>
                              <button
                                type="button"
                                onClick={() => openGallery(it)}
                                className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900"
                              >
                                Colours / images
                              </button>
                              <button
                                type="button"
                                onClick={() => openEdit(it)}
                                className="rounded-lg border border-stone-200 px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-50"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={busyId === it.id}
                                onClick={() => deleteItem(it)}
                                className="rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}

      {filtered.length === 0 && (
        <div className="rounded-2xl border border-dashed border-stone-200 bg-stone-50 px-4 py-10 text-center text-sm text-stone-500">
          {counts.total === 0
            ? "No selections submitted yet for this client."
            : "No selections match the current filters."}
          <div className="mt-3">
            <button
              type="button"
              onClick={() => openCreate()}
              className="rounded-full bg-[var(--rc-charcoal)] px-4 py-2 text-xs font-semibold text-white"
            >
              + Add first selection
            </button>
          </div>
        </div>
      )}

      {/* Create / Edit modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">
                {editing ? "Edit selection" : "Add selection"}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100"
              >
                Close
              </button>
            </div>
            <form onSubmit={saveItem} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-stone-600">Name *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-amber-400"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-stone-600">Phase</label>
                  <select
                    value={form.phase}
                    onChange={(e) => setForm((f) => ({ ...f, phase: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  >
                    <option value="sof">SOF</option>
                    <option value="internal">Internal</option>
                    
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-stone-600">Category</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  >
                    {CATEGORY_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-stone-600">Colour</label>
                  <input
                    value={form.colour}
                    onChange={(e) => setForm((f) => ({ ...f, colour: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    placeholder="e.g. Matte Black"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-stone-600">Finish</label>
                  <input
                    value={form.finish}
                    onChange={(e) => setForm((f) => ({ ...f, finish: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-stone-600">Supplier</label>
                  <input
                    value={form.supplier}
                    onChange={(e) => setForm((f) => ({ ...f, supplier: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-stone-600">Product code</label>
                  <input
                    value={form.product_code}
                    onChange={(e) => setForm((f) => ({ ...f, product_code: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-medium text-stone-600">Unit price</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.unit_price}
                    onChange={(e) => setForm((f) => ({ ...f, unit_price: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-stone-600">Qty</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.quantity}
                    onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-stone-600">Unit</label>
                  <input
                    value={form.unit}
                    onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    placeholder="ea"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-stone-600">Description</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-stone-600">Line notes</label>
                <textarea
                  rows={2}
                  value={form.line_notes}
                  onChange={(e) => setForm((f) => ({ ...f, line_notes: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-stone-600">Primary image URL (optional)</label>
                <input
                  value={form.image_url}
                  onChange={(e) => setForm((f) => ({ ...f, image_url: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  placeholder="https://…"
                />
                <p className="mt-1 text-[11px] text-stone-400">
                  After saving, use <strong>Colours / images</strong> to attach multiple photos per colour.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="rounded-xl border border-stone-200 px-4 py-2 text-sm font-medium text-stone-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-[var(--rc-charcoal)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {saving ? "Saving…" : editing ? "Save changes" : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Colour images drawer */}
      {galleryItem && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
              <div>
                <h3 className="font-display text-base font-semibold">Colour images</h3>
                <p className="text-xs text-stone-500 truncate max-w-[240px]">{galleryItem.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setGalleryItem(null)}
                className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100"
              >
                Close
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <p className="text-xs text-stone-500">
                Add one or more photos per colour / finish. Label each image (e.g. “Matte Black”,
                “Brushed Nickel”) so clients and staff see the right variant.
              </p>

              {(galleryItem.images || []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50 px-4 py-8 text-center text-sm text-stone-500">
                  No colour images yet.
                </div>
              ) : (
                <ul className="space-y-3">
                  {(galleryItem.images || []).map((img) => {
                    const src = imgSrc(img);
                    return (
                      <li
                        key={img.id}
                        className="flex gap-3 rounded-xl border border-stone-200 bg-white p-2 shadow-sm"
                      >
                        <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-lg bg-stone-100">
                          {src ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={src} alt="" className="h-full w-full object-cover" />
                          ) : null}
                        </div>
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <input
                            defaultValue={img.colour_label || ""}
                            onBlur={(e) => {
                              if (e.target.value !== (img.colour_label || "")) {
                                updateColourLabel(img, e.target.value);
                              }
                            }}
                            placeholder="Colour label"
                            className="w-full rounded-lg border border-stone-200 px-2 py-1 text-xs"
                          />
                          <div className="flex flex-wrap gap-1">
                            {img.is_primary ? (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                Primary
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === img.id}
                                onClick={() => setPrimaryImage(img)}
                                className="rounded-full border border-stone-200 px-2 py-0.5 text-[10px] font-semibold text-stone-600"
                              >
                                Set primary
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyId === img.id}
                              onClick={() => deleteImage(img)}
                              className="rounded-full border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              <form onSubmit={uploadColourImages} className="space-y-2 rounded-xl border border-stone-200 bg-stone-50 p-3">
                <div className="text-xs font-semibold text-stone-700">Add image(s) for a colour</div>
                <input
                  value={colourLabel}
                  onChange={(e) => setColourLabel(e.target.value)}
                  placeholder="Colour label e.g. Matte Black"
                  className="w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm"
                />
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => setColourFiles(e.target.files)}
                  className="w-full text-xs"
                />
                <div className="text-center text-[10px] text-stone-400">— or URL —</div>
                <input
                  value={colourUrl}
                  onChange={(e) => setColourUrl(e.target.value)}
                  placeholder="https://image-url…"
                  className="w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={uploadingImages}
                  className="w-full rounded-xl bg-[var(--rc-charcoal)] py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {uploadingImages ? "Uploading…" : "Add colour image(s)"}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}