/**
 * ProductCard — client marketplace card.
 * - Click colour → image swaps to the photo tagged with that finish.
 * - Badge: "Included" or "+$200 upgrade".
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

  useEffect(() => {
    const byColour = product.activeColour
      ? finishes.findIndex((f) => f.name === product.activeColour)
      : -1;
    if (byColour >= 0) {
      setActiveIdx(byColour);
      return;
    }
    const confirmed = finishes.findIndex((f) => f.is_confirmed);
    setActiveIdx(confirmed >= 0 ? confirmed : 0);
  }, [product.id, product.activeColour]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = finishes[activeIdx] || null;
  const state = (active?.effective_state || active?.state || product.inclusion || "unavailable") as InclusionStatus;
  const price = active?.price_inc_gst ?? active?.unit_price ?? product.upgradePrice ?? null;
  const lump = active?.colour_lump_sum ?? null;

  const heroUrl = useMemo(() => {
    if (active?.image_url) return mediaUrl(active.image_url);
    if (active?.image_urls?.[0]) return mediaUrl(active.image_urls[0]);
    if (product.imageUrl) return mediaUrl(product.imageUrl);
    const first = product.images?.[0];
    if (typeof first === "string") return mediaUrl(first);
    if (first && typeof first === "object" && first.url) return mediaUrl(first.url);
    return null;
  }, [active, product.imageUrl, product.images]);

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

  return (
    <div
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition",
        selected ? "border-amber-400 ring-2 ring-amber-200" : "border-stone-200 hover:border-stone-300",
        className
      )}
    >
      {/* Hero – swaps when colour is clicked */}
      <div
        className={cn("relative aspect-[4/3] bg-stone-100", onView && "cursor-pointer")}
        onClick={onView ? () => onView(product) : undefined}
      >
        {heroUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={heroUrl}
            alt={product.name}
            className="h-full w-full object-cover transition duration-300"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-stone-400 text-sm">
            No image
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
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <h3 className="font-semibold text-stone-900 leading-snug">{product.name}</h3>
          {product.description && (
            <p className="mt-1 line-clamp-2 text-sm text-stone-500">{product.description}</p>
          )}
        </div>

        {/* Colour / finish chips – click to change image + price */}
        {finishes.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {finishes.map((f, i) => {
              const s = (f.effective_state || f.state || "unavailable") as string;
              const disabled = s === "unavailable";
              const isActive = i === activeIdx;
              return (
                <button
                  key={String(f.id ?? f.name ?? i)}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setActiveIdx(i);
                    onColourChange?.(product, f.name);
                  }}
                  title={`${f.name} – ${s}`}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition",
                    isActive
                      ? "border-stone-900 bg-stone-900 text-white"
                      : "border-stone-200 bg-white text-stone-700 hover:border-stone-400",
                    disabled && "cursor-not-allowed opacity-40"
                  )}
                >
                  {f.swatch ? (
                    <span
                      className="h-3 w-3 shrink-0 rounded-full border border-black/10"
                      style={{ background: f.swatch }}
                    />
                  ) : null}
                  <span>{f.name}</span>
                  {s === "upgrade" && f.price_inc_gst != null && Number(f.price_inc_gst) > 0 && (
                    <span className="opacity-80">+{formatMoney(f.price_inc_gst)}</span>
                  )}
                </button>
              );
            })}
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
              <span className="text-stone-400 font-normal"> / {product.unit}</span>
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
