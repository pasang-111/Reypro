"use client";

import { descendants } from "@/lib/categoryTree";
import { ProductBulkBar } from "./ProductBulkBar";
import { ProductMarketInfo, type Insight } from "./ProductMarketInfo";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, formatMoney, cn, mediaUrl, peekCache, storeCache, apiFetchCached } from "@/lib/api";
import { fileToDataUrl } from "@/lib/image";
import {
  PHASE_LABELS,
  PHASE_ORDER,
  normalizePhase,
  type CatalogProduct,
  type SelectionCategory,
  type SelectionPhase,
} from "@/lib/types";
import { Badge, Button, EmptyState, Input, Modal, Select, Textarea } from "@/components/ui/primitives";
import { ProjectScopePicker } from "@/components/admin/ProjectScopePicker";

/* ------------------------------------------------------------------ */
/* Constants & helpers                                                  */
/* ------------------------------------------------------------------ */

const UNITS: { value: string; label: string }[] = [
  { value: "ea", label: "Each" },
  { value: "m2", label: "m²" },
  { value: "lm", label: "Lineal m" },
  { value: "set", label: "Set" },
];

const COLOUR_SUGGESTIONS = [
  "White",
  "Black",
  "Grey",
  "Natural",
  "Chrome",
  "Brushed Nickel",
  "Matte Black",
  "Surfmist",
  "Monument",
  "Dover White",
  "Pearl White",
];

const PHASE_ICONS: Record<string, string> = {
  sof: "🏠",
  internal: "🛋️",
  windows: "🪟",
};

type Toast = { msg: string; tone: "ok" | "err" } | null;

/** One inclusion package's setting for the product in the dialog. */
type Pkg = { code: string; name: string; state: string; price: string; varies: boolean; dirty: boolean };

/** Collect every possible image URL the API may have returned for a product. */
function productImagesList(p: CatalogProduct): string[] {
  const raws: string[] = [];
  const push = (v: unknown) => {
    if (!v) return;
    if (typeof v === "string") {
      const s = v.trim();
      if (s) raws.push(s);
      return;
    }
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      for (const k of ["url", "display_url", "display_image_url", "image_url", "image"]) {
        const x = o[k];
        if (typeof x === "string" && x.trim()) raws.push(x.trim());
      }
    }
  };

  const any = p as any;
  if (Array.isArray(any.images)) any.images.forEach(push);
  if (Array.isArray(any.gallery)) any.gallery.forEach(push);
  push(any.display_image_url);
  push(any.image_url);
  push(any.image);

  const out: string[] = [];
  for (const r of raws) {
    const u = mediaUrl(r);
    if (u && !out.includes(u)) out.push(u);
  }
  return out;
}

function productImage(p: CatalogProduct): string {
  return productImagesList(p)[0] || "";
}

function productCode(p: CatalogProduct): string {
  return (p as any).sku || (p as any).product_code || "";
}

function isPoa(p: CatalogProduct): boolean {
  const v = (p as any).unit_price;
  return v == null || Number(v) === 0;
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return "Something went wrong";
}

function parseColours(raw: any): string[] {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* Small UI pieces                                                      */
/* ------------------------------------------------------------------ */

function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label className="mb-1.5 block text-xs font-semibold text-slate-600">{label}</label>
      {children}
      {error ? (
        <p className="mt-1 text-xs text-rose-600">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-xs text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="sm:col-span-2 border-b border-slate-100 pb-1 text-[11px] font-bold uppercase tracking-widest text-slate-400">
      {children}
    </h3>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string; icon?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5 rounded-xl bg-slate-100 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition",
            value === o.value
              ? "bg-white text-slate-900 shadow-sm"
              : "text-slate-500 hover:text-slate-800"
          )}
        >
          {o.icon ? <span className="mr-1">{o.icon}</span> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-3 text-left"
    >
      <span
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 rounded-full transition",
          checked ? "bg-emerald-500" : "bg-slate-300"
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all",
            checked ? "left-[22px]" : "left-0.5"
          )}
        />
      </span>
      <span className="text-sm text-slate-700">{label}</span>
    </button>
  );
}

