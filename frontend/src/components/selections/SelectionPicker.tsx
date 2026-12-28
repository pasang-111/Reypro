"use client";

/**
 * Guided selection picker — shared by the client portal and staff Selection Studio.
 *
 *   1. Category tiles   (progress: "3 of 7 categories chosen")
 *   2. Sub-category rail (only when a category has sub-categories)
 *   3. Product cards     (colour swatches, Included / +Upgrade)
 *   4. Review drawer     (quantities, totals, save / submit)
 *
 * Same props and same API calls as before — only the experience changed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, unwrap, formatMoney, mediaUrl, cn, peekCache, storeCache } from "@/lib/api";
import type { CatalogProduct, SelectionItem, SelectionPhase } from "@/lib/types";
import { PHASE_LABELS } from "@/lib/types";
import { phasePricingMode, normalizePhase } from "@/lib/stages";
import { Confetti, ProgressBar } from "@/components/ui/delight";

export type PickerLine = {
  key: string;
  catalog_product_id: number;
  name: string;
  colour: string;
  id?: number;
  unit_price: number;
  quantity: number;
  unit: string;
  image_url?: string;
  is_upgrade?: boolean;
  package_tier?: string;
  product_code?: string;
  selection_category?: number | null;
  /** Top-level category id used for grouping / progress */
  category_id?: number | null;
  category_label?: string;
  subcategory_id?: number | null;
  subcategory_label?: string;
  /** Linked catalog variant / colour finish when colour-specific pricing applies */
  variant_id?: number | null;
  colour_finish_id?: number | null;
};

/** One product per folder: the subcategory when there is one, else the category. */
export function groupKeyOf(l: { category_id?: number | null; subcategory_id?: number | null }): string {
  return l.subcategory_id ? `s${l.subcategory_id}` : `c${l.category_id ?? 0}`;
}

type Props = {
  projectId: number;
  phase: SelectionPhase;
  staffMode?: boolean;
  locked?: boolean;
  canRequestChanges?: boolean;
  onSubmitted?: () => void;
};

type CategoryNode = {
  id: number; // 0 = uncategorised
  label: string;
  icon: string;
  description: string;
  sort: number;
  products: CatalogProduct[];
  subs: { id: number; label: string; sort: number; count: number }[];
};

const UNCATEGORISED = 0;

function lineKey(productId: number, colour: string) {
  return `${productId}::${(colour || "").toLowerCase()}`;
}
function isNonPricedPhase(phase: string) {
  return phasePricingMode(phase) === "none";
}
/** @deprecated use isNonPricedPhase — SOF (incl. windows) is non-priced */
function isSofPhase(phase: string) {
  return isNonPricedPhase(phase);
}
function effectivePrice(phase: string, raw: number | null | undefined) {
  if (isNonPricedPhase(phase)) return 0;
  return Number(raw || 0);
}


const COLOUR_HEX: Record<string, string> = {
  white: "#ffffff", "pure white": "#fbfbfa", ivory: "#f6f1e3", cream: "#f3ead2", natural: "#e7dcc3",
  black: "#1c1917", charcoal: "#3b3835", graphite: "#4b4947", grey: "#9ca3af", gray: "#9ca3af",
  "light grey": "#d4d4d8", "dark grey": "#52525b", silver: "#c7c9cc", stone: "#b9b09f",
  beige: "#d9c9a8", sand: "#d8c39a", taupe: "#a99985", brown: "#7c5a3c", oak: "#b88a52",
  walnut: "#5a3e2b", timber: "#a47a4a", blue: "#3b6fb6", navy: "#1f2f4d", green: "#4a7c59",
  sage: "#9caf88", red: "#b4382f", terracotta: "#c2694a", gold: "#c9a227", brass: "#b5933a",
  bronze: "#8c6a3b", chrome: "#d4d7da", "matte black": "#222222", "brushed nickel": "#b5b7b9",
};
function colourDot(name: string): string | null {
  const k = name.trim().toLowerCase();
  if (COLOUR_HEX[k]) return COLOUR_HEX[k];
  // match on any known word inside e.g. "Dune White Gloss"
  for (const word of Object.keys(COLOUR_HEX)) {
    if (word.length > 3 && k.includes(word)) return COLOUR_HEX[word];
  }
  return null;
}

type FinishOpt = {
  id?: number | null;
  name: string;
  swatch?: string;
  state?: string;
  effective_state?: string;
  unit_price?: number | null;
  price_inc_gst?: number | null;
  colour_lump_sum?: number | null;
  variant_id?: number | null;
  image_url?: string;
};

function finishOptionsFor(p: CatalogProduct & { finish_options?: FinishOpt[] }): FinishOpt[] {
  const raw = (p as any).finish_options as FinishOpt[] | undefined;
  if (Array.isArray(raw) && raw.length) return raw;
  // Legacy colour_options → synthetic options (same price)
  const names = coloursForLegacy(p);
  return names.map((name) => ({
    name,
    state: (p as any).state || (p.is_upgrade ? "upgrade" : "included"),
    unit_price: effectivePriceLegacy(p),
    price_inc_gst: effectivePriceLegacy(p),
    colour_lump_sum: (p as any).colour_lump_sum ?? null,
    variant_id: (p as any).variant_id ?? null,
  }));
}

function coloursForLegacy(p: CatalogProduct): string[] {
  const raw = p.colour_options as unknown;
  if (Array.isArray(raw) && raw.length) return raw.map(String);
  if (typeof raw === "string" && raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed.map(String);
    } catch {
      const split = raw.split(",").map((s) => s.trim()).filter(Boolean);
      if (split.length) return split;
    }
  }
  return ["Default"];
}

