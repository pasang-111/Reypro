"use client";

/**
 * Selection Studio (Staff) — hierarchical, phase-aware product picker
 * Phase tabs → Top category → Subcategory → Products (multi-image) → Cart → Submit
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, formatMoney, cn, mediaUrl } from "@/lib/api";
import {
  PHASE_LABELS,
  PHASE_ORDER,
  normalizePhase,
  type CartLine,
  type CatalogProduct,
  type ProjectSummary,
  type SelectionCategory,
  type SelectionPhase,
} from "@/lib/types"
import { phasePricingMode } from "@/lib/stages";
import { ProductCard, type ProductCardData } from "@/components/selections/ProductCard";
import { Badge, Button, Card, EmptyState, Input, Modal, Select, StatCard } from "@/components/ui/primitives";

const PHASE_ICONS: Record<SelectionPhase, string> = {
  sof: "🏠",
  internal: "🛋️",
};

function parseOptions(raw?: string | string[]): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(Boolean);
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

/** Resolve catalog image paths to absolute media URLs (API host / CDN). */
function productImages(p: CatalogProduct): string[] {
  if (Array.isArray(p.images) && p.images.length) {
    return p.images
      .map((img) => {
        const raw =
          typeof img === "string"
            ? img
            : img.url || (img as any).display_url || (img as any).image_url || "";
        return mediaUrl(raw);
      })
      .filter(Boolean);
  }
  const single = mediaUrl(p.display_image_url || p.image_url);
  return single ? [single] : [];
}

function toCard(p: CatalogProduct, phase: SelectionPhase): ProductCardData & {
  catId: number | null;
  subId: number | null;
  catLabel: string;
  subLabel: string;
  raw: CatalogProduct;
} {
  const colours = parseOptions(p.colour_options);
  const resolved =
    (p as any).price_inc_gst != null
      ? Number((p as any).price_inc_gst)
      : p.unit_price != null
        ? Number(p.unit_price)
        : null;
  const nonPriced = phasePricingMode(phase) === "none";
  const state = String((p as any).state || (p.is_upgrade ? "upgrade" : "included")).toLowerCase();
  const inclusion = nonPriced
    ? "included"
    : state === "upgrade"
      ? "upgrade"
      : state === "unavailable"
        ? "unavailable"
        : "included";
  const price = nonPriced ? null : resolved;
  return {
    id: p.id,
    name: p.name,
    brand: p.supplier || "",
    imageUrl: productImages(p)[0] || "",
    images: productImages(p),
    finishes: colours.length ? colours : undefined,
    activeColour: colours[0],
    inclusion,
    upgradePrice: inclusion === "upgrade" && price ? price : undefined,
    sku: p.sku || p.product_code || "",
    specs: p.description ? [String(p.description).slice(0, 120)] : undefined,
    categoryLabel: (p.category_label || "").toLowerCase(),
    catId: p.selection_category ?? null,
    subId: p.subcategory ?? null,
    catLabel: p.category_label || "",
    subLabel: p.subcategory_label || "",
    raw: p,
  };
}

