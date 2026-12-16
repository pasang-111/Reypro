/**
 * ProductCard — refined luxury e-commerce style for ReyPro
 * Soft shadows, champagne accents, elegant inclusion badges.
 * Clicking a colour/finish swaps the hero image to the matching gallery photo.
 */

import { useEffect, useMemo, useState } from "react";
import { cn, formatMoney, mediaUrl } from "@/lib/api";

export type InclusionStatus = "included" | "upgrade" | "unavailable";

export type ProductImageRef = {
  url: string;
  colour_label?: string;
  /** id of the real ColourFinish this photo shows (preferred over colour_label) */
  colour_finish?: number | null;
  is_primary?: boolean;
  sort_order?: number;
};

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
  colour_state?: string | null;
  variant_id?: number | null;
  image_url?: string;
  /** every photo that shows this finish */
  image_urls?: string[];
};

export type ProductCardData = {
  id: number | string;
  name: string;
  brand?: string;
  imageUrl?: string;
  /** Flat list of image URLs (legacy) */
  images?: string[] | ProductImageRef[];
  finishes?: string[];
  /** Live colour/finish options with per-finish pricing & availability */
  finishOptions?: FinishOption[];
  activeColour?: string;
  inclusion: InclusionStatus;
  upgradePrice?: number | null;
  includedAfterColour?: boolean;
  /** One-time colour lump sum that applies to this product's colour (charged once per group) */
  colourUpgrade?: number;
  unit?: string;
  sku?: string;
  rating?: number;
  reviewCount?: number;
  specs?: string[];
  isFavourite?: boolean;
  isSelected?: boolean;
  categoryLabel?: string;
  /** Live quantity when selected */
  quantity?: number;
  description?: string;
  supplier?: string;
  variant_id?: number | null;
};

const INCLUSION_STYLES: Record<
  InclusionStatus,
  { label: string; className: string; pricePrefix?: string }
> = {
  included: {
    label: "Included",
    className: "bg-emerald-500 text-white shadow-sm",
  },
  upgrade: {
    label: "Upgrade",
    className: "bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-sm",
    pricePrefix: "+",
  },
  unavailable: {
    label: "Unavailable",
    className: "bg-stone-400 text-white",
  },
};

function normalizeImages(product: ProductCardData): ProductImageRef[] {
  const raw = product.images;
  if (Array.isArray(raw) && raw.length) {
    return raw
      .map((im, i) => {
        if (typeof im === "string") {
          const url = mediaUrl(im);
          return url ? { url, colour_label: "", is_primary: i === 0, sort_order: i } : null;
        }
        const url = mediaUrl((im as ProductImageRef).url || "");
        if (!url) return null;
        return {
          url,
          colour_label: (im as ProductImageRef).colour_label || "",
          colour_finish: (im as ProductImageRef).colour_finish ?? null,
          is_primary: !!(im as ProductImageRef).is_primary,
          sort_order: (im as ProductImageRef).sort_order ?? i,
        };
      })
      .filter(Boolean) as ProductImageRef[];
  }
  const single = mediaUrl(product.imageUrl || "");
  if (single) {
    return [{ url: single, colour_label: "", is_primary: true, sort_order: 0 }];
  }
  return [];
}

function colourKey(s: string) {
  return (s || "").trim().toLowerCase();
}