function ChipInput({
  chips,
  onChange,
  placeholder,
  suggestions,
}: {
  chips: string[];
  onChange: (c: string[]) => void;
  placeholder?: string;
  suggestions?: string[];
}) {
  const [draft, setDraft] = useState("");

  function add(raw: string) {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) return;
    const next = [...chips];
    parts.forEach((p) => {
      if (!next.some((c) => c.toLowerCase() === p.toLowerCase())) next.push(p);
    });
    onChange(next);
    setDraft("");
  }

  return (
    <div>
      <div className="flex min-h-[42px] flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2 py-1.5 focus-within:border-slate-400">
        {chips.map((c) => (
          <span
            key={c}
            className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-2.5 pr-1 text-xs font-medium text-slate-700"
          >
            {c}
            <button
              type="button"
              aria-label={`Remove ${c}`}
              onClick={() => onChange(chips.filter((x) => x !== c))}
              className="flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            >
              ×
            </button>
          </span>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add(draft);
            }
            if (e.key === "Backspace" && !draft && chips.length) {
              onChange(chips.slice(0, -1));
            }
          }}
          onBlur={() => draft.trim() && add(draft)}
          placeholder={chips.length ? "" : placeholder || "Type and press Enter"}
          className="min-w-[120px] flex-1 border-0 bg-transparent py-1 text-sm outline-none"
        />
      </div>
      {suggestions && suggestions.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {suggestions
            .filter((s) => !chips.some((c) => c.toLowerCase() === s.toLowerCase()))
            .slice(0, 8)
            .map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onChange([...chips, s])}
                className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:border-slate-300 hover:bg-slate-50"
              >
                + {s}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main component                                                       */
/* ------------------------------------------------------------------ */

const emptyForm = {
  name: "",
  description: "",
  supplier: "",
  sku: "",
  phase: "sof" as SelectionPhase,
  selection_category: "" as number | "",
  subcategory: "" as number | "",
  unit_price: "",
  poa: false,
  unit: "ea",
  is_active: true,
  project_ids: [] as number[],
};

export function ProductCatalogAdmin() {
  const [picked, setPicked] = useState<number[]>([]);
  const [insights, setInsights] = useState<Record<string, Insight>>({});
  useEffect(() => {
    apiFetch<Record<string, Insight>>("/api/office/catalogue/product-insights/").then(setInsights).catch(() => {});
  }, []);
  const [items, setItems] = useState<CatalogProduct[]>([]);
  const [categories, setCategories] = useState<SelectionCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [phaseTab, setPhaseTab] = useState<SelectionPhase | "">("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogProduct | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [colours, setColours] = useState<string[]>([]);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  /** Which real colour/finish each photo shows, keyed by the photo's URL (survives reordering/removal). */
  const [imageTags, setImageTags] = useState<Record<string, { finish: number | ""; label: string }>>({});
  const [finishList, setFinishList] = useState<{ id: number; name: string; swatch: string; group: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [filterCat, setFilterCat] = useState<number | "">("");
  const [pkgs, setPkgs] = useState<Pkg[] | null>(null);
  const pkgRequest = useRef(0); // ignore a slow reply for a product you have already closed

  async function loadPackages(productId?: number) {
    const request = ++pkgRequest.current;
    setPkgs(null);
    try {
      const data = await apiFetch<any>(
        productId ? `/api/office/catalogue/products/${productId}/packages/` : "/api/office/packages/"
      );
      const rows: any[] = data.packages || data.results || data;
      if (request !== pkgRequest.current) return;
      setPkgs(
        rows
          .filter((r) => r.is_active !== false)
          .map((r) => ({
            code: r.code,
            name: r.name,
            // A new product is not offered until you choose; an existing one shows what is saved
            state: productId ? r.state : "unavailable",
            price: r.price != null ? String(r.price) : "",
            varies: !!r.varies,
            dirty: !productId,
          }))
      );
    } catch (e) {
      if (request !== pkgRequest.current) return;
      setPkgs([]);
      setError(`Package prices could not be loaded: ${errorText(e)}`);
    }
  }

  function setPkg(code: string, change: Partial<Pkg>) {
    setPkgs((all) => (all || []).map((p) => (p.code === code ? { ...p, ...change, dirty: true } : p)));
  }

  useEffect(() => {
    // Colour finishes change rarely — cache 5 minutes across admin pages
    apiFetchCached<{ id: number; name: string; swatch: string; group: string }[]>(
      "/api/supervisor/catalog-products/colour-finishes/",
      { ttlMs: 5 * 60_000 }
    )
      .then((rows) => setFinishList(Array.isArray(rows) ? rows : []))
      .catch(() => setFinishList([]));
  }, []);

  function notify(msg: string, tone: "ok" | "err" = "ok") {
    setToast({ msg, tone });
    window.setTimeout(() => setToast(null), 3200);
  }

  // Skeleton only for the very first load. Every later reload (after save/delete/toggle) refreshes
  // the grid in place, so the page never "blinks" back to grey placeholders.
  const loadedOnce = useRef(false);
  const PROD_PATH = "/api/supervisor/catalog-products/?include_inactive=1";
  const CAT_PATH = "/api/supervisor/selection-categories/?include_inactive=1";

  const load = useCallback(async (_silent?: unknown) => {
    // Instant paint from SWR cache on revisit
    const cachedProd = peekCache<CatalogProduct[] | { results: CatalogProduct[] }>(PROD_PATH);
    const cachedCat = peekCache<SelectionCategory[] | { results: SelectionCategory[] }>(CAT_PATH);
    if (cachedProd) {
      setItems(Array.isArray(cachedProd) ? cachedProd : cachedProd.results || []);
      loadedOnce.current = true;
      setLoading(false);
    }
    if (cachedCat) {
      setCategories(Array.isArray(cachedCat) ? cachedCat : cachedCat.results || []);
    }

    if (!loadedOnce.current) setLoading(true);
    try {
      const [prodRes, catRes] = await Promise.all([
        apiFetch<CatalogProduct[] | { results: CatalogProduct[] }>(PROD_PATH),
        apiFetch<SelectionCategory[] | { results: SelectionCategory[] }>(CAT_PATH),
      ]);
      setItems(Array.isArray(prodRes) ? prodRes : prodRes.results || []);
      setCategories(Array.isArray(catRes) ? catRes : catRes.results || []);
      storeCache(PROD_PATH, "staff", prodRes);
      storeCache(CAT_PATH, "staff", catRes);
      loadedOnce.current = true;
    } catch {
      if (!loadedOnce.current) {
        setItems([]);
        setCategories([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /* ---------- derived ---------- */

  const topCategories = useMemo(
    () =>
      categories
        .filter((c) => !c.parent && c.is_active !== false)
        .sort(
          (a, b) =>
            (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
            a.label.localeCompare(b.label)
        ),
    [categories]
  );

  const childrenOf = useCallback(
    (parentId: number) => descendants(categories.filter((c) => c.is_active !== false), parentId),
    [categories]
  );

  const formTopCats = useMemo(
    () =>
      topCategories.filter(
        (c) => normalizePhase(c.phase || "internal") === form.phase
      ),
    [topCategories, form.phase]
  );

  const formSubCats = useMemo(() => {
    if (!form.selection_category) return [];
    return childrenOf(Number(form.selection_category)).filter(
      (c) => normalizePhase(c.phase || "internal") === form.phase
    );
  }, [form.selection_category, form.phase, childrenOf]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((p) => {
        if (phaseTab && normalizePhase(p.phase) !== phaseTab) return false;
        if (filterCat) {
          const catId = Number(filterCat);
          if (
            p.selection_category !== catId &&
            p.subcategory !== catId
          )
            return false;
        }
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          (p.supplier || "").toLowerCase().includes(q) ||
          productCode(p).toLowerCase().includes(q) ||
          (p.category_label || "").toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
          a.name.localeCompare(b.name)
      );
  }, [items, phaseTab, filterCat, search]);

  /* ---------- modal helpers ---------- */

  function openCreate() {
    setEditing(null);
    setForm({
      ...emptyForm,
      phase: (phaseTab || "sof") as SelectionPhase,
    });
    setColours([]);
    setImageUrls([]);
    setImageTags({});
    setError(null);
    setOpen(true);
    void loadPackages();
  }

  function openEdit(p: CatalogProduct) {
    setEditing(p);
    setForm({
      name: p.name || "",
      description: p.description || "",
      supplier: p.supplier || "",
      sku: productCode(p),
      phase: normalizePhase(p.phase || "internal") as SelectionPhase,
      selection_category: p.selection_category ?? "",
      subcategory: p.subcategory ?? "",
      unit_price: p.unit_price != null && Number(p.unit_price) !== 0
        ? String(p.unit_price)
        : "",
      poa: isPoa(p),
      unit: p.unit || "ea",
      is_active: p.is_active !== false,
      project_ids: (p as any).project_ids || [],
    });
    setColours(parseColours((p as any).colour_options));
    setImageUrls(productImagesList(p));
    const tags: Record<string, { finish: number | ""; label: string }> = {};
    const rawImgs = Array.isArray((p as any).images) ? ((p as any).images as any[]) : [];
    for (const im of rawImgs) {
      const url = typeof im === "string" ? im : String(im?.url || im?.display_url || im?.image_url || "").trim();
      if (!url || typeof im === "string") continue;
      tags[url] = { finish: im.colour_finish ?? "", label: String(im.colour_label || "") };
    }
    setImageTags(tags);
    setError(null);
    setOpen(true);
    void loadPackages(p.id);
  }

  async function save() {
    if (!form.name.trim()) {
      setError("Product name is required");
      return;
    }
    if (!form.phase) {
      setError("Phase is required");
      return;
    }

    const changed = (pkgs || []).filter((p) => p.dirty);
    const noPrice = changed.find((p) => p.state === "upgrade" && !(Number(p.price) > 0));
    if (noPrice) {
      setError(`Enter the upgrade price for ${noPrice.name}`);
      return;
    }

    if (!editing && pkgs?.length && pkgs.every((p) => p.state === "unavailable")) {
      setError("Choose Included or Upgrade for at least one package");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      // Merge image-tagged finishes into colour_options so catalogue colours stay complete
      const colourNames = [...colours];
      const seen = new Set(colourNames.map((c) => c.toLowerCase()));
      for (const url of imageUrls) {
        const tag = imageTags[url];
        const finishId = tag?.finish === "" || tag?.finish == null ? null : Number(tag.finish);
        const finish = finishId ? finishList.find((f) => f.id === finishId) : undefined;
        const name = finish?.name || tag?.label || "";
        if (name && !seen.has(name.toLowerCase())) {
          colourNames.push(name);
          seen.add(name.toLowerCase());
        }
      }

      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        description: form.description.trim(),
        supplier: form.supplier.trim(),
        sku: form.sku.trim(),
        phase: form.phase,
        selection_category: form.selection_category === "" ? null : Number(form.selection_category),
        subcategory: form.subcategory === "" ? null : Number(form.subcategory),
        unit_price: form.poa ? 0 : Number(form.unit_price) || 0,
        unit: form.unit,
        is_active: form.is_active,
        is_upgrade: pkgs?.length ? pkgs.some((p) => p.state === "upgrade") : !!(editing as any)?.is_upgrade,
        project_ids: form.project_ids,
        colour_options: colourNames,
        image_url: imageUrls[0] || "",
        images: imageUrls.map((url, i) => {
          // The photo is tied to the real colour/finish chosen for it - never guessed from position.
          const tag = imageTags[url];
          const finishId = tag?.finish === "" || tag?.finish == null ? null : Number(tag.finish);
          const finish = finishId ? finishList.find((f) => f.id === finishId) : undefined;
          return {
            url,
            colour_finish: finishId,
            colour_label: finish ? finish.name : tag?.label || "",
            is_primary: i === 0,
            sort_order: i,
          };
        }),
      };

      let saved: CatalogProduct | null = null;
      if (editing) {
        saved = await apiFetch<CatalogProduct>(`/api/supervisor/catalog-products/${editing.id}/`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        saved = await apiFetch<CatalogProduct>("/api/supervisor/catalog-products/", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      if (changed.length && saved?.id != null) {
        const packages = Object.fromEntries(changed.map((p) => [p.code, { state: p.state, price: p.price }]));
        try {
          await apiFetch(`/api/office/catalogue/products/${saved.id}/packages/`, {
            method: "PUT",
            body: JSON.stringify({ packages }),
          });
        } catch (e) {
          setEditing(saved); // the product exists now, so a retry must not create it twice
          setError(`Product saved, but package prices were not: ${errorText(e)}`);
          void load(true);
          return;
        }
      }
      notify(editing ? "Product updated" : "Product created");
      // The API returns the saved product: show it immediately, close the dialog, and let the
      // full list reconcile quietly in the background (no waiting, no skeletons).
      if (saved && typeof saved === "object" && (saved as CatalogProduct).id != null) {
        const row = saved as CatalogProduct;
        setItems((prev) =>
          prev.some((x) => x.id === row.id) ? prev.map((x) => (x.id === row.id ? row : x)) : [row, ...prev]
        );
      }
      setOpen(false);
      setSaving(false);
      void load(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: number) {
    try {
      await apiFetch(`/api/supervisor/catalog-products/${id}/`, {
        method: "DELETE",
      });
      notify("Product deleted");
      setConfirmId(null);
      setItems((prev) => prev.filter((x) => x.id !== id));
      void load(true);
    } catch (e) {
      notify(errorText(e), "err");
    }
  }

  async function toggleActive(p: CatalogProduct) {
    const nextActive = !(p.is_active !== false);
    // optimistic: flip it on screen now, roll back if the server refuses
    setItems((prev) => prev.map((x) => (x.id === p.id ? { ...x, is_active: nextActive } : x)));
    try {
      await apiFetch(`/api/supervisor/catalog-products/${p.id}/`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: nextActive }),
      });
      void load(true);
    } catch (e) {
      setItems((prev) => prev.map((x) => (x.id === p.id ? { ...x, is_active: !nextActive } : x)));
      notify(errorText(e), "err");
    }
  }

  /* ---------- render ---------- */

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-stone-900">Product Catalog</h1>
          <p className="text-sm text-stone-500">
            Phase-scoped products with hierarchical categories and multi-image galleries.
          </p>
        </div>
        <Button onClick={openCreate}>+ New Product</Button>
      </div>

      {/* Phase tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setPhaseTab("");
            setFilterCat("");
          }}
          className={cn(
            "rounded-full border px-3 py-1 text-sm",
            !phaseTab
              ? "border-stone-900 bg-stone-900 text-white"
              : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
          )}
        >
          All phases
        </button>
        {PHASE_ORDER.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => {
              setPhaseTab(p);
              setFilterCat("");
            }}
            className={cn(
              "rounded-full border px-3 py-1 text-sm",
              phaseTab === p
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
            )}
          >
            {PHASE_ICONS[p]} {PHASE_LABELS[p]}
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, SKU, supplier…"
          className="max-w-xs"
        />
        <Select
          value={filterCat === "" ? "" : String(filterCat)}
          onChange={(e) =>
            setFilterCat(e.target.value === "" ? "" : Number(e.target.value))
          }
        >
          <option value="">All categories</option>
          {(phaseTab
            ? topCategories.filter(
                (c) => normalizePhase(c.phase) === phaseTab
              )
            : topCategories
          ).map((c) => (
            <optgroup key={c.id} label={`${c.icon || ""} ${c.label}`.trim()}>
              <option value={c.id}>{c.label} (top)</option>
              {childrenOf(c.id).map((sub) => (
                <option key={sub.id} value={sub.id}>
                  ↳ {sub.label}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
        <span className="text-xs text-stone-400">
          {filtered.length} product{filtered.length === 1 ? "" : "s"}
        </span>
      </div>

      {toast && (
        <div
          className={cn(
            "fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full px-5 py-2.5 text-sm text-white shadow-lg",
            toast.tone === "err" ? "bg-rose-600" : "bg-stone-900"
          )}
        >
          {toast.msg}
        </div>
      )}

      {/* Grid */}
      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-56 animate-pulse rounded-2xl bg-stone-100" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No products found"
          description="Create products and attach them to a phase + category hierarchy."
          action={<Button onClick={openCreate}>Add first product</Button>}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <div className="col-span-full">
            <ProductBulkBar selected={items.filter((x) => picked.includes(x.id))} shownIds={filtered.map((x) => x.id)} setIds={setPicked} onDone={load} />
          </div>
          {filtered.map((p) => {
            const imgs = productImagesList(p);
            const colourList = parseColours((p as any).colour_options);
            return (
              <div
                key={p.id}
                className={cn(
                  "group flex flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition hover:shadow-md",
                  p.is_active === false
                    ? "border-stone-200 opacity-60"
                    : "border-stone-200"
                )}
              >
                {/* Image */}
                <div className="relative aspect-[4/3] bg-stone-100">
                  {imgs[0] ? (
                    <>
                      <img
                        src={imgs[0]}
                        alt={p.name}
                        className="h-full w-full object-cover"
                        data-idx={0}
                        onError={(e) => {
                          const el = e.currentTarget;
                          const idx = Number(el.dataset.idx || 0) + 1;
                          if (idx < imgs.length) {
                            el.dataset.idx = String(idx);
                            el.src = imgs[idx];
                            return;
                          }
                          el.style.display = "none";
                          const sib = el.nextElementSibling as HTMLElement | null;
                          if (sib) sib.style.display = "flex";
                        }}
                      />
                      <div className="hidden h-full flex-col items-center justify-center gap-1 text-stone-300">
                        <span className="text-3xl">📦</span>
                        <span className="px-2 text-center text-[10px] text-stone-400">
                          Image failed to load
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-1 text-stone-300">
                      <span className="text-3xl">📦</span>
                      <span className="text-[10px] text-stone-400">No image</span>
                    </div>
                  )}
                  {imgs.length > 1 && (
                    <span className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] text-white">
                      +{imgs.length - 1} photos
                    </span>
                  )}
                  <div className="absolute left-2 top-2 flex flex-wrap gap-1">
                    <Badge className="bg-white/90 text-stone-700">
                      {PHASE_ICONS[normalizePhase(p.phase)]}{" "}
                      {PHASE_LABELS[normalizePhase(p.phase)]}
                    </Badge>
                    {(p as any).is_upgrade && (
                      <Badge className="bg-amber-500 text-white">Upgrade</Badge>
                    )}
                    {p.is_active === false && (
                      <Badge className="bg-stone-500 text-white">Inactive</Badge>
                    )}
                  </div>
                </div>

                {/* Body */}
                <div className="flex flex-1 flex-col p-3">
                  <h3 className="line-clamp-2 text-sm font-semibold text-stone-900">
                    {p.name}
                  </h3>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {[p.category_label, p.subcategory_label]
                      .filter(Boolean)
                      .join(" › ") || "Uncategorised"}
                  </p>
                  {productCode(p) && (
                    <p className="mt-0.5 font-mono text-[10px] text-stone-400">
                      {productCode(p)}
                    </p>
                  )}

                  {colourList.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {colourList.slice(0, 4).map((c) => (
                        <span
                          key={c}
                          className="rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600"
                        >
                          {c}
                        </span>
                      ))}
                      {colourList.length > 4 && (
                        <span className="text-[10px] text-stone-400">
                          +{colourList.length - 4}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="mt-auto flex items-center justify-between pt-3">
                    <span className="text-sm font-semibold text-stone-900">
                      {isPoa(p) ? "POA" : formatMoney(Number(p.unit_price) || 0)}
                      {!isPoa(p) && p.unit ? (
                        <span className="text-xs font-normal text-stone-400">
                          {" "}
                          / {p.unit}
                        </span>
                      ) : null}
                    </span>
                    <div className="flex gap-1 opacity-0 transition group-hover:opacity-100">
                      <Button size="sm" variant="ghost" onClick={() => openEdit(p)}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-rose-600"
                        onClick={() => setConfirmId(p.id)}
                      >
                        Del
                      </Button>
                    </div>
                  </div>
                  <label className="mt-2 flex items-center gap-2 text-xs font-semibold">
                    <input type="checkbox" checked={picked.includes(p.id)}
                      onChange={(e) => setPicked((ids) => (e.target.checked ? [...ids, p.id] : ids.filter((i) => i !== p.id)))} />
                    Select
                  </label>
                  <ProductMarketInfo visible={p.is_active !== false} info={insights[String(p.id)]} onToggle={() => toggleActive(p)} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? "Edit product" : "New product"}
        wide
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {error && <p role="alert" className="mr-auto text-sm text-rose-700">{error}</p>}
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving || pkgs === null}>
              {saving ? "Saving…" : editing ? "Update product" : "Create product"}
            </Button>
          </div>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <SectionTitle>Basics</SectionTitle>

          <Field label="Name *" className="sm:col-span-2">
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Gravel Brick, Slimline Garage Door"
            />
          </Field>

          <Field label="SKU / Product code">
            <Input
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })}
              placeholder="Optional"
            />
          </Field>

          <Field label="Supplier">
            <Input
              value={form.supplier}
              onChange={(e) => setForm({ ...form, supplier: e.target.value })}
              placeholder="e.g. Austral Bricks"
            />
          </Field>

          <Field label="Description" className="sm:col-span-2">
            <Textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={2}
            />
          </Field>

          <SectionTitle>Phase & hierarchy</SectionTitle>

          <Field label="Phase *" className="sm:col-span-2">
            <Segmented
              value={form.phase}
              onChange={(v) =>
                setForm({
                  ...form,
                  phase: v,
                  selection_category: "",
                  subcategory: "",
                })
              }
              options={PHASE_ORDER.map((p) => ({
                value: p,
                label: PHASE_LABELS[p],
                icon: PHASE_ICONS[p],
              }))}
            />
          </Field>

          <Field label="Category (top-level)">
            <Select
              value={
                form.selection_category === ""
                  ? ""
                  : String(form.selection_category)
              }
              onChange={(e) =>
                setForm({
                  ...form,
                  selection_category:
                    e.target.value === "" ? "" : Number(e.target.value),
                  subcategory: "",
                })
              }
            >
              <option value="">— None —</option>
              {formTopCats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon ? `${c.icon} ` : ""}
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Subcategory">
            <Select
              value={form.subcategory === "" ? "" : String(form.subcategory)}
              onChange={(e) =>
                setForm({
                  ...form,
                  subcategory:
                    e.target.value === "" ? "" : Number(e.target.value),
                })
              }
              disabled={!form.selection_category}
            >
              <option value="">— None —</option>
              {formSubCats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon ? `${c.icon} ` : ""}
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>

          <SectionTitle>Pricing & options</SectionTitle>

          <Field label="Unit price">
            <div className="flex items-center gap-2">
              <Input
                type="number"
                step="0.01"
                min="0"
                value={form.poa ? "" : form.unit_price}
                onChange={(e) =>
                  setForm({ ...form, unit_price: e.target.value, poa: false })
                }
                disabled={form.poa}
                placeholder="0.00"
              />
              <label className="flex shrink-0 items-center gap-1.5 text-xs text-stone-600">
                <input
                  type="checkbox"
                  checked={form.poa}
                  onChange={(e) =>
                    setForm({ ...form, poa: e.target.checked, unit_price: "" })
                  }
                />
                POA
              </label>
            </div>
          </Field>

          <Field label="Unit">
            <Select
              value={form.unit}
              onChange={(e) => setForm({ ...form, unit: e.target.value })}
            >
              {UNITS.map((u) => (
                <option key={u.value} value={u.value}>
                  {u.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label="Package inclusion & price"
            className="sm:col-span-2"
            hint="Applies to every colour of this product. Projects on a package that includes or upgrades it get access automatically."
          >
            {pkgs === null ? (
              <p className="text-sm text-stone-500">Loading packages…</p>
            ) : !pkgs.length ? (
              <p className="text-sm text-stone-500">No inclusion packages to set.</p>
            ) : (
              <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200">
                {pkgs.map((p) => (
                  <li key={p.code} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <span className="mr-auto text-sm font-medium text-stone-800">
                      {p.name}
                      {p.varies && !p.dirty && (
                        <span className="block text-xs font-normal text-amber-700">
                          Colours differ (Price Matrix). Changing this sets them all.
                        </span>
                      )}
                    </span>
                    <select
                      aria-label={`${p.name} inclusion`}
                      value={p.state}
                      onChange={(e) =>
                        setPkg(p.code, {
                          state: e.target.value,
                          price: e.target.value === "upgrade" ? p.price || form.unit_price : p.price,
                        })
                      }
                      className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-sm text-stone-900"
                    >
                      <option value="included">Included</option>
                      <option value="upgrade">Upgrade</option>
                      <option value="unavailable">Not available</option>
                    </select>
                    {p.state === "upgrade" && (
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        aria-label={`${p.name} upgrade price including GST`}
                        placeholder="Price inc GST"
                        value={p.price}
                        onChange={(e) => setPkg(p.code, { price: e.target.value })}
                        className="w-32 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-sm text-stone-900"
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Field>

          <Field
            label="Colour options"
            className="sm:col-span-2"
            hint="Pick a catalogue colour/finish or type a name and press Enter. These drive client colour cards and the price matrix variants."
          >
            <ChipInput
              chips={colours}
              onChange={setColours}
              placeholder="e.g. Surfmist, Monument"
              suggestions={[
                ...finishList.map((f) => f.name),
                ...COLOUR_SUGGESTIONS,
              ].filter((v, i, a) => v && a.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i)}
            />
            {finishList.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="w-full text-[10px] font-medium uppercase tracking-wide text-stone-400">
                  From colour catalogue
                </span>
                {finishList.slice(0, 24).map((f) => {
                  const on = colours.some((c) => c.toLowerCase() === f.name.toLowerCase());
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        if (on) {
                          setColours((prev) => prev.filter((c) => c.toLowerCase() !== f.name.toLowerCase()));
                        } else {
                          setColours((prev) => [...prev, f.name]);
                        }
                      }}
                      className={
                        on
                          ? "inline-flex items-center gap-1 rounded-full border border-stone-900 bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-white"
                          : "inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white px-2.5 py-1 text-[11px] text-stone-700 hover:border-stone-400"
                      }
                      title={f.group ? `${f.group} · ${f.name}` : f.name}
                    >
                      {f.swatch ? (
                        <span
                          className="h-3 w-3 rounded-full border border-black/10"
                          style={{ background: f.swatch }}
                        />
                      ) : null}
                      {f.name}
                    </button>
                  );
                })}
                {finishList.length > 24 && (
                  <span className="text-[11px] text-stone-400">+{finishList.length - 24} more via typeahead</span>
                )}
              </div>
            )}
          </Field>

          <div className="sm:col-span-2 flex flex-wrap gap-6">
            <Switch
              checked={form.is_active}
              onChange={(v) => setForm({ ...form, is_active: v })}
              label="Active (visible to clients)"
            />
          </div>

          <div className="sm:col-span-2">
            <ProjectScopePicker
              value={form.project_ids}
              onChange={(ids) => setForm({ ...form, project_ids: ids })}
            />
          </div>

          <SectionTitle>Images (multi)</SectionTitle>

          <Field
            label="Product images"
            className="sm:col-span-2"
            hint="First image is primary. Choose which colour/finish each photo shows - clicking that colour on the product card swaps to it."
          >
            <div className="flex flex-wrap gap-3">
              {imageUrls.map((url, i) => (
                <div key={`${url}-${i}`} className="relative w-20">
                  <img
                    src={url}
                    alt=""
                    className="h-20 w-20 rounded-lg border border-stone-200 object-cover"
                  />
                  <button
                    type="button"
                    className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white shadow"
                    onClick={() =>
                      setImageUrls((prev) => prev.filter((_, idx) => idx !== i))
                    }
                  >
                    ×
                  </button>
                  {i === 0 && (
                    <span className="absolute bottom-5 left-0 right-0 rounded-b-lg bg-black/55 py-0.5 text-center text-[9px] text-white">
                      Primary
                    </span>
                  )}
                  <select
                    value={imageTags[url]?.finish ?? ""}
                    onChange={(e) =>
                      setImageTags((prev) => ({
                        ...prev,
                        [url]: {
                          finish: e.target.value === "" ? "" : Number(e.target.value),
                          label: prev[url]?.label || "",
                        },
                      }))
                    }
                    title="Which colour/finish does this photo show?"
                    className="mt-1 w-20 rounded border border-stone-200 bg-white px-0.5 py-0.5 text-[9px] text-stone-700"
                  >
                    <option value="">Any colour</option>
                    {finishList.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.group ? `${f.group} · ${f.name}` : f.name}
                      </option>
                    ))}
                  </select>
                  {!imageTags[url]?.finish && imageTags[url]?.label ? (
                    <div className="truncate text-center text-[8px] text-amber-600" title="Typed label not linked to a real colour">
                      {imageTags[url].label} (unlinked)
                    </div>
                  ) : null}
                </div>
              ))}

              <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-stone-300 text-[11px] text-stone-500 hover:border-stone-400 hover:bg-stone-50">
                <span className="text-lg leading-none">+</span>
                Add
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = "";
                    // Compressed data URLs; the API saves them as real files in /media/catalog/
                    Promise.all(files.map((f) => fileToDataUrl(f)))
                      .then((urls) => setImageUrls((prev) => [...prev, ...urls]))
                      .catch(() => setError("Could not read one of the images"));
                  }}
                />
              </label>
            </div>

            <Input
              className="mt-2"
              placeholder="Or paste an image URL and press Enter"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  const v = (e.target as HTMLInputElement).value.trim();
                  if (v) {
                    setImageUrls((prev) => [...prev, v]);
                    (e.target as HTMLInputElement).value = "";
                  }
                }
              }}
            />
          </Field>

        </div>
      </Modal>

      {/* Delete confirm */}
      <Modal
        open={confirmId != null}
        onClose={() => setConfirmId(null)}
        title="Delete product?"
      >
        <p className="text-sm text-stone-600">
          This permanently removes the product from the catalogue. Existing project
          selections that already reference it are not deleted.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmId(null)}>
            Cancel
          </Button>
          <Button
            className="bg-rose-600 text-white hover:bg-rose-700"
            onClick={() => confirmId && remove(confirmId)}
          >
            Delete
          </Button>
        </div>
      </Modal>
    </div>
  );
}
