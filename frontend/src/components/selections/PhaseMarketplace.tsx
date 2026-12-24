"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import type { ProductCardData } from "@/components/selections/ProductCard";
import { MarketCard, ProductDetail, finishInfo } from "@/components/client/marketplace/MarketCard";
import { apiFetch, cn, mediaUrl, peekCache, storeCache } from "@/lib/api";
import { roleForPath } from "@/lib/auth-storage";
import { CART_EVENT } from "@/components/client/CartButton";
import { setActiveProjectId, getActiveProjectId, clearActiveProjectId } from "@/lib/stages";
import {
  phasePricingMode,
  type SelectionPhase,
} from "@/lib/stages";
import type { ProjectSummary, SelectionCategory } from "@/lib/types";

type PhaseAccessRow = {
  phase: SelectionPhase;
  state: string;
  reason?: string;
  is_locked?: boolean;
};

type CatalogRow = {
  id: number;
  name: string;
  sku?: string;
  supplier?: string;
  state?: string;
  badge?: string;
  price_inc_gst?: number | null;
  is_upgrade?: boolean;
  unit_price?: number | null;
  unit?: string;
  display_image_url?: string;
  image_url?: string;
  colour_options?: string[] | string;
  phase?: string;
  selection_category?: number | null;
  category_label?: string;
  subcategory?: number | null;
  subcategory_label?: string;
  description?: string;
};

type SelectionRow = {
  id: number;
  catalog_product?: number | null;
  subcategory?: number | null;
  selection_category?: number | null;
  quantity?: number;
  colour?: string;
  name?: string;
  unit_price?: number | null;
  unit?: string;
  is_approved?: boolean;
};

type MarketProduct = ProductCardData & {
  phase: SelectionPhase;
  catId: number | null;
  subId: number | null;
  subLabel: string;
  catLabel: string;
  /** Legacy string list of finish names (derived from finishOptions / colour_options) */
  finishes?: string[];
  activeColour?: string;
  colourUpgrade?: number;
  sku?: string;
  specs?: string[];
  categoryLabel?: string;
  variant_id?: number | null;
  /** Catalog product id (stable when one product is split into colour cards) */
  baseProductId?: number;
  /** Unique key for a colour-split card: "123" or "123::Matte Black" */
  cardKey?: string;
  /** True when this card represents a single colour of a multi-colour product */
  colourSplit?: boolean;
};

/** Photo tagged with this colour, else the main photo. */
function photoFor(p: MarketProduct, colour?: string): string {
  const key = (colour || "").trim().toLowerCase();
  if (!key) return p.imageUrl || "";
  const fin = p.finishOptions?.find((f) => f.name.toLowerCase() === key);
  const imgs = (p.images || []) as { url: string; colour_label?: string; colour_finish?: number | null }[];
  const label = (i: { colour_label?: string }) => (i.colour_label || "").trim().toLowerCase();
  // finish photo from the API, then photo linked to that finish, then exact label, then "Oak" ~ "Natural Oak"
  const linked = fin?.id ? imgs.find((i) => i.colour_finish === fin.id) : undefined;
  const exact = imgs.find((i) => label(i) === key);
  const fuzzy = imgs.find((i) => label(i) && (label(i).includes(key) || key.includes(label(i))));
  return fin?.image_url || linked?.url || exact?.url || fuzzy?.url || p.imageUrl || "";
}