function coloursFor(p: CatalogProduct): string[] {
  const opts = finishOptionsFor(p as any);
  if (opts.length) return opts.map((o) => o.name);
  return coloursForLegacy(p);
}

function effectivePriceLegacy(p: CatalogProduct): number {
  const n = Number((p as any).unit_price ?? (p as any).price_inc_gst ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function finishForColour(p: CatalogProduct, colour: string): FinishOpt | null {
  const opts = finishOptionsFor(p as any);
  const key = (colour || "").toLowerCase();
  return opts.find((o) => (o.name || "").toLowerCase() === key) || opts[0] || null;
}

/** Pick the product photo tagged with this colour; fall back to the main image. */
function photoForColour(p: CatalogProduct, colour?: string): string {
  const main = mediaUrl((p as any).display_image_url || (p as any).image_url, 480);
  const imgs = Array.isArray((p as any).images) ? ((p as any).images as any[]) : [];
  const key = (colour || "").trim().toLowerCase();
  const fin = finishOptionsFor(p as any).find((o) => (o.name || "").toLowerCase() === key);
  const own = fin?.image_url;
  if (own) return mediaUrl(own, 480);
  if (!key || !imgs.length) return main;
  const norm = (im: any) => ({
    url: mediaUrl(typeof im === "string" ? im : im?.url || im?.display_url || im?.image_url || "", 480),
    label: String(typeof im === "string" ? "" : im?.colour_label || "").trim().toLowerCase(),
    finish: typeof im === "string" ? null : im?.colour_finish ?? null,
  });
  const list = imgs.map(norm).filter((x) => x.url);
  const hit =
    (fin?.id ? list.find((x) => x.finish === fin.id) : undefined) ||
    list.find((x) => x.label && x.label === key) ||
    list.find((x) => x.label && (x.label.includes(key) || key.includes(x.label)));
  return hit ? hit.url : main;
}

function ProductImage({ src, name, icon }: { src?: string; name: string; icon?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[var(--rc-gold-soft)] to-stone-100">
        <span className="text-4xl opacity-60">{icon || name.slice(0, 1)}</span>
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={name} loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(true)} />;
}

import { CART_EVENT } from "@/components/client/CartButton";
import { setActiveProjectId } from "@/lib/stages";

export function SelectionPicker({
  projectId,
  phase,
  staffMode = false,
  locked = false,
  canRequestChanges = true,
  onSubmitted,
}: Props) {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [cart, setCart] = useState<Record<string, PickerLine>>({});
  /** Colour the user is hovering / last clicked per product → swaps the card photo */
  const [previewColour, setPreviewColour] = useState<Record<number, string>>({});
  const [savedKeys, setSavedKeys] = useState<string>("");
  const [search, setSearch] = useState("");
  const [activeCat, setActiveCat] = useState<number | null>(null); // null = overview
  const [activeSub, setActiveSub] = useState<number | "all">("all");
  const [onlyIncluded, setOnlyIncluded] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState(0);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [bump, setBump] = useState(0);
  /** Client requested changes on an approved phase — unlocks picker until re-submit */
  const [changeRequested, setChangeRequested] = useState(false);
  const [requestingChange, setRequestingChange] = useState(false);
  const [requestSent, setRequestSent] = useState(false);
  const [requestNote, setRequestNote] = useState("");
  const topRef = useRef<HTMLDivElement>(null);

  // Approved/locked phases stay read-only for clients until they (or staff) reopen.
  // After "Request changes", client can edit and must re-submit for staff re-approval.
  const readOnly = locked && !staffMode && !changeRequested;

  /* ── load ─────────────────────────────────── */
  // The catalogue (hundreds of priced products) does not change when the cart does, so a cart
  // change only re-reads the selections. Re-downloading the whole catalogue after every click is
  // what made the grid reload and flicker.
  const productsRef = useRef<CatalogProduct[]>([]);
  const load = useCallback(async (selectionsOnly: boolean | Event = false) => {
    const onlySelections = selectionsOnly === true && productsRef.current.length > 0;
    try {
      // Only products ASSIGNED to this project are offered.
      const catPath = staffMode
        ? `/api/supervisor/catalog-products/?phase=${phase}&project=${projectId}`
        : `/api/client/catalog-products/?phase=${phase}&project=${projectId}`;
      const selPath = staffMode
        ? `/api/supervisor/projects/${projectId}/selections/?phase=${phase}`
        : `/api/client/projects/${projectId}/selections/?phase=${phase}`;
      // Reuse the last catalogue for this project + phase so reopening the studio doesn't wait for
      // hundreds of products again. Selections are always read fresh.
      const role = staffMode ? "staff" : "client";
      const cached = onlySelections ? undefined : peekCache<any>(catPath, role);
      const catalogP = onlySelections
        ? null
        : apiFetch<any>(catPath).then((fresh) => {
            storeCache(catPath, role, fresh);
            return fresh;
          });
      let freshArrived = false;
      // Once painted from the cache, swap in the fresh catalogue when it arrives
      if (cached) {
        catalogP
          ?.then((fresh) => {
            const list = unwrap<CatalogProduct>(fresh);
            freshArrived = true;
            productsRef.current = list;
            setProducts(list);
          })
          .catch(() => {});
      }
      const [prods, sels] = await Promise.all([cached ?? catalogP, apiFetch<any>(selPath)]);
      const productList = prods ? unwrap<CatalogProduct>(prods) : productsRef.current;
      const selList = unwrap<SelectionItem>(sels);
      if (prods && !freshArrived) {
        productsRef.current = productList;
        setProducts(productList);
      }

      const byId = new Map(productList.map((p) => [p.id, p]));
      const next: Record<string, PickerLine> = {};
      for (const s of selList) {
        const pid = (s as any).catalog_product || 0;
        const colour = s.colour || "";
        const key = lineKey(pid || s.id, colour);
        const prod = pid ? byId.get(pid) : undefined;
        next[key] = {
          key,
          id: s.id,
          catalog_product_id: pid,
          colour_finish_id: (s as any).colour_finish ?? null,
          variant_id: (s as any).catalog_variant ?? null,
          name: s.name,
          colour,
          unit_price: effectivePrice(phase, s.unit_price),
          quantity: Number(s.quantity || 1),
          unit: s.unit || "ea",
          image_url: s.display_image_url || s.image_url,
          product_code: s.product_code,
          selection_category: s.selection_category,
          category_id: prod?.category_id ?? null,
          category_label: prod?.category_label || s.category_label || "",
          subcategory_id: prod?.subcategory_id ?? null,
          subcategory_label: prod?.subcategory_label || "",
        };
      }
      setCart(next);
      setSavedKeys(snapshot(next));
    } catch (e: any) {
      setError(e?.message || "Failed to load catalogue");
    } finally {
      setLoading(false);
    }
  }, [projectId, phase, staffMode]);

  useEffect(() => {
    load();
  }, [load]);

  // keep the header bag on the project this picker is adding to
  useEffect(() => {
    if (!staffMode) setActiveProjectId(projectId);
  }, [projectId, staffMode]);

  /* ── derived: category tree ───────────────── */
  const tree = useMemo<CategoryNode[]>(() => {
    const map = new Map<number, CategoryNode>();
    for (const p of products) {
      const id = p.category_id || UNCATEGORISED;
      let node = map.get(id);
      if (!node) {
        node = {
          id,
          label: p.category_label || "More to explore",
          icon: p.category_icon || "",
          description: p.category_description || "",
          sort: p.category_sort_order ?? 9999,
          products: [],
          subs: [],
        };
        map.set(id, node);
      }
      node.products.push(p);
      if (p.subcategory_id) {
        let sub = node.subs.find((s) => s.id === p.subcategory_id);
        if (!sub) {
          sub = { id: p.subcategory_id, label: p.subcategory_label || "", sort: p.subcategory_sort_order ?? 0, count: 0 };
          node.subs.push(sub);
        }
        sub.count += 1;
      }
    }
    const list = Array.from(map.values());
    list.forEach((n) => n.subs.sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label)));
    return list.sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label));
  }, [products]);

  const cartLines = useMemo(() => Object.values(cart), [cart]);
  const inCartIds = useMemo(() => new Set(cartLines.map((l) => l.catalog_product_id)), [cartLines]);

  // category id -> count of selected lines
  const pickedByCat = useMemo(() => {
    const m = new Map<number, number>();
    for (const l of cartLines) {
      const id = l.category_id || UNCATEGORISED;
      m.set(id, (m.get(id) || 0) + 1);
    }
    return m;
  }, [cartLines]);

  const chosenCats = tree.filter((c) => (pickedByCat.get(c.id) || 0) > 0).length;
  const upgradeTotal = cartLines.reduce(
    (sum, l) => sum + (l.unit_price > 0 ? l.unit_price * l.quantity : 0),
    0
  );
  const dirty = snapshot(cart) !== savedKeys;

  // When parent reports unlocked (staff reopened), clear local change-request flag
  useEffect(() => {
    if (!locked) {
      setChangeRequested(false);
      setRequestSent(false);
      setRequestNote("");
    }
  }, [locked]);

  // keep a browser warning while there are unsaved changes
  useEffect(() => {
    if (!dirty || readOnly) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty, readOnly]);

  const q = search.trim().toLowerCase();
  const searching = q.length > 0;
  const catNode = activeCat === null ? null : tree.find((c) => c.id === activeCat) || null;

  const PAGE = 36;
  const [shown, setShown] = useState(PAGE);
  const visibleProducts = useMemo(() => {
    let list: CatalogProduct[];
    if (searching) list = products;
    else if (catNode) list = catNode.products;
    else list = [];
    if (!searching && activeSub !== "all") list = list.filter((p) => p.subcategory_id === activeSub);
    if (onlyIncluded) list = list.filter((p) => !(p.is_upgrade || effectivePrice(phase, p.unit_price) > 0));
    if (searching) {
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.supplier || "").toLowerCase().includes(q) ||
          (p.sku || "").toLowerCase().includes(q) ||
          (p.category_label || "").toLowerCase().includes(q) ||
          (p.subcategory_label || "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [products, catNode, activeSub, onlyIncluded, searching, q]);
  useEffect(() => setShown(PAGE), [catNode, activeSub, onlyIncluded, q]);

  /* ── actions ──────────────────────────────── */
  function openCategory(id: number) {
    setActiveCat(id);
    setActiveSub("all");
    setOnlyIncluded(false);
    setSearch("");
    window.setTimeout(() => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  }

  function nextCategory() {
    const idx = tree.findIndex((c) => c.id === activeCat);
    const next = tree[idx + 1];
    if (next) openCategory(next.id);
    else {
      setActiveCat(null);
      setReviewOpen(true);
    }
  }

  // Client changes save at once; staff keep the draft-then-save flow.
  async function cartCall(path: string, method: string, body?: object) {
    setError(null);
    setSaving(true);
    try {
      const res: any = await apiFetch(`/api/client/projects/${projectId}/cart/${path}`, { method, body: body && JSON.stringify(body) });
      if (res?.replaced?.length) setNotice(`Replaced ${res.replaced.join(", ")}.`);
      window.dispatchEvent(new Event(CART_EVENT));
    } catch (e: any) {
      setError(e?.message || "Could not update your cart");
    } finally {
      setSaving(false);
    }
  }

  // reload after any cart change, including ones made in the header drawer
  useEffect(() => {
    if (staffMode) return;
    const onCart = () => {
      load(true);
    };
    window.addEventListener(CART_EVENT, onCart);
    return () => window.removeEventListener(CART_EVENT, onCart);
  }, [load, staffMode]);

  function toggle(p: CatalogProduct, colour: string) {
    const fin = finishForColour(p, colour);
    const finPrice = fin ? Number(fin.unit_price ?? fin.price_inc_gst ?? p.unit_price ?? 0) : Number(p.unit_price ?? 0);
    if (fin && fin.state === "unavailable") return;
    if (readOnly) return;
    const key = lineKey(p.id, colour);
    setCart((prev) => {
      if (prev[key]) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      // One product per folder (subcategory, or category if it has none):
      // picking a new one swaps out the previous choice in that folder.
      const g = groupKeyOf({ category_id: p.category_id ?? null, subcategory_id: p.subcategory_id ?? null });
      const base: Record<string, PickerLine> = {};
      for (const [k, l] of Object.entries(prev)) {
        if (l.catalog_product_id && groupKeyOf(l) === g) continue;
        base[k] = l;
      }
      return {
        ...base,
        [key]: {
          key,
          catalog_product_id: p.id,
          name: p.name,
          colour,
          unit_price: effectivePrice(phase, finPrice),
          variant_id: fin?.variant_id ?? (p as any).variant_id ?? null,
          colour_finish_id: fin?.id ?? null,
          quantity: 1,
          unit: p.unit || "ea",
          image_url: (fin?.image_url) || p.display_image_url || p.image_url,
          is_upgrade: (fin?.state === "upgrade") || p.is_upgrade,
          package_tier: p.package_tier,
          product_code: p.sku || p.product_code,
          selection_category: p.selection_category,
          category_id: p.category_id ?? null,
          category_label: p.category_label,
          subcategory_id: p.subcategory_id ?? null,
          subcategory_label: p.subcategory_label,
        },
      };
    });
    setBump((b) => b + 1);
  }

  function setQty(key: string, qty: number) {
    if (readOnly) return;
    const id = cart[key]?.id;
    if (!staffMode && id) return void cartCall(`${id}/`, "PATCH", { quantity: Math.max(1, qty) });
    setCart((prev) => {
      if (!prev[key]) return prev;
      return { ...prev, [key]: { ...prev[key], quantity: Math.max(1, Math.min(999, qty)) } };
    });
  }

  function removeLine(key: string) {
    if (readOnly) return;
    const id = cart[key]?.id;
    if (!staffMode && id) return void cartCall(`${id}/`, "DELETE");
    setCart((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  const stageKeyForPhase = (p: SelectionPhase) => {
    const stageMap: Record<string, string> = {
      sof_external: "sof_external",
      product_selection: "harvey_norman",
      windows: "sof_external",
    };
    return stageMap[p];
  };

  /**
   * Client asks the team to reopen an approved / locked phase.
   * This only NOTIFIES staff. The phase stays locked until an admin reopens it;
   * the client is then notified and can edit and re-submit.
   */
  async function requestChanges() {
    if (staffMode || !locked) return;
    setRequestingChange(true);
    setError(null);
    try {
      const stage = stageKeyForPhase(phase);
      if (!stage) throw new Error("Unknown phase");
      const res: any = await apiFetch(
        `/api/client/projects/${projectId}/stages/${stage}/request-changes/`,
        {
          method: "POST",
          body: JSON.stringify({ message: requestNote.trim() }),
        }
      );
      setRequestSent(true);
      setNotice(
        res?.detail || "Request sent. Our team will reopen this phase and notify you."
      );
      window.setTimeout(() => setNotice(null), 6000);
    } catch (e: any) {
      setError(
        e?.message || "Could not send your request — please try again or contact your project team."
      );
    } finally {
      setRequestingChange(false);
    }
  }

  async function save(submit = false) {
    if (readOnly) {
      setError("This phase is locked.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const lines = cartLines.map((l) => ({
        catalog_product: l.catalog_product_id || null,
        name: l.name,
        colour: l.colour,
        // without these the server re-prices the line with no colour
        colour_finish: l.colour_finish_id ?? undefined,
        variant: l.variant_id ?? undefined,
        unit_price: effectivePrice(phase, l.unit_price),
        quantity: l.quantity,
        unit: l.unit,
        product_code: l.product_code,
        selection_category: l.selection_category,
        phase,
        image_url: l.image_url,
      }));
      const path = staffMode
        ? `/api/supervisor/projects/${projectId}/selections/bulk/`
        : `/api/client/projects/${projectId}/selections/bulk/`;
      // a long list takes a while to save: allow 90 s instead of the usual 30
      const slow = new AbortController();
      const timer = window.setTimeout(() => slow.abort(), 90_000);
      await apiFetch(path, {
        method: "POST",
        body: JSON.stringify({ phase, lines, replace: true }),
        signal: slow.signal,
      }).finally(() => window.clearTimeout(timer));

      if (submit && !staffMode) {
        const stage = stageKeyForPhase(phase);
        if (stage) {
          await apiFetch(`/api/client/projects/${projectId}/stages/${stage}/submit/`, {
            method: "POST",
            body: JSON.stringify({}),
          });
        }
      }
      if (submit && !staffMode) {
        setChangeRequested(false);
        setJustSubmitted(true);
        setCelebrate((c) => c + 1);
      } else {
        setNotice("Selections saved.");
        window.setTimeout(() => setNotice(null), 3000);
      }
      setReviewOpen(false);
      await load();
      onSubmitted?.();
    } catch (e: any) {
      setError(e?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  /* ── render ───────────────────────────────── */
  if (loading && products.length === 0 && !justSubmitted) {
    return (
      <div className="space-y-6">
        <div className="rc-skeleton h-12 w-2/3" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="rc-skeleton h-44" />
          ))}
        </div>
      </div>
    );
  }

  if (justSubmitted) {
    return (
      <div className="rc-bounce-in rc-luxe mx-auto max-w-xl rounded-3xl p-10 text-center">
        <Confetti fire={celebrate} />
        <div className="relative z-[1]">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-b from-[#e8cf7a] to-[var(--rc-gold)] text-4xl text-[var(--rc-charcoal)] shadow-rc-gold">
            ✓
          </div>
          <h2 className="mt-6 font-display text-3xl font-semibold">Beautifully done.</h2>
          <p className="mt-3 text-sm text-stone-300">
            Your {PHASE_LABELS[phase] || "selections"} are with our team. We’ll review them and let you know —
            approval unlocks your next step.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <a
              href="/client/selections"
              className="rounded-xl bg-gradient-to-b from-[#d4b03a] to-[var(--rc-gold)] px-6 py-3 text-sm font-bold text-[var(--rc-charcoal)] shadow-rc-gold"
            >
              Back to my steps
            </a>
            <button
              type="button"
              onClick={() => setJustSubmitted(false)}
              className="rounded-xl border border-white/25 px-5 py-3 text-sm font-semibold text-white/90 hover:bg-white/10"
            >
              Review my choices
            </button>
          </div>
        </div>
      </div>
    );
  }

  const showProducts = searching || catNode !== null;

  return (
    <div className="relative pb-28" ref={topRef}>
      <Confetti fire={celebrate} />

      {upgradeTotal > 0 && (
        <details className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-stone-900">
          <summary className="cursor-pointer font-semibold">What makes up your {formatMoney(upgradeTotal)} upgrades</summary>
          <ul className="mt-2">
            {cartLines.filter((l) => l.unit_price > 0).map((l) => (
              <li key={l.key} className="flex justify-between gap-3 border-t border-amber-200 py-1.5">
                <span>{[l.category_label, l.name, l.colour].filter(Boolean).join(" · ")}</span>
                <span className="shrink-0">{formatMoney(l.unit_price * l.quantity)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Header: progress + search */}
      <div className="mb-6 grid gap-4 lg:grid-cols-[1fr_auto] lg:items-end">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[var(--rc-charcoal)]">
            {PHASE_LABELS[phase] || phase}
          </h2>
          <p className="mt-1 text-sm text-stone-500">
            {readOnly
              ? "This step is locked. If you need to change your selections, send a request and our team will reopen it for you."
              : changeRequested
              ? "Editing unlocked. Update your choices and submit again for staff re-approval."
              : tree.length > 1
              ? "Pick a category, choose your finishes, then review. Saved items stay in your cart as Draft. Submit when ready — office reviews, then you sign any upgrades. Fully included packages skip invoice and payment."
              : "Choose your products and colours. Saved items stay in your cart as Draft. Submit when ready — office reviews, then you sign any upgrades. Fully included packages skip invoice and payment."}
          </p>
          {readOnly && !staffMode && canRequestChanges && (
            requestSent ? (
              <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-900">
                Request sent. Our team has been notified and will reopen this step shortly.
              </p>
            ) : (
              <div className="mt-3 max-w-md space-y-2">
                <textarea
                  value={requestNote}
                  onChange={(e) => setRequestNote(e.target.value)}
                  rows={2}
                  placeholder="What would you like to change? (optional)"
                  className="w-full rounded-xl border border-sky-200 bg-white px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  disabled={requestingChange}
                  onClick={() => requestChanges()}
                  className="rounded-xl border border-sky-300 bg-sky-50 px-4 py-2 text-sm font-semibold text-sky-900 transition hover:bg-sky-100 disabled:opacity-50"
                >
                  {requestingChange ? "Sending…" : "Request to reopen this step"}
                </button>
              </div>
            )
          )}
          {tree.length > 0 && (
            <div className="mt-4 max-w-md">
              <ProgressBar
                value={chosenCats}
                max={tree.length}
                label={`${chosenCats} of ${tree.length} categories chosen`}
                right={cartLines.length ? `${cartLines.length} selected` : "Nothing selected yet"}
                tone={chosenCats === tree.length ? "emerald" : "gold"}
              />
            </div>
          )}
        </div>
        <div className="relative w-full lg:w-80">
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400">⌕</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search any product, brand or code…"
            className="w-full rounded-2xl border border-[var(--rc-border)] bg-white py-3 pl-9 pr-9 text-sm shadow-rc-sm transition focus:border-[var(--rc-gold)] focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="rc-fade-up mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="rc-fade-up mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          ✓ {notice}
        </div>
      )}

      {/* ── Level 1: category tiles ── */}
      {!showProducts && (
        <>
          {tree.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-stone-300 bg-white py-16 text-center">
              <div className="text-4xl">🛋️</div>
              <p className="mt-3 font-display text-lg font-semibold">Nothing to choose from yet</p>
              <p className="mt-1 text-sm text-stone-500">Our team is still preparing the catalogue for this step.</p>
            </div>
          ) : (
            <div className="rc-stagger-auto grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {tree.map((c) => {
                const picked = pickedByCat.get(c.id) || 0;
                return (
                  <button
                    key={c.id}
                    type="button"
                    data-done={picked > 0}
                    onClick={() => openCategory(c.id)}
                    className="rc-tile group flex flex-col rounded-3xl border border-[var(--rc-border)] bg-white p-5 text-left shadow-rc-sm"
                  >
                    <div className="flex items-start justify-between">
                      <span
                        className={cn(
                          "flex h-14 w-14 items-center justify-center rounded-2xl text-2xl transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3",
                          picked > 0
                            ? "bg-gradient-to-b from-[#e8cf7a] to-[var(--rc-gold)]"
                            : "bg-[var(--rc-charcoal)] text-white"
                        )}
                      >
                        {picked > 0 && !c.icon ? "✓" : c.icon || "◆"}
                      </span>
                      {picked > 0 ? (
                        <span className="rc-pop rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
                          ✓ {picked} chosen
                        </span>
                      ) : (
                        <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-semibold text-stone-500">
                          {c.products.length} options
                        </span>
                      )}
                    </div>
                    <h3 className="mt-4 font-display text-xl font-semibold text-stone-900">{c.label}</h3>
                    {c.description && <p className="mt-1 line-clamp-2 text-sm text-stone-500">{c.description}</p>}
                    {c.subs.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {c.subs.slice(0, 4).map((s) => (
                          <span key={s.id} className="rounded-full bg-[var(--rc-gold-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--rc-gold-hover)]">
                            {s.label}
                          </span>
                        ))}
                        {c.subs.length > 4 && (
                          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-500">
                            +{c.subs.length - 4}
                          </span>
                        )}
                      </div>
                    )}
                    <span className="mt-4 text-sm font-semibold text-[var(--rc-gold-hover)]">
                      {picked > 0 ? "Keep exploring" : "Start here"} →
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ── Level 2/3: sub-categories + products ── */}
      {showProducts && (
        <div className="rc-fade-up">
          {/* breadcrumb */}
          <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setActiveCat(null);
              }}
              className="rounded-full border border-[var(--rc-border)] bg-white px-3 py-1.5 font-medium text-stone-600 transition hover:border-[var(--rc-gold)] hover:bg-[var(--rc-gold-soft)]"
            >
              ← All categories
            </button>
            {searching ? (
              <span className="font-semibold text-stone-800">
                Results for “{search}” <span className="text-stone-400">({visibleProducts.length})</span>
              </span>
            ) : (
              catNode && (
                <>
                  <span className="text-stone-300">›</span>
                  <span className="font-semibold text-stone-800">
                    {catNode.icon} {catNode.label}
                  </span>
                </>
              )
            )}
          </div>

          {/* sub-category rail */}
          {!searching && catNode && catNode.subs.length > 0 && (
            <div className="no-scrollbar -mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1">
              {[{ id: "all" as const, label: "All", count: catNode.products.length }, ...catNode.subs].map((s) => {
                const active = activeSub === s.id;
                const pickedHere =
                  s.id === "all"
                    ? 0
                    : cartLines.filter((l) => l.subcategory_label === s.label && l.category_id === catNode.id).length;
                return (
                  <button
                    key={String(s.id)}
                    type="button"
                    onClick={() => setActiveSub(s.id)}
                    className={cn(
                      "shrink-0 rounded-full border px-4 py-2 text-sm font-semibold transition active:scale-[0.97]",
                      active
                        ? "rc-pop border-[var(--rc-charcoal)] bg-[var(--rc-charcoal)] text-white shadow-rc-md"
                        : "border-[var(--rc-border)] bg-white text-stone-600 hover:border-[var(--rc-gold)]"
                    )}
                  >
                    {s.label}
                    <span className={cn("ml-1.5 text-xs", active ? "text-[var(--rc-gold)]" : "text-stone-400")}>
                      {s.count}
                    </span>
                    {pickedHere > 0 && <span className="ml-1.5 text-xs text-emerald-500">●</span>}
                  </button>
                );
              })}
            </div>
          )}

          <div className="mb-4 flex items-center justify-between">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-stone-600">
              <input
                type="checkbox"
                checked={onlyIncluded}
                onChange={(e) => setOnlyIncluded(e.target.checked)}
                className="h-4 w-4 accent-[var(--rc-gold)]"
              />
              Show only included items
            </label>
          </div>

          {visibleProducts.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-stone-300 bg-white py-14 text-center text-stone-500">
              No products match. Try another sub-category or clear your search.
            </div>
          ) : (
            <>
            <div className="rc-stagger-auto grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visibleProducts.slice(0, shown).map((p) => {
                const colours = coloursFor(p);
                const finishOpts = finishOptionsFor(p as any);
                // Default display price from first available finish or product
                const defaultFinish = finishOpts.find((f) => f.state !== "unavailable") || finishOpts[0];
                const price = effectivePrice(
                  phase,
                  defaultFinish?.unit_price ?? defaultFinish?.price_inc_gst ?? p.unit_price
                );
                const upgrade = !isSofPhase(phase) && (
                  (defaultFinish?.state === "upgrade") ||
                  p.is_upgrade ||
                  price > 0
                );
                const selected = inCartIds.has(p.id);
                return (
                  <div
                    key={p.id}
                    className={cn(
                      "rc-zoom group flex flex-col overflow-hidden rounded-3xl border bg-white shadow-rc-sm transition duration-300 hover:-translate-y-1 hover:shadow-rc-lg",
                      selected ? "border-[var(--rc-gold)] ring-2 ring-[var(--rc-gold)]/40" : "border-[var(--rc-border)]"
                    )}
                  >
                    <div className="relative aspect-[4/3] overflow-hidden bg-stone-100">
                      <ProductImage key={photoForColour(p, previewColour[p.id])} src={photoForColour(p, previewColour[p.id])} name={p.name} icon={p.category_icon} />
                      <div className="absolute left-3 top-3">
                        {upgrade ? (
                          <span className="rounded-full bg-[var(--rc-charcoal)]/90 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[var(--rc-gold)] backdrop-blur">
                            + Upgrade {price > 0 ? formatMoney(price) : ""}
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-600/95 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
                            Included
                          </span>
                        )}
                      </div>
                      {selected && (
                        <span className="rc-pop absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-[var(--rc-gold)] text-sm font-bold text-[var(--rc-charcoal)] shadow-rc-gold">
                          ✓
                        </span>
                      )}
                    </div>
                    <div className="flex flex-1 flex-col p-4">
                      {(searching || !catNode) && p.category_label && (
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--rc-gold-hover)]">
                          {p.category_label}
                          {p.subcategory_label ? ` › ${p.subcategory_label}` : ""}
                        </div>
                      )}
                      <div className="line-clamp-2 font-display text-base font-semibold leading-snug text-stone-900">
                        {p.name}
                      </div>
                      <div className="mt-0.5 text-xs text-stone-500">
                        {[p.supplier, p.sku].filter(Boolean).join(" · ")}
                      </div>
                      {p.description && <p className="mt-2 line-clamp-2 text-xs text-stone-500">{p.description}</p>}

                      {!staffMode ? (
                        <button type="button" disabled={readOnly || saving || inCartIds.has(p.id)}
                          onClick={() => cartCall("add/", "POST", { catalog_product: p.id })}
                          className="mt-4 rounded-xl bg-[var(--rc-charcoal)] py-2 text-sm font-semibold text-white disabled:opacity-50">
                          {inCartIds.has(p.id) ? "In your cart" : "Add to cart"}
                        </button>
                      ) : (
                      <div className="mt-4">
                        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                          {colours.length > 1 || colours[0] !== "Default" ? "Colour" : "Select"}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {colours.map((c) => {
                            const on = !!cart[lineKey(p.id, c)];
                            const fin = finishForColour(p, c);
                            const dot = (fin?.swatch && fin.swatch.startsWith("#")) ? fin.swatch : colourDot(c);
                            const finState = fin?.state || fin?.effective_state || "";
                            const finPrice = Number(fin?.unit_price ?? fin?.price_inc_gst ?? 0) || 0;
                            const unavailable = finState === "unavailable";
                            return (
                              <button
                                key={c}
                                type="button"
                                aria-pressed={on}
                                disabled={readOnly || unavailable}
                                onClick={() => { setPreviewColour((m) => ({ ...m, [p.id]: c })); toggle(p, c); }}
                                onMouseEnter={() => setPreviewColour((m) => ({ ...m, [p.id]: c }))}
                                title={unavailable ? `${c} — not in package` : (finPrice > 0 ? `${c} · +$${finPrice}` : c)}
                                className={cn(
                                  "flex items-center gap-1.5 rounded-full border py-1 pl-1.5 pr-3 text-xs font-medium transition active:scale-[0.95]",
                                  on
                                    ? "rc-pop border-[var(--rc-charcoal)] bg-[var(--rc-charcoal)] text-white"
                                    : unavailable
                                    ? "border-stone-200 bg-stone-50 text-stone-400 line-through"
                                    : "border-[var(--rc-border)] bg-white text-stone-700 hover:border-[var(--rc-gold)]",
                                  (readOnly || unavailable) && "cursor-not-allowed opacity-60"
                                )}
                              >
                                <span
                                  className="flex h-5 w-5 items-center justify-center rounded-full border border-black/10 text-[10px]"
                                  style={{ background: dot || "linear-gradient(135deg,#e7e5e4,#fafaf9)" }}
                                >
                                  {on ? <span className={dot && isLight(dot) ? "text-stone-900" : "text-white"}>✓</span> : null}
                                </span>
                                <span className="max-w-[7rem] truncate">{c === "Default" ? "Choose" : c}</span>
                                {!unavailable && finPrice > 0 && !isSofPhase(phase) ? (
                                  <span className={cn("text-[10px]", on ? "text-amber-200" : "text-orange-600")}>
                                    +{finPrice}
                                  </span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {visibleProducts.length > shown && (
              <div className="mt-6 text-center">
                <button type="button" onClick={() => setShown((n) => n + PAGE)}
                  className="rounded-xl border border-stone-300 bg-white px-5 py-2.5 text-sm font-semibold text-stone-700 hover:border-[var(--rc-gold)]">
                  Show more ({visibleProducts.length - shown} left)
                </button>
              </div>
            )}
          </>
          )}

          {!searching && catNode && (
            <div className="mt-8 flex justify-end">
              <button
                type="button"
                onClick={nextCategory}
                className="rounded-2xl bg-[var(--rc-charcoal)] px-6 py-3 text-sm font-semibold text-white shadow-rc-md transition hover:-translate-y-0.5 active:scale-[0.98]"
              >
                {tree.findIndex((c) => c.id === activeCat) < tree.length - 1
                  ? `Next: ${tree[tree.findIndex((c) => c.id === activeCat) + 1].label} →`
                  : "Review my selections →"}
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Sticky bar ── */}
      <div
        data-open={cartLines.length > 0 || dirty}
        aria-hidden={cartLines.length === 0 && !dirty}
        className="rc-sticky-bar fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--rc-border)] bg-white/95 shadow-[0_-8px_30px_rgba(28,25,23,0.08)] backdrop-blur"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-4 text-sm text-stone-600">
            <span key={bump} className="rc-bump inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-full bg-[var(--rc-charcoal)] px-2.5 text-sm font-bold text-[var(--rc-gold)]">
              {cartLines.length}
            </span>
            <span>
              selected
              {upgradeTotal > 0 && (
                <span className="ml-3">
                  {isSofPhase(phase) ? <span className="font-semibold text-sky-700">Included in tender</span> : <>Upgrades <span className="font-semibold text-stone-900">{formatMoney(upgradeTotal)}</span></>}
                </span>
              )}
            </span>
            {dirty && !readOnly && <span className="hidden text-xs font-medium text-amber-600 sm:inline">● Unsaved changes</span>}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving || readOnly || !dirty}
              onClick={() => save(false)}
              className="rounded-xl border border-stone-300 px-4 py-2.5 text-sm font-semibold text-stone-800 transition hover:bg-stone-50 disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => setReviewOpen(true)}
              disabled={cartLines.length === 0}
              className="rounded-xl bg-gradient-to-b from-[#d4b03a] to-[var(--rc-gold)] px-5 py-2.5 text-sm font-bold text-[var(--rc-charcoal)] shadow-rc-gold transition hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:opacity-40"
            >
              Review{!staffMode ? " & submit" : ""} →
            </button>
          </div>
        </div>
      </div>

      {/* ── Review drawer ── */}
      {reviewOpen && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Review selections">
          <button
            type="button"
            aria-label="Close"
            className="absolute inset-0 bg-[var(--rc-charcoal)]/50 backdrop-blur-sm"
            onClick={() => setReviewOpen(false)}
          />
          <div className="rc-step-fwd relative flex h-full w-full max-w-md flex-col bg-[var(--rc-bg)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--rc-border)] bg-white px-5 py-4">
              <div>
                <h3 className="font-display text-xl font-semibold">Your selections</h3>
                <p className="text-xs text-stone-500">
                  {cartLines.length} item{cartLines.length === 1 ? "" : "s"} · {chosenCats} of {tree.length} categories
                </p>
              </div>
              <button type="button" onClick={() => setReviewOpen(false)} className="rounded-full p-2 text-stone-400 hover:bg-stone-100" aria-label="Close">
                ✕
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              {tree.length > 1 && chosenCats < tree.length && !staffMode && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  You haven’t chosen anything in:{" "}
                  <strong>
                    {tree
                      .filter((c) => !(pickedByCat.get(c.id) || 0))
                      .map((c) => c.label)
                      .join(", ")}
                  </strong>
                  . You can still submit, or go back and add them.
                </div>
              )}
              {groupLines(cartLines).map(([label, lines]) => (
                <section key={label}>
                  <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--rc-gold-hover)]">
                    {label}
                  </h4>
                  <ul className="space-y-2">
                    {lines.map((l) => (
                      <li key={l.key} className="flex items-center gap-3 rounded-2xl border border-[var(--rc-border)] bg-white p-3 shadow-rc-sm">
                        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-stone-100">
                          <ProductImage key={mediaUrl(l.image_url)} src={mediaUrl(l.image_url)} name={l.name} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold text-stone-900">{l.name}</div>
                          <div className="truncate text-xs text-stone-500">
                            {l.colour && l.colour !== "Default" ? l.colour : "—"}
                            {l.unit_price > 0 && ` · ${formatMoney(l.unit_price * l.quantity)}`}
                          </div>
                        </div>
                        {staffMode ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={readOnly || l.quantity <= 1}
                            onClick={() => setQty(l.key, l.quantity - 1)}
                            className="h-7 w-7 rounded-full border border-stone-200 text-stone-600 transition hover:border-[var(--rc-gold)] disabled:opacity-30"
                            aria-label="Decrease quantity"
                          >
                            −
                          </button>
                          <span className="w-6 text-center text-sm font-semibold tabular-nums">{l.quantity}</span>
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => setQty(l.key, l.quantity + 1)}
                            className="h-7 w-7 rounded-full border border-stone-200 text-stone-600 transition hover:border-[var(--rc-gold)] disabled:opacity-30"
                            aria-label="Increase quantity"
                          >
                            +
                          </button>
                        </div>
                        ) : (
                          <span className="text-xs text-stone-500">Qty {l.quantity}</span>
                        )}
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => removeLine(l.key)}
                            className="text-stone-300 transition hover:text-rose-500"
                            aria-label={`Remove ${l.name}`}
                          >
                            🗑
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            <div className="border-t border-[var(--rc-border)] bg-white px-5 py-4">
              <div className="mb-3 flex items-center justify-between text-sm">
                <span className="text-stone-500">{isSofPhase(phase) ? "Contract" : "Upgrade total"}</span>
                <span className="font-display text-xl font-semibold text-stone-900">
                  {isSofPhase(phase) ? "Included" : formatMoney(upgradeTotal)}
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving || readOnly}
                  onClick={() => save(false)}
                  className="flex-1 rounded-xl border border-stone-300 px-4 py-3 text-sm font-semibold text-stone-800 transition hover:bg-stone-50 disabled:opacity-40"
                >
                  {saving ? "Saving…" : "Save to cart (draft)"}
                </button>
                {!staffMode && (
                  <button
                    type="button"
                    disabled={saving || readOnly || cartLines.length === 0}
                    onClick={() => save(true)}
                    className="flex-[1.4] rounded-xl bg-gradient-to-b from-[#d4b03a] to-[var(--rc-gold)] px-4 py-3 text-sm font-bold text-[var(--rc-charcoal)] shadow-rc-gold transition hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:opacity-40"
                  >
                    Submit cart for office review
                  </button>
                )}
              </div>
              {!staffMode && (
                <p className="mt-2 text-center text-[11px] text-stone-400">
                  {changeRequested
                    ? "Re-submitting puts this step back under review. Staff must approve your changes again."
                    : "Once submitted, our team reviews your choices. You can request changes later if needed — staff will re-approve."}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── helpers ──────────────────────────────── */
function snapshot(cart: Record<string, PickerLine>) {
  return Object.values(cart)
    .map((l) => `${l.key}x${l.quantity}`)
    .sort()
    .join("|");
}

function groupLines(lines: PickerLine[]): [string, PickerLine[]][] {
  const map = new Map<string, PickerLine[]>();
  for (const l of lines) {
    const label = [l.category_label || "Other", l.subcategory_label].filter(Boolean).join(" › ");
    map.set(label, [...(map.get(label) || []), l]);
  }
  return Array.from(map.entries());
}

function isLight(hex: string) {
  const h = hex.replace("#", "");
  if (h.length !== 6) return false;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 170;
}

export default SelectionPicker;