export function SelectionStudio({
  projectId: initialProjectId,
}: {
  projectId?: number;
}) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState<number | "">(initialProjectId || "");
  const [phase, setPhase] = useState<SelectionPhase>("sof");
  const [categories, setCategories] = useState<SelectionCategory[]>([]);
  /** active=false categories that exist in this phase (to explain an empty list) */
  const [inactiveCats, setInactiveCats] = useState<SelectionCategory[]>([]);
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);

  // Hierarchical navigation
  const [activeTopId, setActiveTopId] = useState<number | null>(null);
  const [activeSubId, setActiveSubId] = useState<number | null>(null);

  // Config modal
  const [configProduct, setConfigProduct] = useState<CatalogProduct | null>(null);
  const [cfgColour, setCfgColour] = useState("");
  const [cfgFinish, setCfgFinish] = useState("");
  const [cfgQty, setCfgQty] = useState(1);
  const [cfgNotes, setCfgNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  function notify(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2800);
  }

  // Load projects
  useEffect(() => {
    apiFetch<ProjectSummary[] | { results: ProjectSummary[] }>("/api/supervisor/projects/")
      .then((data) => {
        const list = Array.isArray(data) ? data : data.results || [];
        setProjects(list);
        if (!projectId && list.length) setProjectId(list[0].id);
      })
      .catch(() => setProjects([]));
  }, []);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setActiveTopId(null);
    setActiveSubId(null);
    try {
      const [catRes, prodRes] = await Promise.all([
        apiFetch<SelectionCategory[] | { results: SelectionCategory[] }>(
          `/api/supervisor/selection-categories/?phase=${phase}&include_inactive=1${
            projectId ? `&project=${projectId}` : ""
          }`
        ),
        apiFetch<CatalogProduct[] | { results: CatalogProduct[] }>(
          `/api/supervisor/catalog-products/?phase=${phase}${projectId ? `&project=${projectId}` : ""}`
        ),
      ]);
      const catList = Array.isArray(catRes) ? catRes : catRes.results || [];
      const prodList = Array.isArray(prodRes) ? prodRes : prodRes.results || [];
      setCategories(catList.filter((c) => c.is_active !== false));
      setInactiveCats(catList.filter((c) => c.is_active === false));
      setProducts(prodList.filter((p) => p.is_active !== false));
    } catch {
      setCategories([]);
      setInactiveCats([]);
      setProducts([]);
    } finally {
      setLoading(false);
    }
  }, [phase, projectId]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  /* ---------- hierarchy ---------- */
  const topCategories = useMemo(
    () =>
      categories
        .filter((c) => !c.parent)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.label.localeCompare(b.label)),
    [categories]
  );

  const subCategories = useMemo(() => {
    if (!activeTopId) return [];
    return categories
      .filter((c) => c.parent === activeTopId)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.label.localeCompare(b.label));
  }, [categories, activeTopId]);

  const activeTop = topCategories.find((c) => c.id === activeTopId) || null;
  const activeSub = subCategories.find((c) => c.id === activeSubId) || null;

  const cards = useMemo(() => products.map((p) => toCard(p, phase)), [products, phase]);

  const visibleCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cards.filter((p) => {
      if (q) {
        const hit =
          p.name.toLowerCase().includes(q) ||
          (p.brand || "").toLowerCase().includes(q) ||
          (p.sku || "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (activeSubId) return p.subId === activeSubId;
      if (activeTopId) {
        return (
          p.catId === activeTopId ||
          (p.subId != null && subCategories.some((s) => s.id === p.subId))
        );
      }
      return true;
    });
  }, [cards, search, activeTopId, activeSubId, subCategories]);

  const cartForPhase = useMemo(() => cart.filter((l) => l.phase === phase), [cart, phase]);
  const phaseTotal = useMemo(
    () => cartForPhase.reduce((sum, l) => sum + l.unit_price * l.quantity, 0),
    [cartForPhase]
  );
  const cartTotal = useMemo(
    () => cart.reduce((sum, l) => sum + l.unit_price * l.quantity, 0),
    [cart]
  );

  function openConfig(p: CatalogProduct) {
    const colours = parseOptions(p.colour_options);
    const finishes = parseOptions(p.finish_options);
    setConfigProduct(p);
    setCfgColour(colours[0] || "");
    setCfgFinish(finishes[0] || "");
    setCfgQty(1);
    setCfgNotes("");
  }

  function addToCart() {
    if (!configProduct) return;
    const imgs = productImages(configProduct);
    const key = `${configProduct.id}::${cfgColour}::${cfgFinish}`;
    const existing = cart.find((l) => l.key === key);
    if (existing) {
      setCart((prev) =>
        prev.map((l) =>
          l.key === key ? { ...l, quantity: l.quantity + cfgQty } : l
        )
      );
    } else {
      setCart((prev) => [
        ...prev,
        {
          key,
          catalog_product_id: configProduct.id,
          name: configProduct.name,
          product_code: configProduct.sku || configProduct.product_code,
          colour: cfgColour,
          finish: cfgFinish,
          unit_price: Number(configProduct.unit_price) || 0,
          quantity: cfgQty,
          unit: configProduct.unit || "ea",
          notes: cfgNotes,
          image_url: imgs[0] || "",
          images: imgs,
          phase: normalizePhase(configProduct.phase || phase),
          category_label: configProduct.category_label,
          selection_category: configProduct.selection_category ?? null,
          subcategory: configProduct.subcategory ?? null,
        },
      ]);
    }
    setConfigProduct(null);
    notify(`Added ${configProduct.name} to cart`);
  }

  async function submitCart() {
    if (!projectId || !cart.length) return;
    setSubmitting(true);
    try {
      for (const l of cart) {
        await apiFetch(`/api/supervisor/projects/${projectId}/selections/`, {
          method: "POST",
          body: JSON.stringify({
            catalog_product: l.catalog_product_id,
            name: l.name,
            product_code: l.product_code,
            colour: l.colour,
            finish: l.finish,
            quantity: l.quantity,
            unit_price: l.unit_price,
            unit: l.unit,
            notes: l.notes,
            phase: l.phase,
            selection_category: l.selection_category,
            subcategory: l.subcategory,
            image_url: l.image_url,
          }),
        });
      }
      setCart([]);
      setCartOpen(false);
      notify("Selections submitted to project");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Submit failed");
    } finally {
      setSubmitting(false);
    }
  }

  function goBack() {
    if (activeSubId) setActiveSubId(null);
    else if (activeTopId) setActiveTopId(null);
  }

  return (
    <div className="space-y-5">
      {/* Header + project picker */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-stone-900">Selection Studio</h1>
          <p className="text-sm text-stone-500">
            Hierarchical browse by phase → category → subcategory → product (multi-image)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={projectId === "" ? "" : String(projectId)}
            onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : "")}
          >
            <option value="">Select project…</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} {p.lot_number ? `(Lot ${p.lot_number})` : ""}
              </option>
            ))}
          </Select>
          <Button onClick={() => setCartOpen(true)} className="relative">
            Cart ({cart.length})
            {cart.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold text-white">
                {cart.length}
              </span>
            )}
          </Button>
        </div>
      </div>

      {/* Phase tabs = stages */}
      <div className="flex flex-wrap gap-2">
        {PHASE_ORDER.map((p) => {
          const count = cart.filter((l) => l.phase === p).length;
          const active = phase === p;
          return (
            <button
              key={p}
              type="button"
              onClick={() => setPhase(p)}
              className={cn(
                "flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition",
                active
                  ? "border-stone-900 bg-stone-900 text-white"
                  : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
              )}
            >
              <span>{PHASE_ICONS[p]}</span>
              {PHASE_LABELS[p]}
              {count > 0 && (
                <Badge className={active ? "bg-white/20 text-white" : "bg-stone-100"}>
                  {count}
                </Badge>
              )}
            </button>
          );
        })}
      </div>

      {/* Stats */}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Products in phase" value={visibleCards.length} tone="sky" />
        <StatCard label="In cart (this phase)" value={cartForPhase.length} tone="amber" />
        <StatCard label="Phase total" value={formatMoney(phaseTotal)} tone="green" />
      </div>

      {/* Breadcrumb */}
      <nav className="flex flex-wrap items-center gap-1 text-xs text-stone-500">
        <button
          type="button"
          onClick={() => {
            setActiveTopId(null);
            setActiveSubId(null);
          }}
          className="hover:underline"
        >
          {PHASE_ICONS[phase]} {PHASE_LABELS[phase]}
        </button>
        {activeTop && (
          <>
            <span>›</span>
            <button
              type="button"
              onClick={() => setActiveSubId(null)}
              className="hover:underline"
            >
              {activeTop.icon ? `${activeTop.icon} ` : ""}
              {activeTop.label}
            </button>
          </>
        )}
        {activeSub && (
          <>
            <span>›</span>
            <span className="font-medium text-stone-800">
              {activeSub.icon ? `${activeSub.icon} ` : ""}
              {activeSub.label}
            </span>
          </>
        )}
        {(activeTopId || activeSubId) && (
          <button
            type="button"
            onClick={goBack}
            className="ml-2 rounded-full border border-stone-200 px-2 py-0.5 text-[11px] hover:bg-stone-50"
          >
            ← Back
          </button>
        )}
      </nav>

      {/* Search */}
      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search products in this phase…"
        className="max-w-md"
      />

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-stone-900 px-5 py-2.5 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-64 animate-pulse rounded-2xl bg-stone-100" />
          ))}
        </div>
      ) : (
        <>
          {/* LEVEL 0 – Top categories */}
          {!activeTopId && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {topCategories.length === 0 ? (
                <EmptyState
                  title={`No categories in ${PHASE_LABELS[phase]}`}
                  description={
                    inactiveCats.length > 0
                      ? `${inactiveCats
                          .filter((c) => !c.parent)
                          .map((c) => `“${c.label}”`)
                          .join(", ") || "Some categories"} ${
                          inactiveCats.filter((c) => !c.parent).length === 1 ? "is" : "are"
                        } switched off (inactive), which hides its subcategories and products. Open Admin → Categories, edit it and tick “Active”.`
                      : projectId
                      ? "No category is available for this project in this phase. Create one in Admin → Categories (or tick this project on an existing category)."
                      : "Create them in Admin → Categories. Products will appear under the matching hierarchy."
                  }
                />
              ) : (
                topCategories.map((cat) => {
                  const subs = categories.filter((c) => c.parent === cat.id);
                  const prodCount = products.filter(
                    (p) =>
                      p.selection_category === cat.id ||
                      (p.subcategory != null &&
                        subs.some((s) => s.id === p.subcategory))
                  ).length;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setActiveTopId(cat.id);
                        setActiveSubId(null);
                      }}
                      className="flex flex-col rounded-2xl border border-stone-200 bg-white p-5 text-left shadow-sm transition hover:border-stone-300 hover:shadow-md"
                    >
                      <span className="mb-2 text-3xl">{cat.icon || "📁"}</span>
                      <h3 className="font-semibold text-stone-900">{cat.label}</h3>
                      <p className="mt-1 text-xs text-stone-500">
                        {subs.length > 0
                          ? `${subs.length} subcategor${subs.length === 1 ? "y" : "ies"} · `
                          : ""}
                        {prodCount} product{prodCount === 1 ? "" : "s"}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* LEVEL 1 – Subcategories */}
          {activeTopId && !activeSubId && (
            <div className="space-y-6">
              {subCategories.length > 0 && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {subCategories.map((sub) => {
                    const count = products.filter((p) => p.subcategory === sub.id).length;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setActiveSubId(sub.id)}
                        className="flex flex-col rounded-2xl border border-stone-200 bg-white p-5 text-left shadow-sm transition hover:border-stone-300 hover:shadow-md"
                      >
                        <span className="mb-2 text-2xl">{sub.icon || "📂"}</span>
                        <h3 className="font-semibold text-stone-900">{sub.label}</h3>
                        <p className="mt-1 text-xs text-stone-500">
                          {count} product{count === 1 ? "" : "s"}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Direct products under top category */}
              {visibleCards.filter((p) => !p.subId).length > 0 && (
                <div>
                  <h3 className="mb-3 text-sm font-medium text-stone-600">
                    Products in {activeTop?.label}
                  </h3>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {visibleCards
                      .filter((p) => !p.subId)
                      .map((p) => (
                        <ProductCard
                          key={p.id}
                          product={p}
                          onSelect={() => openConfig(p.raw)}
                        />
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* LEVEL 2 – Products */}
          {activeSubId && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visibleCards.length === 0 ? (
                <EmptyState
                  title="No products"
                  description="Add products in Admin → Product Catalog and attach them to this subcategory."
                />
              ) : (
                visibleCards.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    onSelect={() => openConfig(p.raw)}
                  />
                ))
              )}
            </div>
          )}
        </>
      )}

      {/* Config modal */}
      <Modal
        open={!!configProduct}
        onClose={() => setConfigProduct(null)}
        title={configProduct?.name || "Configure"}
      >
        {configProduct && (
          <div className="space-y-4">
            {productImages(configProduct).length > 0 && (
              <div className="flex gap-2 overflow-x-auto">
                {productImages(configProduct).map((src, i) => (
                  <img
                    key={i}
                    src={src}
                    alt=""
                    className="h-20 w-20 shrink-0 rounded-lg object-cover"
                  />
                ))}
              </div>
            )}
            {parseOptions(configProduct.colour_options).length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Colour</label>
                <Select value={cfgColour} onChange={(e) => setCfgColour(e.target.value)}>
                  {parseOptions(configProduct.colour_options).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {parseOptions(configProduct.finish_options).length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Finish</label>
                <Select value={cfgFinish} onChange={(e) => setCfgFinish(e.target.value)}>
                  {parseOptions(configProduct.finish_options).map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Qty</label>
                <Input
                  type="number"
                  min={1}
                  value={cfgQty}
                  onChange={(e) => setCfgQty(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Unit price</label>
                <Input value={formatMoney(Number(configProduct.unit_price) || 0)} disabled />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Notes</label>
              <Input value={cfgNotes} onChange={(e) => setCfgNotes(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfigProduct(null)}>
                Cancel
              </Button>
              <Button onClick={addToCart}>Add to cart</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Cart drawer */}
      <Modal open={cartOpen} onClose={() => setCartOpen(false)} title="Selection Cart">
        {cart.length === 0 ? (
          <EmptyState title="Cart is empty" description="Browse phases and add products." />
        ) : (
          <div className="space-y-4">
            {PHASE_ORDER.map((p) => {
              const lines = cart.filter((l) => l.phase === p);
              if (!lines.length) return null;
              return (
                <div key={p}>
                  <h4 className="mb-2 text-sm font-semibold text-stone-700">
                    {PHASE_ICONS[p]} {PHASE_LABELS[p]}
                  </h4>
                  <ul className="space-y-2">
                    {lines.map((l) => (
                      <li
                        key={l.key}
                        className="flex items-center gap-3 rounded-xl border border-stone-100 bg-stone-50 px-3 py-2"
                      >
                        {l.image_url && (
                          <img
                            src={mediaUrl(l.image_url)}
                            alt=""
                            className="h-12 w-12 rounded-lg object-cover"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{l.name}</div>
                          <div className="text-xs text-stone-500">
                            {[l.colour, l.finish].filter(Boolean).join(" · ")} × {l.quantity}
                          </div>
                        </div>
                        <div className="text-sm font-medium">
                          {formatMoney(l.unit_price * l.quantity)}
                        </div>
                        <button
                          type="button"
                          className="text-xs text-rose-600"
                          onClick={() => setCart((prev) => prev.filter((x) => x.key !== l.key))}
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            <div className="flex items-center justify-between border-t border-stone-200 pt-3">
              <span className="font-semibold">Total</span>
              <span className="text-lg font-bold">{formatMoney(cartTotal)}</span>
            </div>
            <Button
              className="w-full"
              disabled={!projectId || submitting}
              onClick={submitCart}
            >
              {submitting ? "Submitting…" : "Submit selections to project"}
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