function mapCard(p: CatalogRow, phase: SelectionPhase): MarketProduct {
  const colours = Array.isArray(p.colour_options)
    ? p.colour_options
    : typeof p.colour_options === "string"
      ? p.colour_options.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
  const resolvedPrice =
    p.price_inc_gst != null
      ? Number(p.price_inc_gst)
      : p.unit_price != null
        ? Number(p.unit_price)
        : null;
  const nonPriced = phasePricingMode(phase) === "none";
  // Prefer API-annotated state (package matrix). SOF is always free / included.
  // SOF is open and free, except what the server marks as an upgrade
  const sofUpgrade = String((p as any).effective_state || p.state || "").toLowerCase() === "upgrade";
  const free = nonPriced && !sofUpgrade;
  const state = free
    ? "included"
    : ((p as any).effective_state || p.state || (p.is_upgrade ? "upgrade" : "included")).toLowerCase();
  const inclusion = free
    ? "included"
    : state === "upgrade"
      ? "upgrade"
      : state === "unavailable"
        ? "unavailable"
        : "included";
  // SOF: free. Internal: matrix price (upgrade amount or included null).
  const price = free ? null : resolvedPrice;
  const rawImages = Array.isArray((p as any).images) ? (p as any).images : [];
  const images = rawImages
    .map((im: any, i: number) => {
      if (typeof im === "string") return { url: mediaUrl(im), colour_label: "", is_primary: i === 0 };
      const url = mediaUrl(im?.url || im?.display_url || im?.image_url || "");
      if (!url) return null;
      return {
        url,
        colour_label: im?.colour_label || "",
        colour_finish: im?.colour_finish ?? null,
        is_primary: !!im?.is_primary || i === 0,
        sort_order: im?.sort_order ?? i,
      };
    })
    .filter(Boolean);
  const finishOpts = Array.isArray((p as any).finish_options)
    ? (p as any).finish_options.map((f: any) => ({
        id: f.id ?? null,
        name: f.name,
        slug: f.slug,
        swatch: f.swatch || "",
        state: f.state || f.effective_state || "included",
        effective_state: f.effective_state || f.state,
        unit_price: f.unit_price ?? f.price_inc_gst ?? null,
        price_inc_gst: f.price_inc_gst ?? f.unit_price ?? null,
        colour_lump_sum: f.colour_lump_sum ?? null,
        colour_state: f.colour_state ?? null,
        variant_id: f.variant_id ?? null,
        image_url: f.image_url ? mediaUrl(f.image_url) : "",
        image_urls: Array.isArray(f.image_urls) ? f.image_urls.map((u: string) => mediaUrl(u)).filter(Boolean) : undefined,
      }))
    : undefined;
  const finishNames = finishOpts?.map((f: any) => f.name) || colours;

  return {
    id: p.id,
    name: p.name,
    brand: p.supplier || "",
    imageUrl: mediaUrl(p.display_image_url || p.image_url || ""),
    images: images.length ? images : undefined,
    finishes: finishNames.length ? finishNames : undefined,
    finishOptions: finishOpts,
    activeColour: (p as any).confirmed_colour?.name || finishNames[0],
    inclusion,
    upgradePrice: inclusion === "upgrade" && price ? price : undefined,
    colourUpgrade: (p as any).colour_state === "upgrade" ? Number((p as any).colour_lump_sum || 0) : undefined,
    sku: p.sku || "",
    unit: p.unit || "ea",
    specs: p.description ? [String(p.description).slice(0, 160)] : undefined,
    description: p.description || "",
    categoryLabel: (p.category_label || "general").toLowerCase(),
    variant_id: (p as any).variant_id ?? null,
    phase,
    catId: p.selection_category ?? null,
    subId: p.subcategory ?? null,
    subLabel: p.subcategory_label || "",
    catLabel: p.category_label || "",
    baseProductId: Number(p.id),
    cardKey: String(p.id),
    colourSplit: false,
  };
}

/** The product priced for one colour, ready to save. */
function withColour(p: MarketProduct, colour: string, sofFree: boolean): MarketProduct {
  const { fin, state, price } = finishInfo(p, colour, sofFree);
  return {
    ...p,
    activeColour: colour,
    inclusion: state as MarketProduct["inclusion"],
    upgradePrice: price || undefined,
    variant_id: fin?.variant_id ?? p.variant_id ?? null,
  };
}

const PHASE_TITLE: Record<SelectionPhase, string> = { sof: "Exterior", internal: "Interior" };

