/**
 * ProductCard — advanced client marketplace card.
 * - Colour division: each finish has its own image set; switching colour swaps hero + thumbnails.
 * - Multi-image gallery per colour with thumbnail strip.
 * - Large visual colour swatches with live product preview thumbnails.
 * - Badge: "Included" or "+$200 upgrade"; colour lump-sum chip when applicable.
 * - Optional quantity stepper (only when selected and onQuantityChange is given).
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import { cn, formatMoney, mediaUrl } from "@/lib/api";

export type InclusionStatus = "included" | "upgrade" | "unavailable";

export type FinishOption = {
  id?: number | null;
  name: string;
  slug?: string;
  swatch?: string;
  state?: InclusionStatus | string;
  effective_state?: InclusionStatus | string;
  unit_price?: number | null;
  price_inc_gst?: number | null;
  colour_lump_sum?: number | null;
  variant_id?: number | null;
  image_url?: string;
  image_urls?: string[];
  is_confirmed?: boolean;
};

export type ProductImageRef = {
  url: string;
  colour_label?: string;
  colour_finish?: number | null;
  is_primary?: boolean;
  sort_order?: number;
};

export type ProductCardData = {
  id: number | string;
  name: string;
  brand?: string;
  sku?: string;
  imageUrl?: string;
  images?: Array<string | ProductImageRef>;
  finishes?: string[];
  finishOptions?: FinishOption[];
  /** Currently chosen / displayed colour name */
  activeColour?: string;
  inclusion?: InclusionStatus;
  upgradePrice?: number | null;
  colourUpgrade?: number;
  unit?: string;
  quantity?: number;
  description?: string;
  specs?: string[];
  categoryLabel?: string;
  variant_id?: number | null;
};

type SelectPayload = {
  productId: number | string;
  variantId?: number | null;
  finishId?: number | null;
  unitPrice: number | null;
};

type Props = {
  product: ProductCardData;
  /** Called when client selects product + colour. Second arg is the colour name. */
  onSelect?: (payload: SelectPayload, colour?: string) => void;
  onUnselect?: (product: ProductCardData) => void;
  onQuantityChange?: (product: ProductCardData, quantity: number) => void;
  onColourChange?: (product: ProductCardData, colour: string) => void;
  onView?: (product: ProductCardData) => void;
  selected?: boolean;
  loading?: boolean;
  className?: string;
};

/** Collect all image URLs that belong to a given finish (or fall back to product gallery). */
export function imagesForFinish(
  product: ProductCardData,
  finish: FinishOption | null
): string[] {
  const urls: string[] = [];
  const push = (u?: string | null) => {
    if (!u) return;
    const m = mediaUrl(u, 800);
    if (m && !urls.includes(m)) urls.push(m);
  };

  if (finish) {
    push(finish.image_url);
    (finish.image_urls || []).forEach(push);
  }

  const imgs = product.images || [];
  for (const im of imgs) {
    if (typeof im === "string") {
      // Untagged images only used as fallback when finish has none
      continue;
    }
    if (!im?.url) continue;
    const label = (im.colour_label || "").trim().toLowerCase();
    const finId = im.colour_finish ?? null;
    if (finish) {
      const nameMatch = label && label === finish.name.trim().toLowerCase();
      const idMatch = finId != null && finish.id != null && finId === finish.id;
      if (nameMatch || idMatch) push(im.url);
    }
  }

  // Fallback: product-level images (untagged) when this finish has none
  if (urls.length === 0) {
    push(product.imageUrl);
    for (const im of imgs) {
      if (typeof im === "string") push(im);
      else if (im?.url && !im.colour_label && im.colour_finish == null) push(im.url);
    }
    // Last resort: any image on the product
    if (urls.length === 0) {
      for (const im of imgs) {
        if (typeof im === "string") push(im);
        else if (im?.url) push(im.url);
      }
    }
  }

  return urls;
}

/** Best single preview thumb for a finish (for colour chips). */
function previewForFinish(product: ProductCardData, finish: FinishOption): string | null {
  const list = imagesForFinish(product, finish);
  return list[0] || null;
}

