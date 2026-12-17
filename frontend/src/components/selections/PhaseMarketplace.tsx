"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { ProductCard, type ProductCardData } from "@/components/selections/ProductCard";
import { apiFetch, cn, mediaUrl, peekCache, storeCache } from "@/lib/api";
import { roleForPath } from "@/lib/auth-storage";
import { CART_EVENT } from "@/components/client/CartButton";
import {
  SELECTION_PHASE_META,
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
  const state = nonPriced
    ? "included"
    : ((p as any).effective_state || p.state || (p.is_upgrade ? "upgrade" : "included")).toLowerCase();
  const inclusion = nonPriced
    ? "included"
    : state === "upgrade"
      ? "upgrade"
      : state === "unavailable"
        ? "unavailable"
        : "included";
  // SOF: free. Internal: matrix price (upgrade amount or included null).
  const price = nonPriced ? null : resolvedPrice;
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
    colourUpgrade: !nonPriced && (p as any).colour_state === "upgrade" ? Number((p as any).colour_lump_sum || 0) : undefined,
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

/**
 * Mirror every catalogue colour/finish as its own marketplace card.
 *
 * Pricing rules (from package matrix / backend annotate_catalog_rows):
 * - SOF (phasePricingMode = "none"): every colour is Included and free.
 * - Internal (package_priced): each colour uses matrix state
 *   included | upgrade | unavailable with the matrix unit price / lump sum.
 *
 * Unavailable colours still appear (greyed) so the client sees the full
 * catalogue range for that product — they just cannot select them.
 */
function expandProductsByColour(
  products: MarketProduct[],
  phase: SelectionPhase
): MarketProduct[] {
  const sofFree = phasePricingMode(phase) === "none";
  const out: MarketProduct[] = [];

  for (const p of products) {
    // Prefer API finish_options (catalogue + matrix). Fall back to legacy names.
    const opts =
      (p.finishOptions && p.finishOptions.length > 0
        ? p.finishOptions
        : (p.finishes || []).map((name) => ({
            name,
            state: sofFree ? "included" : p.inclusion || "included",
            effective_state: sofFree ? "included" : p.inclusion || "included",
            price_inc_gst: sofFree ? 0 : p.upgradePrice ?? null,
            unit_price: sofFree ? 0 : p.upgradePrice ?? null,
            colour_lump_sum: sofFree ? 0 : p.colourUpgrade ?? null,
            variant_id: p.variant_id ?? null,
            image_url: photoFor(p, name) || p.imageUrl,
            swatch: "",
          }))) || [];

    const makeCard = (
      fin: (typeof opts)[number] | null,
      split: boolean
    ): MarketProduct => {
      // SOF: always free / included regardless of matrix noise
      let state = (
        sofFree
          ? "included"
          : (fin?.effective_state || fin?.state || p.inclusion || "included")
      ) as "included" | "upgrade" | "unavailable";
      if (sofFree) state = "included";

      const rawPrice = sofFree
        ? null
        : fin?.price_inc_gst ?? fin?.unit_price ?? p.upgradePrice ?? null;
      const price =
        state === "upgrade" && rawPrice != null && Number(rawPrice) > 0
          ? Number(rawPrice)
          : undefined;

      const lump =
        sofFree
          ? undefined
          : fin?.colour_lump_sum != null && Number(fin.colour_lump_sum) > 0
            ? Number(fin.colour_lump_sum)
            : undefined;

      const colourName = fin?.name || p.activeColour;
      const colourImg =
        (fin as any)?.image_url ||
        photoFor(p, colourName) ||
        p.imageUrl;

      // Gallery only for this colour when split
      const finishId =
        fin && typeof fin === "object" && "id" in fin && (fin as { id?: number | null }).id != null
          ? Number((fin as { id?: number | null }).id)
          : null;
      const images = !fin
        ? p.images
        : (p.images || []).filter((im) => {
            if (typeof im === "string") return true;
            const label = (im.colour_label || "").trim().toLowerCase();
            const imgFinishId = im.colour_finish ?? null;
            if (!label && imgFinishId == null) return true;
            if (finishId != null && imgFinishId === finishId) return true;
            if (label && colourName && label === colourName.toLowerCase()) return true;
            return false;
          });

      // Single-finish option list so ProductCard shows the colour strip, not a multi picker
      const singleFinish = fin
        ? [
            {
              ...fin,
              state,
              effective_state: state,
              price_inc_gst: sofFree ? 0 : fin.price_inc_gst ?? fin.unit_price ?? null,
              unit_price: sofFree ? 0 : fin.unit_price ?? fin.price_inc_gst ?? null,
              colour_lump_sum: sofFree ? 0 : fin.colour_lump_sum ?? null,
            },
          ]
        : p.finishOptions;

      return {
        ...p,
        id: p.id,
        baseProductId: Number(p.baseProductId ?? p.id),
        cardKey: fin ? `${p.id}::${fin.name}` : String(p.id),
        colourSplit: split,
        name: p.name,
        activeColour: colourName,
        finishOptions: singleFinish,
        finishes: fin ? [fin.name] : p.finishes,
        inclusion: state,
        upgradePrice: price,
        variant_id: fin?.variant_id ?? p.variant_id ?? null,
        imageUrl: colourImg,
        images,
        colourUpgrade: lump,
      };
    };

    if (opts.length === 0) {
      // Product with no colour variants — still one card (SOF free / Internal matrix on product)
      out.push(
        makeCard(null, false)
      );
      continue;
    }

    if (opts.length === 1) {
      out.push(makeCard(opts[0], true));
      continue;
    }

    // Multiple colours from catalogue → one card each (including unavailable)
    for (const fin of opts) {
      out.push(makeCard(fin, true));
    }
  }
  return out;
}

export function PhaseMarketplace({ phase }: { phase: SelectionPhase }) {
  const meta = SELECTION_PHASE_META[phase];
  const [projectId, setProjectId] = useState<number | null>(null);
  const [access, setAccess] = useState<PhaseAccessRow[]>([]);
  const [products, setProducts] = useState<MarketProduct[]>([]);
  const [categories, setCategories] = useState<SelectionCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<string | null>(null);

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

  function notify(msg: string, ms = 2600) {
    setToast(msg);
    window.setTimeout(() => setToast(null), ms);
  }

   const writes = useRef(0);
  const load = useCallback(async (silent = false) => {
    const path = `/api/client/marketplace-bootstrap/?phase=${phase}`;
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
      const cached = silent ? undefined : peekCache<any>(path);
      if (cached) apply(cached);
      const fresh = await apiFetch<any>(path);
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

  /* products visible at current drill level */
  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = products.filter((p) => {
      if (q) {
        const hit =
          p.name.toLowerCase().includes(q) ||
          (p.brand || "").toLowerCase().includes(q) ||
          (p.sku || "").toLowerCase().includes(q) ||
          (p.finishOptions || []).some((f) => f.name.toLowerCase().includes(q));
        if (!hit) return false;
      }
      if (activeSubId) {
        return p.subId === activeSubId;
      }
      if (activeTopId) {
        // products directly under top OR under any of its subs
        return (
          p.catId === activeTopId ||
          (p.subId != null && subCategories.some((s) => s.id === p.subId))
        );
      }
      return true;
    });
    // One card per catalogue colour; SOF free, Internal matrix-priced
    const expanded = expandProductsByColour(rows, phase);
    if (sort === "default") return expanded;
    return [...expanded].sort((a, b) =>
      String((a as any)[sort] || "").localeCompare(String((b as any)[sort] || ""))
    );
  }, [products, search, activeTopId, activeSubId, subCategories, sort, phase]);

  /** Group colour cards under their parent product for organised subcategory listings */
  const productGroups = useMemo(() => {
    const map = new Map<
      number,
      {
        baseId: number;
        name: string;
        brand: string;
        sku: string;
        cards: MarketProduct[];
      }
    >();
    for (const p of visibleProducts) {
      const baseId = Number(p.baseProductId ?? p.id);
      let g = map.get(baseId);
      if (!g) {
        g = {
          baseId,
          name: p.name,
          brand: p.brand || "",
          sku: p.sku || "",
          cards: [],
        };
        map.set(baseId, g);
      }
      g.cards.push(p);
    }
    const groups = Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    );
    for (const g of groups) {
      g.cards.sort((a, b) =>
        (a.activeColour || "").localeCompare(b.activeColour || "", undefined, {
          sensitivity: "base",
        })
      );
    }
    return groups;
  }, [visibleProducts]);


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
      notify(`${p.name}${colour ? ` (${colour})` : ""} is already selected. Use Unselect to remove it.`);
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
    setAdding(p.cardKey || String(pid));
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
      load(true); // background sync: no skeletons
    } catch (e) {
      console.error(e);
      setChosen(prevChosen);
      setLooseIds(prevLoose);
      setSelectionMeta(prevMeta);
      notify(e instanceof Error ? e.message : "Could not save your selection", 4200);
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

  /** Changing colour on an already selected product saves it straight away. */
  async function changeColour(p: MarketProduct, colour: string) {
    const pid = Number(p.baseProductId ?? p.id);
    const cur = selectionMeta[pid];
    if (!projectId || !cur || cur.approved) return;
    const fin = p.finishOptions?.find((f) => f.name === colour);
    const priced = phasePricingMode(phase) !== "none";
    writes.current++;
    setSelectionMeta((m) => ({ ...m, [pid]: { ...cur, colour } }));
    try {
      await apiFetch(`/api/client/projects/${projectId}/selections/`, {
        method: "PATCH",
        body: JSON.stringify({
          selection_id: cur.selectionId,
          colour,
          image_url: photoFor(p, colour),
          colour_finish: priced ? fin?.id ?? undefined : undefined,
          variant: priced ? fin?.variant_id ?? undefined : undefined,
        }),
      });
      cartChanged();
    } catch (e) {
      setSelectionMeta((m) => ({ ...m, [pid]: cur }));
      notify(e instanceof Error ? e.message : "Could not change the colour", 4200);
    }
  }

  const phaseAccess = access.find((a) => a.phase === phase);
  const locked = phaseAccess?.state === "locked" || phaseAccess?.is_locked;

  function goBack() {
    if (activeSubId) {
      setActiveSubId(null);
    } else if (activeTopId) {
      setActiveTopId(null);
    }
  }

  return (
    <ClientLuxuryShell packageTier="luxury">
      <div className="mb-6">
        {/* Breadcrumb */}
        <nav className="mb-3 flex flex-wrap items-center gap-1 text-xs text-stone-500">
          <Link href="/client/marketplace" className="hover:underline">
            Marketplace
          </Link>
          <span>›</span>
          <button
            type="button"
            onClick={() => {
              setActiveTopId(null);
              setActiveSubId(null);
            }}
            className="hover:underline"
            style={{ color: !activeTopId ? meta.accent : undefined }}
          >
            {meta.label}
          </button>
          {activeTop && (
            <>
              <span>›</span>
              <button
                type="button"
                onClick={() => setActiveSubId(null)}
                className="hover:underline"
                style={{ color: !activeSubId ? meta.accent : undefined }}
              >
                {activeTop.icon ? `${activeTop.icon} ` : ""}
                {activeTop.label}
              </button>
            </>
          )}
          {activeSub && (
            <>
              <span>›</span>
              <span style={{ color: meta.accent }}>
                {activeSub.icon ? `${activeSub.icon} ` : ""}
                {activeSub.label}
              </span>
            </>
          )}
        </nav>

        <div
          className="rounded-2xl border px-5 py-4"
          style={{ borderColor: meta.accent + "55", background: meta.accent + "12" }}
        >
          <div className="flex items-center gap-3">
            <span className="text-2xl">{meta.icon}</span>
            <div className="flex-1">
              <h1 className="text-xl font-semibold text-stone-900">
                {activeSub
                  ? activeSub.label
                  : activeTop
                    ? activeTop.label
                    : `${meta.label} Marketplace`}
              </h1>
              <p className="text-sm text-stone-600">
                {activeSub
                  ? `Choose one product from ${activeSub.label}`
                  : activeTop
                    ? `Select a subcategory under ${activeTop.label}`
                    : meta.blurb}
              </p>
            </div>
            {(activeTopId || activeSubId) && (
              <button
                type="button"
                onClick={goBack}
                className="rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                ← Back
              </button>
            )}
          </div>

          {totalCount > 0 && (
            <div className="mt-4">
              <div className="mb-1 flex justify-between text-xs text-stone-600">
                <span>
                  {doneCount} of {totalCount} groups selected
                </span>
                <span>{Math.round((doneCount / Math.max(totalCount, 1)) * 100)}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-white/60">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${(doneCount / Math.max(totalCount, 1)) * 100}%`,
                    background: meta.accent,
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Toolbar */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search products…"
          className="w-full max-w-xs rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm outline-none focus:border-stone-400"
        />
        <label className="flex items-center gap-2 text-sm text-stone-600">
          <input
            type="checkbox"
            checked={onlyTodo}
            onChange={(e) => setOnlyTodo(e.target.checked)}
          />
          Show only incomplete groups
        </label>
      </div>

      {/* Live selection summary */}
      {Object.keys(selectionMeta).length > 0 && (
        <div className="mb-5 overflow-hidden rounded-2xl border border-emerald-200 bg-emerald-50/70">
          <div className="flex items-center justify-between gap-3 border-b border-emerald-100 px-4 py-2.5">
            <div className="text-sm font-semibold text-emerald-900">
              Your selections · {Object.keys(selectionMeta).length}
            </div>
            <button
              type="button"
              onClick={() => load()}
              className="text-xs font-medium text-emerald-800 underline-offset-2 hover:underline"
            >
              Refresh
            </button>
          </div>
          <ul className="divide-y divide-emerald-100">
            {Object.entries(selectionMeta).map(([pid, m]) => {
              const prod = products.find((x) => Number(x.id) === Number(pid));
              if (!prod) return null;
              return (
                <li key={pid} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-white">
                    {prod.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photoFor(prod, m.colour)} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-stone-300">◇</div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-stone-900">{prod.name}</div>
                    <div className="truncate text-[11px] text-stone-500">
                      {(() => {
                        const cat = prod.catLabel || "";
                        const sub = prod.subLabel || "";
                        const place = cat && sub && cat.toLowerCase() !== sub.toLowerCase()
                          ? `${cat} · ${sub}`
                          : cat || sub;
                        return [place, m.colour].filter(Boolean).join(" · ") || "Selected";
                      })()}
                      {m.approved ? " · Approved" : ""}
                    </div>
                  </div>
                  <div className="text-xs font-semibold text-emerald-800">×{m.quantity}</div>
                  {!m.approved && (
                    <button
                      type="button"
                      onClick={() => unselect(prod)}
                      className="rounded-full border border-rose-200 bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-rose-700 hover:bg-rose-50"
                    >
                      Remove
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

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
      ) : error ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-8 text-center text-sm text-amber-900">
          <p className="font-medium">{error}</p>
          {locked && <p className="mt-2 text-xs">{phaseAccess?.reason}</p>}
          <button type="button" onClick={() => load()} className="mt-4 text-sm underline">
            Retry
          </button>
        </div>
      ) : (
        <>
          {/* Category tree: jump to any category or subcategory */}
          <nav aria-label="Categories" className="mb-4 rounded-2xl border border-stone-200 bg-white p-3 text-sm">
            <div className="mb-2 flex justify-between gap-2">
              <button type="button" className="font-semibold underline" onClick={() => { setActiveTopId(null); setActiveSubId(null); }}>All categories</button>
              <select aria-label="Sort products" value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-lg border px-2 py-1">
                <option value="default">Recommended</option>
                <option value="name">Name A–Z</option>
                <option value="brand">Brand A–Z</option>
              </select>
            </div>
            {topCategories.map((top) => {
              const subs = categories.filter((c) => c.parent === top.id);
              const count = products.filter((x) => x.catId === top.id || subs.some((s) => s.id === x.subId)).length;
              return (
                <div key={top.id} className="flex flex-wrap items-center gap-1.5 border-t border-stone-100 py-1.5">
                  <button type="button" onClick={() => { setActiveTopId(top.id); setActiveSubId(null); }}
                    className={cn("w-40 text-left font-medium", activeTopId === top.id && "text-amber-700")}>
                    {top.label} ({count})
                  </button>
                  {subs.map((s) => (
                    <button key={s.id} type="button" onClick={() => { setActiveTopId(top.id); setActiveSubId(s.id); }}
                      className={cn("rounded-full border px-2.5 py-0.5 text-xs", activeSubId === s.id && "bg-stone-900 text-white")}>
                      {s.label} ({products.filter((x) => x.subId === s.id).length})
                    </button>
                  ))}
                </div>
              );
            })}
          </nav>

          {/* ========== LEVEL 0: Top categories ========== */}
          {!activeTopId && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {topCategories.length === 0 ? (
                <div className="col-span-full rounded-2xl border border-dashed border-stone-200 bg-white p-10 text-center text-sm text-stone-500">
                  No categories configured for {meta.label}. Ask your coordinator to set them up in
                  Admin → Categories.
                </div>
              ) : (
                topCategories.map((cat) => {
                  const subs = categories.filter((c) => c.parent === cat.id);
                  const subIds = new Set(subs.map((s) => s.id));
                  const doneInCat = Object.keys(chosen).filter((k) =>
                    subIds.has(Number(k))
                  ).length;
                  const totalInCat = subs.filter((s) =>
                    products.some((p) => p.subId === s.id)
                  ).length;

                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setActiveTopId(cat.id);
                        setActiveSubId(null);
                      }}
                      className="group flex flex-col rounded-2xl border border-stone-200 bg-white p-5 text-left shadow-sm transition hover:border-stone-300 hover:shadow-md"
                    >
                      <div className="mb-3 flex items-start justify-between">
                        <span className="text-3xl">{cat.icon || "📁"}</span>
                        {totalInCat > 0 && (
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[11px] font-medium",
                              doneInCat === totalInCat
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-stone-100 text-stone-600"
                            )}
                          >
                            {doneInCat}/{totalInCat}
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-semibold text-stone-900 group-hover:underline">
                        {cat.label}
                      </h3>
                      {cat.description && (
                        <p className="mt-1 line-clamp-2 text-xs text-stone-500">
                          {cat.description}
                        </p>
                      )}
                      <p className="mt-3 text-xs text-stone-400">
                        {subs.length > 0
                          ? `${subs.length} subcategor${subs.length === 1 ? "y" : "ies"}`
                          : "View products"}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* ========== LEVEL 1: Subcategories of selected top ========== */}
          {activeTopId && !activeSubId && (
            <div className="space-y-6">
              {subCategories.length > 0 ? (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {subCategories
                    .filter((sub) => {
                      if (!onlyTodo) return true;
                      return !chosen[`sub:${sub.id}`];
                    })
                    .map((sub) => {
                      const count = products.filter((p) => p.subId === sub.id).length;
                      const isDone = !!chosen[`sub:${sub.id}`];
                      const picked = isDone
                        ? products.find((p) => Number(p.id) === chosen[`sub:${sub.id}`])
                        : null;

                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => setActiveSubId(sub.id)}
                          className={cn(
                            "group flex flex-col rounded-2xl border bg-white p-5 text-left shadow-sm transition hover:shadow-md",
                            isDone
                              ? "border-emerald-300 ring-1 ring-emerald-100"
                              : "border-stone-200 hover:border-stone-300"
                          )}
                        >
                          <div className="mb-3 flex items-start justify-between">
                            <span className="text-2xl">{sub.icon || "📂"}</span>
                            {isDone ? (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                                ✓ Selected
                              </span>
                            ) : (
                              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-500">
                                {count} option{count === 1 ? "" : "s"}
                              </span>
                            )}
                          </div>
                          <h3 className="text-base font-semibold text-stone-900 group-hover:underline">
                            {sub.label}
                          </h3>
                          {picked && (
                            <p className="mt-1 text-xs text-emerald-700">
                              Current: {picked.name}
                            </p>
                          )}
                          {sub.description && !picked && (
                            <p className="mt-1 line-clamp-2 text-xs text-stone-500">
                              {sub.description}
                            </p>
                          )}
                        </button>
                      );
                    })}
                </div>
              ) : null}

              {/* Products attached directly to the top category (no subcategory) */}
              {visibleProducts.filter((p) => !p.subId && p.catId === activeTopId).length > 0 && (
                <div>
                  <h3 className="mb-3 text-sm font-medium text-stone-600">
                    Products in {activeTop?.label}
                  </h3>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 items-stretch">
                    {visibleProducts
                      .filter((p) => !p.subId && p.catId === activeTopId)
                      .map((p) => {
                        const pid = Number(p.baseProductId ?? p.id);
                        const meta = selectionMeta[pid];
                        const productSelected =
                          p.subId
                            ? chosen[`sub:${p.subId}`] === pid
                            : p.catId
                              ? chosen[`cat:${p.catId}`] === pid
                              : looseIds.has(pid);
                        // Only highlight the colour card that matches the saved colour
                        const colourMatch =
                          !p.colourSplit ||
                          !meta?.colour ||
                          (p.activeColour || "").toLowerCase() === meta.colour.toLowerCase();
                        const isSelected = productSelected && colourMatch;
                        return (
                          <ProductCard
                            key={p.cardKey || String(p.id)}
                            className="h-full"
                            product={{
                              ...p,
                              quantity: meta?.quantity || 1,
                              activeColour: p.activeColour,
                              unit: p.unit || "ea",
                            }}
                            selected={isSelected}
                            loading={adding === (p.cardKey || String(pid))}
                            onSelect={(_, colour) => choose(p, colour || p.activeColour)}
                            onUnselect={() => unselect(p)}
                            onQuantityChange={(prod, q) => changeQty(p, q)}
                            onView={() => setDetailId(pid)}
                          />
                        );
                      })}
                  </div>
                </div>
              )}

              {subCategories.length === 0 &&
                visibleProducts.filter((p) => p.catId === activeTopId).length === 0 && (
                  <div className="rounded-2xl border border-dashed border-stone-200 bg-white p-10 text-center text-sm text-stone-500">
                    No subcategories or products under {activeTop?.label} yet.
                  </div>
                )}
            </div>
          )}

          {/* ========== LEVEL 2: Products of selected subcategory ========== */}
          {activeSubId && (
            <div className="space-y-8">
              {visibleProducts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-stone-200 bg-white p-10 text-center text-sm text-stone-500">
                  No products in this group
                  {search ? " matching your search" : ""}.
                </div>
              ) : (
                productGroups.map((group) => {
                  const meta = selectionMeta[group.baseId];
                  const productSelected = chosen[`sub:${activeSubId}`] === group.baseId;
                  const selectedColour = meta?.colour || "";
                  return (
                    <section
                      key={group.baseId}
                      className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm"
                    >
                      {/* Product header — groups its colour cards */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 bg-stone-50 px-4 py-3">
                        <div className="min-w-0">
                          <h3 className="truncate text-base font-semibold text-stone-900">
                            {group.name}
                          </h3>
                          <p className="truncate text-xs text-stone-500">
                            {[group.brand, group.sku].filter(Boolean).join(" · ") || "Catalogue product"}
                            {" · "}
                            {group.cards.length} colour{group.cards.length === 1 ? "" : "s"}
                          </p>
                        </div>
                        {productSelected && selectedColour ? (
                          <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
                            Selected · {selectedColour}
                          </span>
                        ) : (
                          <span className="rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-medium text-stone-500">
                            Choose a colour
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 items-stretch">
                        {group.cards.map((p) => {
                          const pid = group.baseId;
                          const colourMatch =
                            !p.colourSplit ||
                            !selectedColour ||
                            (p.activeColour || "").toLowerCase() === selectedColour.toLowerCase();
                          const isSelected = productSelected && colourMatch;
                          return (
                            <ProductCard
                              key={p.cardKey || `${pid}::${p.activeColour || ""}`}
                              className="h-full"
                              product={{
                                ...p,
                                quantity: meta?.quantity || 1,
                                activeColour: p.activeColour,
                                unit: (p as any).unit || "ea",
                              }}
                              selected={isSelected}
                              loading={adding === (p.cardKey || String(pid))}
                              onSelect={(_, colour) => choose(p, colour || p.activeColour)}
                              onUnselect={() => unselect(p)}
                              onQuantityChange={(prod, q) => changeQty(p, q)}
                              onView={() => setDetailId(pid)}
                            />
                          );
                        })}
                      </div>
                    </section>
                  );
                })
              )}
            </div>
          )}
        </>
      )}

      {/* Product detail sheet — advanced colour / image division */}
      {detailId != null && (() => {
        const p = products.find((x) => Number(x.id) === detailId);
        if (!p) return null;
        const isSel =
          (p.subId && chosen[`sub:${p.subId}`] === Number(p.id)) ||
          (!p.subId && p.catId && chosen[`cat:${p.catId}`] === Number(p.id)) ||
          looseIds.has(Number(p.id));
        const meta = selectionMeta[Number(p.id)];
        const activeColour = meta?.colour || p.activeColour || p.finishOptions?.[0]?.name || "";
        const finishes = p.finishOptions || [];
        const activeFinish = finishes.find((f) => f.name === activeColour) || finishes[0] || null;

        const imagesForColour = (colourName?: string): string[] => {
          const key = (colourName || "").trim().toLowerCase();
          const fin = key ? finishes.find((f) => f.name.toLowerCase() === key) : null;
          const urls: string[] = [];
          const push = (u?: string | null) => {
            if (!u) return;
            const m = mediaUrl(u);
            if (m && !urls.includes(m)) urls.push(m);
          };
          if (fin) {
            push(fin.image_url);
            (fin.image_urls || []).forEach(push);
          }
          const imgs = (p.images || []) as { url: string; colour_label?: string; colour_finish?: number | null }[];
          for (const im of imgs) {
            if (!im?.url) continue;
            const label = (im.colour_label || "").trim().toLowerCase();
            if (fin) {
              if (
                (label && label === fin.name.toLowerCase()) ||
                (im.colour_finish != null && fin.id != null && im.colour_finish === fin.id)
              ) {
                push(im.url);
              }
            }
          }
          if (urls.length === 0) {
            push(p.imageUrl);
            for (const im of imgs) {
              if (im?.url && !im.colour_label && im.colour_finish == null) push(im.url);
            }
            if (urls.length === 0) {
              for (const im of imgs) if (im?.url) push(im.url);
            }
          }
          return urls;
        };

        const gallery = imagesForColour(activeColour);
        const hero = gallery[0] || photoFor(p, activeColour) || p.imageUrl || "";

        return (
          <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-4 sm:items-center">
            <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
              <div className="relative aspect-[16/10] bg-stone-100">
                {hero ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={hero} alt={p.name} className="h-full w-full object-cover" />
                ) : null}
                <button
                  type="button"
                  onClick={() => setDetailId(null)}
                  className="absolute right-3 top-3 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-stone-700 shadow"
                >
                  Close
                </button>
                {activeColour && (
                  <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
                    {activeColour}
                  </span>
                )}
              </div>

              {gallery.length > 1 && (
                <div className="flex gap-2 overflow-x-auto border-b border-stone-100 bg-stone-50 px-4 py-3">
                  {gallery.map((url, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={url + i}
                      src={url}
                      alt=""
                      className={cn(
                        "h-14 w-14 shrink-0 rounded-lg object-cover border-2",
                        i === 0 ? "border-stone-900" : "border-transparent opacity-70"
                      )}
                    />
                  ))}
                </div>
              )}

              <div className="space-y-4 p-5">
                <div>
                  <h2 className="text-lg font-semibold text-stone-900">{p.name}</h2>
                  <p className="text-sm text-stone-500">
                    {[p.brand, p.sku, p.catLabel, p.subLabel && p.subLabel.toLowerCase() !== (p.catLabel || "").toLowerCase() ? p.subLabel : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {p.specs?.[0] && <p className="text-sm text-stone-600">{p.specs[0]}</p>}
                {p.description && <p className="text-sm text-stone-600">{p.description}</p>}

                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="rounded-full bg-stone-100 px-2.5 py-1 font-medium text-stone-700">
                    {(activeFinish?.effective_state || activeFinish?.state || p.inclusion) === "upgrade"
                      ? "Upgrade"
                      : "Included"}
                  </span>
                  {activeFinish?.price_inc_gst != null &&
                    (activeFinish.effective_state || activeFinish.state) === "upgrade" &&
                    Number(activeFinish.price_inc_gst) > 0 && (
                      <span className="rounded-full bg-orange-50 px-2.5 py-1 font-semibold text-orange-700">
                        +{activeFinish.price_inc_gst}
                      </span>
                    )}
                  {isSel && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800">
                      Selected ×{meta?.quantity || 1}
                    </span>
                  )}
                </div>

                {finishes.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-400">
                        Colours &amp; finishes
                      </h3>
                      <span className="text-[11px] text-stone-400">
                        {finishes.filter((f) => (f.effective_state || f.state) !== "unavailable").length} available
                      </span>
                    </div>
                    <div
                      className={cn(
                        "grid gap-2",
                        finishes.length <= 2 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"
                      )}
                    >
                      {finishes.map((f) => {
                        const s = (f.effective_state || f.state || "unavailable") as string;
                        const disabled = s === "unavailable";
                        const isActive = f.name === activeColour;
                        const preview = imagesForColour(f.name)[0] || f.image_url || null;
                        return (
                          <button
                            key={String(f.id ?? f.name)}
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                              if (disabled) return;
                              changeColour(p, f.name);
                            }}
                            className={cn(
                              "flex flex-col overflow-hidden rounded-xl border text-left transition",
                              isActive
                                ? "border-stone-900 bg-stone-900 text-white shadow-md"
                                : "border-stone-200 bg-white hover:border-stone-400",
                              disabled && "cursor-not-allowed opacity-40"
                            )}
                          >
                            <div className="relative aspect-[5/3] bg-stone-100">
                              {preview ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={mediaUrl(preview)} alt={f.name} className="h-full w-full object-cover" />
                              ) : f.swatch ? (
                                <div className="h-full w-full" style={{ background: f.swatch }} />
                              ) : (
                                <div className="flex h-full items-center justify-center text-[10px] text-stone-300">
                                  No image
                                </div>
                              )}
                              {f.swatch && (
                                <span
                                  className="absolute bottom-1.5 left-1.5 h-4 w-4 rounded-full border-2 border-white shadow"
                                  style={{ background: f.swatch }}
                                />
                              )}
                              {isActive && (
                                <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-stone-900 shadow">
                                  <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                  </svg>
                                </span>
                              )}
                            </div>
                            <div className="px-2 py-1.5">
                              <div className={cn("truncate text-xs font-medium", isActive ? "text-white" : "text-stone-800")}>
                                {f.name}
                              </div>
                              <div className={cn("text-[10px]", isActive ? "text-white/70" : "text-stone-400")}>
                                {s === "included"
                                  ? "Included"
                                  : s === "upgrade" && f.price_inc_gst != null && Number(f.price_inc_gst) > 0
                                    ? `+${f.price_inc_gst}`
                                    : s === "upgrade"
                                      ? "Upgrade"
                                      : "Unavailable"}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex gap-2 pt-1">
                  {isSel ? (
                    <button
                      type="button"
                      onClick={() => { unselect(p); setDetailId(null); }}
                      className="flex-1 rounded-xl border border-rose-200 bg-rose-50 py-2.5 text-sm font-semibold text-rose-700"
                    >
                      Unselect
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => { choose(p); setDetailId(null); }}
                      className="flex-1 rounded-xl bg-stone-900 py-2.5 text-sm font-semibold text-white"
                    >
                      Select{activeColour ? ` · ${activeColour}` : ""}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </ClientLuxuryShell>
  );
}