export function PhaseMarketplace({ phase }: { phase: SelectionPhase }) {
  const [projectId, setProjectId] = useState<number | null>(null);
  const [access, setAccess] = useState<PhaseAccessRow[]>([]);
  const [products, setProducts] = useState<MarketProduct[]>([]);
  const [categories, setCategories] = useState<SelectionCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  // keep the header bag on the project this marketplace is adding to
  useEffect(() => {
    if (projectId) setActiveProjectId(projectId);
  }, [projectId]);

  /** Navigation state – hierarchical drill-down */
  const [activeTopId, setActiveTopId] = useState<number | null>(null);
  const [activeSubId, setActiveSubId] = useState<number | null>(null);

  /** one selection per subcategory OR (when no sub) per category.
   *  Keys: `sub:<id>` or `cat:<id>` -> catalog product id
   */
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [looseIds, setLooseIds] = useState<Set<number>>(new Set());
  /** catalog product id -> selection line id + qty */
  const [selectionMeta, setSelectionMeta] = useState<
    Record<number, { selectionId: number; quantity: number; colour?: string; approved?: boolean }>
  >({});
  /** Card key currently saving (colour-split aware) — not product id alone */
  const [adding, setAdding] = useState<string | null>(null);
  const [onlyTodo, setOnlyTodo] = useState(false);
  const [sort, setSort] = useState("default");
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detailColour, setDetailColour] = useState("");
  const closeDetail = useCallback(() => setDetailId(null), []);

  function notify(msg: string, ms = 2600) {
    setToast(msg);
    window.setTimeout(() => setToast(null), ms);
  }

  const writes = useRef(0);
  const syncTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(syncTimer.current), []);
  const load = useCallback(async (silent = false) => {
    // Ask for the SAME project the bag is showing, so "add" and "bag" can never disagree.
    const pinned = getActiveProjectId();
    const basePath = `/api/client/marketplace-bootstrap/?phase=${phase}`;
    const path = pinned ? `${basePath}&project=${pinned}` : basePath;
    const seq = writes.current;
    if (!silent) setLoading(true);
    setError(null);
    try {
      // ONE request: project + categories + products + selections + phase_access
      const apply = (boot: {
        project: ProjectSummary | null;
        categories: SelectionCategory[];
        products: CatalogRow[];
        selections: SelectionRow[];
        phase_access: PhaseAccessRow[];
        marketplace_locked?: boolean;
        message?: string | null;
      }) => {

      if (!boot.project) {
        setError(boot.message || "No project found for your account");
        setLoading(false);
        return;
      }

      setProjectId(boot.project.id);

      if (boot.marketplace_locked) {
        setCategories([]);
        setProducts([]);
        setAccess(Array.isArray(boot.phase_access) ? boot.phase_access : []);
        setError(boot.message || "Available once your contract is signed.");
        setLoading(false);
        return;
      }

      const cats = Array.isArray(boot.categories) ? boot.categories : [];
      const prods = Array.isArray(boot.products) ? boot.products : [];
      const existing = Array.isArray(boot.selections) ? boot.selections : [];
      const acc = Array.isArray(boot.phase_access) ? boot.phase_access : [];

      setCategories(cats.filter((c) => c.is_active !== false));
      setAccess(acc);

      const mapped = prods.map((p) => mapCard(p, phase));
      setProducts(mapped);

      const nextChosen: Record<string, number> = {};
      const loose = new Set<number>();
      const meta: Record<
        number,
        { selectionId: number; quantity: number; colour?: string; approved?: boolean }
      > = {};
      const prodById = new Map(mapped.map((p) => [Number(p.id), p]));
      existing.forEach((row) => {
        if (!row.catalog_product) return;
        const pid = Number(row.catalog_product);
        const prod = prodById.get(pid);
        const subId =
          prod?.subId ?? (row.subcategory != null ? Number(row.subcategory) : null);
        const catId =
          prod?.catId ??
          (row.selection_category != null ? Number(row.selection_category) : null);
        if (subId) nextChosen[`sub:${subId}`] = pid;
        else if (catId) nextChosen[`cat:${catId}`] = pid;
        else loose.add(pid);
        meta[pid] = {
          selectionId: Number(row.id),
          quantity: Number(row.quantity ?? 1) || 1,
          colour: row.colour || "",
          approved: !!row.is_approved,
        };
      });
      setChosen(nextChosen);
      setLooseIds(loose);
      setSelectionMeta(meta);
      setLoading(false);
      };
      // Paint the last known data at once, then refresh in the background.
      // A copy prefetched before a project was chosen is used only if it is for that project
      let cached = silent ? undefined : peekCache<any>(path);
      if (!silent && !cached && pinned) {
        const early = peekCache<any>(basePath);
        if (early?.project?.id === Number(pinned)) cached = early;
      }
      if (cached) apply(cached);
      let fresh: any;
      try {
        fresh = await apiFetch<any>(path);
      } catch (e) {
        // remembered project is not this account's (old login): forget it and use the default
        if (pinned && /project not found/i.test(e instanceof Error ? e.message : "")) {
          clearActiveProjectId();
          fresh = await apiFetch<any>(basePath);
        } else {
          throw e;
        }
      }
      if (seq !== writes.current) return; // a newer click is in progress
      storeCache(path, roleForPath(), fresh);
      apply(fresh);
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : "Failed to load marketplace");
    } finally {
      setLoading(false);
    }
  }, [phase]);

  useEffect(() => {
    load();
    const onCart = (e: Event) => {
      if ((e as CustomEvent).detail?.source !== "market") load(true); // changed in the bag drawer
    };
    window.addEventListener(CART_EVENT, onCart);
    return () => window.removeEventListener(CART_EVENT, onCart);
  }, [load]);

  const cartChanged = (cart?: unknown) =>
    window.dispatchEvent(new CustomEvent(CART_EVENT, { detail: { source: "market", cart } }));

  /* ---------- hierarchy helpers ---------- */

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

  /* progress: one choice per subcategory, or per top category when no subs */
  const selectionSlots = useMemo(() => {
    const slots = new Set<string>();
    const catsWithSubs = new Set<number>();
    products.forEach((p) => {
      if (p.subId) {
        slots.add(`sub:${p.subId}`);
        if (p.catId) catsWithSubs.add(p.catId);
      }
    });
    products.forEach((p) => {
      if (!p.subId && p.catId && !catsWithSubs.has(p.catId)) {
        slots.add(`cat:${p.catId}`);
      }
    });
    return slots;
  }, [products]);

  const doneCount = Object.keys(chosen).filter((k) => selectionSlots.has(k)).length;
  const totalCount = selectionSlots.size;

  /* ---------- choose a product ---------- */

  function slotKeyFor(p: MarketProduct): string | null {
    if (p.subId) return `sub:${p.subId}`;
    if (p.catId) return `cat:${p.catId}`;
    return null;
  }

  async function choose(p: MarketProduct, picked?: string) {
    if (!projectId) return;
    const accessRow = access.find((a) => a.phase === phase);
    const isLocked = accessRow?.state === "locked" || accessRow?.is_locked;
    if (isLocked) {
      notify(accessRow?.reason || "This phase is locked until the previous phase is approved.", 4200);
      return;
    }
    // Internal matrix: block unavailable colours; SOF is never unavailable
    if (phasePricingMode(phase) !== "none" && p.inclusion === "unavailable") {
      notify("This colour is not part of your package.", 4200);
      return;
    }
    const pid = Number(p.baseProductId ?? p.id);
    const slot = slotKeyFor(p);
    const prevChosen = chosen;
    const prevLoose = looseIds;
    const prevMeta = selectionMeta;
    const colour = picked || p.activeColour || selectionMeta[pid]?.colour || "";

    // Same product already selected with the same colour → no-op
    if (slot && chosen[slot] === pid && (selectionMeta[pid]?.colour || "") === colour) {
      notify(`${p.name}${colour ? ` (${colour})` : ""} is already selected. Use Remove to take it out.`);
      return;
    }
    // Same product, different colour → fall through so colour is updated on the cart line

    if (slot) {
      setChosen({ ...chosen, [slot]: pid });
    } else {
      if (looseIds.has(pid) && (selectionMeta[pid]?.colour || "") === colour) {
        notify(`${p.name} is already selected`);
        return;
      }
      setLooseIds(new Set(looseIds).add(pid));
    }

    const fin =
      p.finishOptions?.find((f) => f.name === colour) ||
      (p.finishOptions?.length === 1 ? p.finishOptions[0] : undefined);
    const priced = phasePricingMode(phase) !== "none";
    writes.current++;
    window.clearTimeout(syncTimer.current);
    setAdding(p.cardKey || String(pid));
    // Show the choice as selected straight away; rolled back below if the server refuses it
    setSelectionMeta((m) => {
      const next = { ...m };
      if (slot && prevChosen[slot]) delete next[prevChosen[slot]];
      next[pid] = { selectionId: 0, quantity: 1, colour };
      return next;
    });
    try {
      const res = await apiFetch<any>(`/api/client/projects/${projectId}/cart/add/`, {
        method: "POST",
        body: JSON.stringify({
          catalog_product: p.id,
          name: p.name,
          product_code: p.sku,
          colour,
          colour_finish: priced ? fin?.id ?? undefined : undefined,
          variant: priced ? fin?.variant_id ?? undefined : undefined,
          quantity: 1,
          phase,
          selection_category: p.catId,
          subcategory: p.subId,
          unit_price: p.upgradePrice ?? null,
          image_url: photoFor(p, colour),
          supplier: p.brand || "",
        }),
      });
      const replaced = slot && prevChosen[slot] && prevChosen[slot] !== pid
        ? " (replaced your earlier choice)"
        : "";
      notify(`Selected ${p.name}${replaced}`);
      setSelectionMeta((m) => {
        const next = { ...m };
        if (slot && prevChosen[slot]) delete next[prevChosen[slot]];
        if (res?.added) next[pid] = { selectionId: res.added.id, quantity: 1, colour };
        return next;
      });
      cartChanged(res?.cart);
      // The response already holds the result, so re-download the catalogue only once picking pauses
      syncTimer.current = window.setTimeout(() => load(true), 4000);
    } catch (e) {
      console.error(e);
      setChosen(prevChosen);
      setLooseIds(prevLoose);
      setSelectionMeta(prevMeta);
      notify(e instanceof Error ? e.message : "Could not save your selection", 4200);
      load(true); // make sure the screen matches what is really saved
    } finally {
      setAdding(null);
    }
  }

  async function unselect(p: MarketProduct) {
    if (!projectId) return;
    const accessRow = access.find((a) => a.phase === phase);
    const isLocked = accessRow?.state === "locked" || accessRow?.is_locked;
    if (isLocked) {
      notify(accessRow?.reason || "This phase is locked.", 4200);
      return;
    }
    const pid = Number(p.baseProductId ?? p.id);
    const meta = selectionMeta[pid];
    if (meta?.approved) {
      notify("This selection is approved and cannot be changed.");
      return;
    }
    const slot = slotKeyFor(p);
    const prevChosen = chosen;
    const prevLoose = looseIds;
    const prevMeta = selectionMeta;

    // Optimistic
    if (slot) {
      const next = { ...chosen };
      if (next[slot] === pid) delete next[slot];
      setChosen(next);
    } else {
      const next = new Set(looseIds);
      next.delete(pid);
      setLooseIds(next);
    }
    const nextMeta = { ...selectionMeta };
    delete nextMeta[pid];
    setSelectionMeta(nextMeta);

    writes.current++;
    setAdding(p.cardKey || String(pid));
    try {
      await apiFetch(`/api/client/projects/${projectId}/selections/`, {
        method: "DELETE",
        body: JSON.stringify({
          catalog_product: pid,
          selection_id: meta?.selectionId,
          subcategory: p.subId,
          selection_category: p.catId,
        }),
      });
      notify(`Removed ${p.name}`);
      cartChanged();
      load(true);
    } catch (e) {
      console.error(e);
      setChosen(prevChosen);
      setLooseIds(prevLoose);
      setSelectionMeta(prevMeta);
      notify(e instanceof Error ? e.message : "Could not unselect", 4200);
    } finally {
      setAdding(null);
    }
  }

  async function changeQty(p: MarketProduct, quantity: number) {
    if (!projectId) return;
    const pid = Number(p.baseProductId ?? p.id);
    const meta = selectionMeta[pid];
    if (!meta || meta.approved) {
      notify(meta?.approved ? "Approved selections cannot be edited." : "Select the product first.");
      return;
    }
    const q = Math.max(1, Number(quantity) || 1);
    setSelectionMeta({ ...selectionMeta, [pid]: { ...meta, quantity: q } });
    setAdding(p.cardKey || String(pid));
    try {
      await apiFetch(`/api/client/projects/${projectId}/selections/`, {
        method: "PATCH",
        body: JSON.stringify({
          catalog_product: pid,
          selection_id: meta.selectionId,
          quantity: q,
        }),
      });
      notify(`Quantity updated to ${q}`);
      cartChanged();
    } catch (e) {
      console.error(e);
      setSelectionMeta({ ...selectionMeta, [pid]: meta });
      notify(e instanceof Error ? e.message : "Could not update quantity", 4200);
    } finally {
      setAdding(null);
    }
  }

  const phaseAccess = access.find((a) => a.phase === phase);
  const locked = !!(phaseAccess?.state === "locked" || phaseAccess?.is_locked);
  const sofFree = phasePricingMode(phase) === "none";

  const subsOf = (id: number) => categories.filter((c) => c.parent === id);
  const isChosen = (p: MarketProduct) => {
    const slot = slotKeyFor(p);
    const pid = Number(p.id);
    return slot ? chosen[slot] === pid : looseIds.has(pid);
  };

  /* Products under headings, in the order categories are set up in Admin */
  const q = search.trim().toLowerCase();
  const order = topCategories.flatMap((t) => [t.id, ...subsOf(t.id).map((s) => s.id)]);
  const rank = (p: MarketProduct) => {
    const i = order.indexOf(p.subId ?? p.catId ?? -1);
    return i < 0 ? order.length : i;
  };
  const visible = products
    .filter((p) => {
      if (activeSubId && p.subId !== activeSubId) return false;
      if (!activeSubId && activeTopId && p.catId !== activeTopId && !subsOf(activeTopId).some((s) => s.id === p.subId))
        return false;
      const slot = slotKeyFor(p);
      if (onlyTodo && slot && chosen[slot]) return false;
      if (!q) return true;
      return [p.name, p.brand, p.sku, ...(p.finishOptions || []).map((f) => f.name), ...(p.finishes || [])].some((v) =>
        (v || "").toLowerCase().includes(q)
      );
    })
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (sort === "brand" ? (a.brand || "").localeCompare(b.brand || "") : 0) ||
        (sort !== "default" ? a.name.localeCompare(b.name) : 0)
    );

  const groups = new Map<string, { title: string; items: MarketProduct[] }>();
  for (const p of visible) {
    const key = slotKeyFor(p) || "other";
    const label = (id: number | null, fallback: string) => categories.find((c) => c.id === id)?.label || fallback;
    const top = label(p.catId, p.catLabel);
    const sub = p.subId ? label(p.subId, p.subLabel) : "";
    const title = sub && sub.toLowerCase() !== top.toLowerCase() ? `${top}: ${sub}` : sub || top || "Other";
    if (!groups.has(key)) groups.set(key, { title, items: [] });
    groups.get(key)!.items.push(p);
  }

  const choiceProps = (p: MarketProduct) => {
    const pid = Number(p.id);
    const saved = selectionMeta[pid];
    const slot = slotKeyFor(p);
    const selected = isChosen(p);
    return {
      sofFree,
      selected,
      savedColour: selected ? saved?.colour || "" : "",
      quantity: saved?.quantity || 1,
      approved: selected && !!saved?.approved,
      swaps: !selected && !!slot && !!chosen[slot],
      loading: adding === String(pid),
      locked,
      onChoose: (colour: string) => choose(withColour(p, colour, sofFree), colour),
      onRemove: () => unselect(p),
      onQuantity: (n: number) => changeQty(p, n),
    };
  };

  const pickCategory = (top: number | null, sub: number | null = null) => {
    setActiveTopId(top);
    setActiveSubId(sub);
  };

  const navItem = (label: string, active: boolean, onClick: () => void, done = false, indent = false) => (
    <button
      type="button"
      onClick={onClick}
      aria-current={active || undefined}
      className={cn(
        "flex shrink-0 items-center justify-between gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm lg:w-full lg:whitespace-normal",
        active ? "bg-stone-900 font-bold text-white" : "text-stone-700 hover:bg-stone-100",
        indent && "lg:pl-6"
      )}
    >
      <span>{label}</span>
      {done && <span aria-label="chosen" className={active ? "text-white" : "text-emerald-600"}>✓</span>}
    </button>
  );

  const detail = detailId == null ? null : products.find((x) => Number(x.id) === detailId);

  return (
    <ClientLuxuryShell packageTier="luxury">
      <Link href="/client/marketplace" className="text-sm text-stone-500 hover:underline">
        ‹ Marketplace
      </Link>
      <div className="mb-6 mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-stone-900">{PHASE_TITLE[phase]} selections</h1>
          <p className="text-sm text-stone-500">Pick one product for each area of your home.</p>
        </div>
        {totalCount > 0 && (
          <div className="w-full sm:w-64">
            <p className="mb-1 text-sm font-bold text-stone-700">
              {doneCount} of {totalCount} chosen
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-stone-200">
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(doneCount / totalCount) * 100}%` }} />
            </div>
          </div>
        )}
      </div>

      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-stone-900 px-5 py-2.5 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-80 animate-pulse rounded-2xl bg-stone-100" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-8 text-center text-sm text-amber-900">
          <p className="font-medium">{error}</p>
          <button type="button" onClick={() => load()} className="mt-4 underline">
            Try again
          </button>
        </div>
      ) : (
        <div className="lg:grid lg:grid-cols-[14rem_1fr] lg:items-start lg:gap-8">
          <nav aria-label="Categories" className="mb-4 space-y-1 lg:sticky lg:top-20 lg:mb-0 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
            {/* Phones: one scrolling row of categories, then one of subcategories */}
            <div className="flex gap-1 overflow-x-auto pb-1 lg:block lg:space-y-1">
              {navItem("All products", !activeTopId, () => pickCategory(null))}
              {topCategories.map((t) => (
                <div key={t.id} className="shrink-0 lg:space-y-1">
                  {navItem(t.label, activeTopId === t.id && !activeSubId, () => pickCategory(t.id), !!chosen[`cat:${t.id}`])}
                  <div className="hidden lg:block">
                    {subsOf(t.id).map((s) => (
                      <div key={s.id}>
                        {navItem(s.label, activeSubId === s.id, () => pickCategory(t.id, s.id), !!chosen[`sub:${s.id}`], true)}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {activeTopId && subsOf(activeTopId).length > 0 && (
              <div className="flex gap-1 overflow-x-auto lg:hidden">
                {subsOf(activeTopId).map((s) => (
                  <div key={s.id} className="shrink-0">
                    {navItem(s.label, activeSubId === s.id, () => pickCategory(activeTopId, s.id), !!chosen[`sub:${s.id}`])}
                  </div>
                ))}
              </div>
            )}
          </nav>

          <div className="min-w-0">
            {locked && (
              <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                {phaseAccess?.reason || "You can browse now. Choosing opens once the previous stage is approved."}
              </p>
            )}
            <div className="mb-6 flex flex-wrap items-center gap-3">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, brand or colour"
                aria-label="Search products"
                className="w-full rounded-xl border border-stone-200 bg-white px-4 sm:w-auto sm:flex-1 py-2.5 text-sm outline-none focus:border-stone-900"
              />
              <label className="flex items-center gap-2 text-sm text-stone-600">
                <input type="checkbox" checked={onlyTodo} onChange={(e) => setOnlyTodo(e.target.checked)} />
                Still to choose
              </label>
              <select aria-label="Sort products" value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm">
                <option value="default">Recommended</option>
                <option value="name">Name A–Z</option>
                <option value="brand">Brand A–Z</option>
              </select>
            </div>

            {groups.size === 0 && (
              <p className="rounded-2xl border border-dashed border-stone-300 p-10 text-center text-sm text-stone-500">
                {q ? "Nothing matches your search." : onlyTodo ? "You have chosen everything here." : "No products here yet. Your coordinator will add them."}
              </p>
            )}

            <div className="space-y-10">
              {Array.from(groups, ([key, g]) => (
                <section key={key}>
                  <h2 className="mb-3 text-lg font-bold text-stone-900">{g.title}</h2>
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {g.items.map((p) => (
                      <MarketCard
                        key={p.id}
                        p={p}
                        {...choiceProps(p)}
                        onOpen={(colour) => {
                          setDetailColour(colour);
                          setDetailId(Number(p.id));
                        }}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}

      {detail && (
        <ProductDetail p={detail} {...choiceProps(detail)} initialColour={detailColour} onClose={closeDetail} />
      )}
    </ClientLuxuryShell>
  );
}