/** Forgiving colour↔photo-label match: "Oak" matches "Natural Oak" and vice versa. */
function colourMatches(label: string, colour: string) {
  const a = colourKey(label);
  const b = colourKey(colour);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

type GalleryImg = { url: string; colour_label?: string; colour_finish?: number | null; is_primary?: boolean };

/** Does this photo show this colour? A real finish link wins; the typed label is the fallback. */
function imageShowsColour(g: GalleryImg, colour: string, finishId?: number | null) {
  if (finishId && g.colour_finish === finishId) return true;
  return colourMatches(g.colour_label || "", colour);
}

/** Best photo for a colour: linked finish, then exact label, then forgiving label match. */
function findColourIndex(gallery: GalleryImg[], colour: string, finishId?: number | null) {
  if (finishId) {
    const linked = gallery.findIndex((g) => g.colour_finish === finishId);
    if (linked >= 0) return linked;
  }
  const exact = gallery.findIndex((g) => colourKey(g.colour_label || "") === colourKey(colour) && colourKey(colour));
  if (exact >= 0) return exact;
  return gallery.findIndex((g) => colourMatches(g.colour_label || "", colour));
}

function Stars({ rating = 0 }: { rating?: number }) {
  const full = Math.floor(rating);
  const half = rating - full >= 0.5;
  return (
    <div className="flex items-center gap-0.5" aria-label={`${rating} out of 5`}>
      {Array.from({ length: 5 }).map((_, i) => {
        const filled = i < full || (i === full && half);
        return (
          <svg
            key={i}
            viewBox="0 0 20 20"
            className={cn("h-3 w-3", filled ? "text-[var(--rc-yellow)]" : "text-slate-200")}
            fill="currentColor"
          >
            <path d="M10 1.5l2.47 5.01 5.53.8-4 3.9.94 5.5L10 14.9l-4.94 2.6.94-5.5-4-3.9 5.53-.8L10 1.5z" />
          </svg>
        );
      })}
    </div>
  );
}

export function ProductCard({
  product,
  onSelect,
  onUnselect,
  onQuantityChange,
  onView,
  onCompare,
  onFavourite,
  onColourChange,
  compact,
  selected,
  loading,
}: {
  product: ProductCardData;
  onSelect?: (p: ProductCardData, colour?: string) => void;
  onUnselect?: (p: ProductCardData) => void;
  onQuantityChange?: (p: ProductCardData, quantity: number) => void;
  onView?: (p: ProductCardData) => void;
  onCompare?: (p: ProductCardData) => void;
  onFavourite?: (p: ProductCardData) => void;
  onColourChange?: (p: ProductCardData, colour: string) => void;
  compact?: boolean;
  selected?: boolean;
  loading?: boolean;
}) {
  // Stable deps: the parent spreads a new product object on every render.
  // Content signature: the parent rebuilds these arrays every render, so key the memo on what they hold.
  const gallerySig = [
    product.imageUrl || "",
    JSON.stringify(product.images || []),
    JSON.stringify((product.finishOptions || []).map((f) => [f.id, f.name, f.image_url, f.image_urls])),
  ].join("|");
  const gallery = useMemo<GalleryImg[]>(() => {
    const merged: ProductImageRef[] = normalizeImages(product).map((g) => ({ ...g }));
    // Each finish's own photo(s) are tagged with that finish so a click always finds them.
    for (const f of product.finishOptions || []) {
      const urls = f.image_urls?.length ? f.image_urls : f.image_url ? [f.image_url] : [];
      for (const raw of urls) {
        const url = mediaUrl(raw);
        if (!url) continue;
        const at = merged.findIndex((g) => g.url === url);
        if (at >= 0) {
          merged[at] = {
            ...merged[at],
            colour_finish: merged[at].colour_finish ?? f.id ?? null,
            colour_label: merged[at].colour_label || f.name,
          };
        } else {
          merged.push({ url, colour_label: f.name, colour_finish: f.id ?? null, is_primary: false });
        }
      }
    }
    return merged;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gallerySig]);
  const finishOptions = product.finishOptions || [];
  const finishes = finishOptions.length
    ? finishOptions.map((f) => f.name)
    : product.finishes || [];

  const [activeColour, setActiveColour] = useState<string>(
    product.activeColour || finishes[0] || ""
  );
  const [imgIdx, setImgIdx] = useState(0);
  const [hovered, setHovered] = useState(false);

  // The finish whose name is the active colour (null when none matches - never guess the first one)
  const exactFinish = useMemo(
    () => finishOptions.find((f) => colourKey(f.name) === colourKey(activeColour)) || null,
    [finishOptions, activeColour]
  );

  // Active finish option drives live price + inclusion badge
  const activeFinish = useMemo(() => {
    if (!finishOptions.length) return null;
    const key = colourKey(activeColour);
    return (
      finishOptions.find((f) => colourKey(f.name) === key) ||
      finishOptions[0] ||
      null
    );
  }, [finishOptions, activeColour]);

  const liveInclusion: InclusionStatus = useMemo(() => {
    if (activeFinish) {
      const s = (activeFinish.effective_state || activeFinish.state || product.inclusion || "included") as string;
      if (s === "upgrade" || s === "unavailable" || s === "included") return s;
    }
    return product.inclusion;
  }, [activeFinish, product.inclusion]);

  const liveUpgradePrice = useMemo(() => {
    if (activeFinish && activeFinish.unit_price != null) return Number(activeFinish.unit_price);
    if (activeFinish && activeFinish.price_inc_gst != null) return Number(activeFinish.price_inc_gst);
    return product.upgradePrice ?? null;
  }, [activeFinish, product.upgradePrice]);

  const liveColourUpgrade = useMemo(() => {
    if (activeFinish && activeFinish.colour_lump_sum != null) return Number(activeFinish.colour_lump_sum) || 0;
    return product.colourUpgrade ?? 0;
  }, [activeFinish, product.colourUpgrade]);

  // When colour changes, jump to matching gallery image (or finish option image)
  useEffect(() => {
    const key = colourKey(activeColour);
    if (key && gallery.length) {
      const match = findColourIndex(gallery, activeColour, exactFinish?.id);
      if (match >= 0) {
        setImgIdx(match);
        return;
      }
    }
    if (gallery.length) {
      const primary = gallery.findIndex((g) => g.is_primary);
      setImgIdx(primary >= 0 ? primary : 0);
    }
  }, [activeColour, gallery, exactFinish]);

  // Keep in sync if parent changes activeColour
  useEffect(() => {
    if (product.activeColour && product.activeColour !== activeColour) {
      setActiveColour(product.activeColour);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.activeColour]);

  const currentImage = gallery.length ? gallery[imgIdx % gallery.length]?.url : "";
  const badge = INCLUSION_STYLES[liveInclusion];
  const disabled = liveInclusion === "unavailable";

  // Images for the current colour only (for dots) — fall back to full gallery
  const colourGallery = useMemo(() => {
    const key = colourKey(activeColour);
    if (!key) return gallery;
    const matched = gallery.filter((g) => imageShowsColour(g, activeColour, exactFinish?.id));
    return matched.length ? matched : gallery;
  }, [gallery, activeColour, exactFinish]);

  function pickColour(c: string) {
    setActiveColour(c);
    onColourChange?.(product, c);
    // If colour-specific images exist, start at first of that set
    const fin = finishOptions.find((f) => colourKey(f.name) === colourKey(c));
    const match = findColourIndex(gallery, c, fin?.id);
    if (match >= 0) setImgIdx(match);
  }

  return (
    <article
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border bg-white transition-all duration-300",
        product.isSelected || selected
          ? "border-emerald-500 shadow-[0_4px_0_0_#059669] ring-2 ring-emerald-500/35"
          : "border-2 border-[var(--rc-border)] shadow-[0_3px_0_0_#e2e8f0] hover:border-emerald-500/50 hover:shadow-[0_4px_0_0_#cbd5e1] hover:-translate-y-1",
        disabled && "opacity-70 grayscale-[30%]"
      )}
      onMouseEnter={() => {
        setHovered(true);
        gallery.forEach((g) => { new Image().src = g.url; }); // preload so colour clicks swap instantly
      }}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Image area */}
      <div className="relative aspect-[4/3] overflow-hidden bg-gradient-to-br from-stone-50 to-stone-100">
        {currentImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={currentImage}
            loading="lazy"
            decoding="async"
            src={currentImage}
            alt={
              activeColour
                ? `${product.name} — ${activeColour}`
                : product.name
            }
            className={cn(
              "h-full w-full object-cover transition-all duration-500",
              hovered && "scale-105"
            )}
            onError={(e) => {
              const el = e.currentTarget;
              el.onerror = null;
              el.src =
                "data:image/svg+xml," +
                encodeURIComponent(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect fill="#f5f5f4" width="100%" height="100%"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#a8a29e" font-family="sans-serif" font-size="14">No image</text></svg>'
                );
            }}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <span className="text-4xl text-stone-300">◇</span>
          </div>
        )}

        {/* Inclusion badge */}
        <div className="absolute left-3 top-3">
          <span
            className={cn(
              "rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider",
              badge.className
            )}
          >
            {badge.label}
          </span>
        </div>

        {/* Active colour chip on image */}
        {activeColour && (
          <div className="absolute right-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-semibold text-stone-700 shadow-sm backdrop-blur">
            {activeColour}
          </div>
        )}

        {/* Favourite */}
        {onFavourite && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFavourite(product);
            }}
            className={cn(
              "absolute right-3 top-12 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-sm shadow-sm backdrop-blur transition hover:scale-110",
              product.isFavourite ? "text-rose-500" : "text-stone-400 hover:text-rose-400"
            )}
            aria-label="Favourite"
          >
            {product.isFavourite ? "♥" : "♡"}
          </button>
        )}

        {/* Image dots — for current colour set or full gallery */}
        {colourGallery.length > 1 && (
          <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1">
            {colourGallery.map((g, i) => {
              const globalIdx = gallery.findIndex((x) => x.url === g.url && x.colour_label === g.colour_label);
              const active = globalIdx === imgIdx % gallery.length;
              return (
                <button
                  key={`${g.url}-${i}`}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setImgIdx(globalIdx >= 0 ? globalIdx : i);
                  }}
                  className={cn(
                    "h-1.5 rounded-full transition-all",
                    active ? "w-4 bg-[var(--rc-gold)]" : "w-1.5 bg-white/70 hover:bg-white"
                  )}
                />
              );
            })}
          </div>
        )}

        {/* Hover quick actions */}
        <div
          className={cn(
            "absolute inset-x-0 bottom-0 flex justify-center gap-2 bg-gradient-to-t from-black/50 to-transparent p-3 pt-8 transition-opacity duration-300",
            hovered ? "opacity-100" : "opacity-0 pointer-events-none"
          )}
        >
          {onView && (
            <button
              type="button"
              onClick={() => onView(product)}
              className="rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-semibold text-[var(--rc-charcoal)] shadow-sm backdrop-blur hover:bg-white"
            >
              View
            </button>
          )}
          {onCompare && (
            <button
              type="button"
              onClick={() => onCompare(product)}
              className="rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-semibold text-[var(--rc-charcoal)] shadow-sm backdrop-blur hover:bg-white"
            >
              Compare
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className={cn("flex flex-1 flex-col p-4", compact && "p-3")}>
        {product.categoryLabel && (
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-[var(--rc-muted-2)]">
            {product.categoryLabel}
          </div>
        )}
        {product.brand && (
          <div className="text-[11px] font-medium text-[var(--rc-muted)]">{product.brand}</div>
        )}
        <h3
          className={cn(
            "mt-0.5 line-clamp-2 font-display font-semibold leading-snug text-[var(--rc-charcoal)]",
            compact ? "text-sm" : "text-[15px]"
          )}
        >
          {product.name}
        </h3>

        {product.sku && (
          <div className="mt-0.5 text-[10px] text-[var(--rc-muted-2)]">SKU {product.sku}</div>
        )}

        {/* Finishes — clickable → swap image */}
        {finishes.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {finishes.slice(0, 8).map((f) => {
              const isActive = colourKey(activeColour) === colourKey(f);
              const finOpt = finishOptions.find((o) => colourKey(o.name) === colourKey(f));
              const hasImage = gallery.some((g) => imageShowsColour(g, f, finOpt?.id));
              return (
                <button
                  key={f}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    pickColour(f);
                  }}
                  title={hasImage ? `Show ${f} image` : f}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[10px] font-medium transition",
                    isActive
                      ? "border-[var(--rc-green)] bg-[var(--rc-green-soft)] text-[var(--rc-green-dark)] ring-1 ring-[var(--rc-green)]/40"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:border-stone-300 hover:bg-white"
                  )}
                >
                  {f}
                  {hasImage && (
                    <span className="ml-1 opacity-50" aria-hidden>
                      ◈
                    </span>
                  )}
                </button>
              );
            })}
            {finishes.length > 8 && (
              <span className="rounded-full border border-slate-200 px-2 py-1 text-[10px] text-slate-400">
                +{finishes.length - 8}
              </span>
            )}
          </div>
        )}

        {product.rating != null && (
          <div className="mt-2 flex items-center gap-1.5">
            <Stars rating={product.rating} />
            {product.reviewCount != null && (
              <span className="text-[10px] text-[var(--rc-muted)]">({product.reviewCount})</span>
            )}
          </div>
        )}

        {product.specs && product.specs.length > 0 && (
          <ul className="mt-2 space-y-0.5">
            {product.specs.slice(0, 2).map((s) => (
              <li key={s} className="truncate text-[11px] text-[var(--rc-muted)]">
                {s}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-auto space-y-2 pt-3">
          <div className="flex items-end justify-between gap-2">
            <div>
              {liveInclusion === "upgrade" && liveUpgradePrice != null && liveUpgradePrice > 0 ? (
                <div className="text-sm font-semibold text-orange-600">
                  +{formatMoney(liveUpgradePrice)}
                  {product.unit ? (
                    <span className="ml-1 text-[10px] font-normal text-stone-400">/{product.unit}</span>
                  ) : null}
                </div>
              ) : liveInclusion === "upgrade" ? (
                <div className="text-sm font-semibold text-emerald-700">Model included</div>
              ) : liveInclusion === "included" ? (
                <div className="text-sm font-semibold text-emerald-700">Included</div>
              ) : liveInclusion === "unavailable" ? (
                <div className="text-sm text-stone-400">Not in package</div>
              ) : (
                <div className="text-sm text-stone-400">—</div>
              )}
              {liveColourUpgrade ? (
                <div className="text-[10px] font-medium text-orange-600">
                  Colour upgrade {formatMoney(liveColourUpgrade)} — charged once, not per product
                </div>
              ) : null}
              {product.includedAfterColour && (
                <div className="text-[10px] text-[var(--rc-muted)]">After colour selection</div>
              )}
              {activeFinish?.name ? (
                <div className="text-[10px] text-[var(--rc-muted)]">Finish: {activeFinish.name}</div>
              ) : null}
              {(product.sku || product.brand) && (
                <div className="mt-0.5 truncate text-[10px] text-stone-400">
                  {[product.brand, product.sku].filter(Boolean).join(" · ")}
                </div>
              )}
            </div>

            {!disabled && (onSelect || onUnselect) && (
              product.isSelected || selected ? (
                <button
                  type="button"
                  onClick={() => (onUnselect ? onUnselect(product) : onSelect?.(product, activeColour || undefined))}
                  disabled={!!loading}
                  className="rounded-full border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wide text-rose-700 transition hover:bg-rose-100 disabled:opacity-60"
                >
                  {loading ? "…" : "Unselect"}
                </button>
              ) : (
                onSelect && (
                  <button
                    type="button"
                    onClick={() => onSelect(product, activeColour || undefined)}
                    disabled={!!loading}
                    className="rounded-full bg-stone-900 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wide text-white transition hover:bg-stone-800 disabled:opacity-60"
                  >
                    {loading ? "…" : "Select"}
                  </button>
                )
              )
            )}
          </div>

          {(product.isSelected || selected) && onQuantityChange && (
            <div className="flex items-center justify-between rounded-xl border border-emerald-100 bg-emerald-50/60 px-2.5 py-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800">Qty</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!!loading || Number(product.quantity || 1) <= 1}
                  onClick={() => onQuantityChange(product, Math.max(1, Number(product.quantity || 1) - 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-200 bg-white text-sm font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-40"
                  aria-label="Decrease quantity"
                >
                  −
                </button>
                <span className="min-w-[1.75rem] text-center text-sm font-semibold text-emerald-900">
                  {Number(product.quantity || 1)}
                </span>
                <button
                  type="button"
                  disabled={!!loading}
                  onClick={() => onQuantityChange(product, Number(product.quantity || 1) + 1)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-200 bg-white text-sm font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-40"
                  aria-label="Increase quantity"
                >
                  +
                </button>
                {product.unit ? (
                  <span className="ml-1 text-[10px] text-emerald-700/80">{product.unit}</span>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