export function ProductCard({
  product,
  onSelect,
  onUnselect,
  onQuantityChange,
  onColourChange,
  onView,
  selected,
  loading,
  className,
}: Props) {
  const finishes = product.finishOptions || [];
  const [activeIdx, setActiveIdx] = useState(0);
  const [imageIdx, setImageIdx] = useState(0);

  useEffect(() => {
    const byColour = product.activeColour
      ? finishes.findIndex((f) => f.name === product.activeColour)
      : -1;
    if (byColour >= 0) {
      setActiveIdx(byColour);
      setImageIdx(0);
      return;
    }
    const confirmed = finishes.findIndex((f) => f.is_confirmed);
    setActiveIdx(confirmed >= 0 ? confirmed : 0);
    setImageIdx(0);
  }, [product.id, product.activeColour]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = finishes[activeIdx] || null;
  const state = (active?.effective_state || active?.state || product.inclusion || "unavailable") as InclusionStatus;
  const price = active?.price_inc_gst ?? active?.unit_price ?? product.upgradePrice ?? null;
  const lump = active?.colour_lump_sum ?? null;

  const colourImages = useMemo(
    () => imagesForFinish(product, active),
    [product, active]
  );

  // Clamp image index when colour changes
  useEffect(() => {
    setImageIdx(0);
  }, [activeIdx]);

  const heroUrl = colourImages[imageIdx] || colourImages[0] || null;

  const badge = (() => {
    if (state === "included") {
      return { text: "Included", className: "bg-emerald-100 text-emerald-800" };
    }
    if (state === "upgrade" && price != null && Number(price) > 0) {
      return { text: `+${formatMoney(price)} upgrade`, className: "bg-amber-100 text-amber-900" };
    }
    if (state === "upgrade") {
      return { text: "Upgrade", className: "bg-amber-100 text-amber-900" };
    }
    return { text: "Unavailable", className: "bg-stone-100 text-stone-500" };
  })();

  const selectColour = (i: number) => {
    const f = finishes[i];
    if (!f) return;
    const s = (f.effective_state || f.state || "unavailable") as string;
    if (s === "unavailable") return;
    setActiveIdx(i);
    setImageIdx(0);
    onColourChange?.(product, f.name);
  };

  return (
    <div
      className={cn(
        "group relative flex h-full min-h-[22rem] flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition",
        selected ? "border-amber-400 ring-2 ring-amber-200" : "border-stone-200 hover:border-stone-300",
        className
      )}
    >
      {/* ── Hero image (colour-aware, multi-image) ── */}
      <div
        className={cn("relative aspect-[4/3] bg-stone-100", onView && "cursor-pointer")}
        onClick={onView ? () => onView(product) : undefined}
      >
        {heroUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img loading="lazy" decoding="async"
            src={heroUrl}
            alt={`${product.name}${active ? ` – ${active.name}` : ""}`}
            className="h-full w-full object-cover transition duration-300"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-stone-300">
            <svg className="h-12 w-12" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
          </div>
        )}

        <span
          className={cn(
            "absolute left-3 top-3 rounded-full px-2.5 py-1 text-xs font-medium shadow-sm",
            badge.className
          )}
        >
          {badge.text}
        </span>
        {lump != null && Number(lump) > 0 && (
          <span className="absolute right-3 top-3 rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-medium text-indigo-800 shadow-sm">
            Colour +{formatMoney(lump)}
          </span>
        )}

        {/* Active colour name overlay */}
        {active && (
          <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
            {active.name}
          </span>
        )}

        {/* Multi-image dots / arrows when this colour has >1 photo */}
        {colourImages.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous image"
              className="absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-white/90 p-1.5 text-stone-700 opacity-0 shadow transition group-hover:opacity-100 hover:bg-white"
              onClick={(e) => {
                e.stopPropagation();
                setImageIdx((i) => (i - 1 + colourImages.length) % colourImages.length);
              }}
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Next image"
              className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-white/90 p-1.5 text-stone-700 opacity-0 shadow transition group-hover:opacity-100 hover:bg-white"
              onClick={(e) => {
                e.stopPropagation();
                setImageIdx((i) => (i + 1) % colourImages.length);
              }}
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
            <div className="absolute bottom-3 right-3 flex gap-1">
              {colourImages.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Image ${i + 1}`}
                  className={cn(
                    "h-1.5 w-1.5 rounded-full transition",
                    i === imageIdx ? "bg-white" : "bg-white/50 hover:bg-white/80"
                  )}
                  onClick={(e) => {
                    e.stopPropagation();
                    setImageIdx(i);
                  }}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {/* Thumbnail strip for the active colour’s images */}
      {colourImages.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto border-b border-stone-100 bg-stone-50 px-3 py-2 scrollbar-thin">
          {colourImages.map((url, i) => (
            <button
              key={url + i}
              type="button"
              onClick={() => setImageIdx(i)}
              className={cn(
                "h-12 w-12 shrink-0 overflow-hidden rounded-lg border-2 transition",
                i === imageIdx
                  ? "border-stone-900 ring-1 ring-stone-900/20"
                  : "border-transparent opacity-70 hover:opacity-100"
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img loading="lazy" decoding="async" src={url} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <h3 className="font-semibold leading-snug text-stone-900">{product.name}</h3>
          {(product.brand || product.sku) && (
            <p className="mt-0.5 text-xs text-stone-400">
              {[product.brand, product.sku].filter(Boolean).join(" · ")}
            </p>
          )}
          {product.description && (
            <p className="mt-1 line-clamp-2 min-h-[2.5rem] text-sm text-stone-500">{product.description || " "}</p>
          )}
        </div>

        {/* Single-colour card (marketplace splits multi-colour products into separate cards) */}
        {finishes.length === 1 && active && (
          <div className="flex items-center gap-2.5 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5">
            {active.swatch ? (
              <span
                className="h-7 w-7 shrink-0 rounded-full border-2 border-white shadow ring-1 ring-stone-200"
                style={{ background: active.swatch }}
              />
            ) : (
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-stone-200 text-[10px] font-medium text-stone-500">
                C
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-stone-900">{active.name}</div>
              <div className="text-[11px] text-stone-500">
                {state === "included"
                  ? "Included in package"
                  : state === "upgrade" && price != null && Number(price) > 0
                    ? `Upgrade · +${formatMoney(price)}`
                    : state === "upgrade"
                      ? "Upgrade option"
                      : "Unavailable"}
              </div>
            </div>
          </div>
        )}

        {/* Multi-colour picker (only when this card still holds several finishes) */}
        {finishes.length > 1 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">
                Colours &amp; finishes
              </span>
              <span className="text-[11px] tabular-nums text-stone-400">
                {finishes.filter((f) => (f.effective_state || f.state) !== "unavailable").length}
                {" / "}
                {finishes.length} available
              </span>
            </div>
            <div
              className={cn(
                "grid gap-2",
                finishes.length === 2 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"
              )}
            >
              {finishes.map((f, i) => {
                const s = (f.effective_state || f.state || "unavailable") as string;
                const disabled = s === "unavailable";
                const isActive = i === activeIdx;
                const preview = previewForFinish(product, f);
                return (
                  <button
                    key={String(f.id ?? f.name ?? i)}
                    type="button"
                    disabled={disabled}
                    onClick={() => selectColour(i)}
                    title={`${f.name} – ${s}`}
                    className={cn(
                      "group/chip relative flex flex-col overflow-hidden rounded-xl border text-left transition",
                      isActive
                        ? "border-stone-900 bg-stone-900 text-white shadow-md"
                        : "border-stone-200 bg-white text-stone-700 hover:border-stone-400",
                      disabled && "cursor-not-allowed opacity-40"
                    )}
                  >
                    <div className="relative aspect-[5/3] w-full bg-stone-100">
                      {preview ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img loading="lazy" decoding="async" src={preview} alt={f.name} className="h-full w-full object-cover" />
                      ) : f.swatch ? (
                        <div className="h-full w-full" style={{ background: f.swatch }} />
                      ) : (
                        <div className="flex h-full items-center justify-center text-stone-300">
                          <span className="text-[10px]">No image</span>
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
                    <div className="flex flex-col gap-0.5 px-2 py-1.5">
                      <span className={cn("truncate text-xs font-medium", isActive ? "text-white" : "text-stone-800")}>
                        {f.name}
                      </span>
                      <span className={cn("text-[10px]", isActive ? "text-white/70" : "text-stone-400")}>
                        {s === "included"
                          ? "Included"
                          : s === "upgrade" && f.price_inc_gst != null && Number(f.price_inc_gst) > 0
                            ? `+${formatMoney(f.price_inc_gst)}`
                            : s === "upgrade"
                              ? "Upgrade"
                              : "Unavailable"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Legacy simple chips when no finishOptions but finishes string list exists */}
        {finishes.length === 0 && (product.finishes || []).length > 0 && (
          <div className="flex flex-wrap gap-2">
            {(product.finishes || []).map((name, i) => (
              <span
                key={name + i}
                className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-stone-600"
              >
                {name}
              </span>
            ))}
          </div>
        )}

        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <div className="text-sm font-medium text-stone-900">
            {state === "included"
              ? "Included"
              : price != null
                ? formatMoney(price)
                : "—"}
            {product.unit && state !== "included" && (
              <span className="font-normal text-stone-400"> / {product.unit}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {selected && onQuantityChange && (
              <div className="flex items-center rounded-lg border border-stone-200 text-sm">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  className="px-2 py-1 text-stone-600 hover:bg-stone-50 disabled:opacity-40"
                  disabled={(product.quantity || 1) <= 1}
                  onClick={() => onQuantityChange(product, Math.max(1, (product.quantity || 1) - 1))}
                >
                  −
                </button>
                <span className="min-w-6 text-center tabular-nums">{product.quantity || 1}</span>
                <button
                  type="button"
                  aria-label="Increase quantity"
                  className="px-2 py-1 text-stone-600 hover:bg-stone-50"
                  onClick={() => onQuantityChange(product, (product.quantity || 1) + 1)}
                >
                  +
                </button>
              </div>
            )}

            {selected && onUnselect && (
              <button
                type="button"
                disabled={loading}
                onClick={() => onUnselect(product)}
                className="rounded-lg border border-stone-200 px-3 py-1.5 text-sm font-medium text-stone-700 transition hover:bg-stone-50 disabled:opacity-60"
              >
                Remove
              </button>
            )}

            {onSelect && state !== "unavailable" && !(selected && onUnselect) && (
              <button
                type="button"
                disabled={loading}
                onClick={() =>
                  onSelect(
                    {
                      productId: product.id,
                      variantId: active?.variant_id ?? product.variant_id ?? null,
                      finishId: active?.id ?? null,
                      unitPrice: price,
                    },
                    active?.name || product.activeColour
                  )
                }
                className={cn(
                  "rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:opacity-60",
                  selected
                    ? "bg-amber-600 text-white hover:bg-amber-700"
                    : "bg-stone-900 text-white hover:bg-stone-800"
                )}
              >
                {loading ? "Saving…" : selected ? "Selected" : "Select"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default ProductCard;
