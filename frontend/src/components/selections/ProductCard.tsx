/**
 * ProductCard — client marketplace card.
 * - Click colour → image swaps to the photo tagged with that finish.
 * - Badge: "Included" or "+$200 upgrade".
 * - NO quantity control (admin sets qty later for the invoice).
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

export type ProductCardData = {
  id: number | string;
  name: string;
  brand?: string;
  imageUrl?: string;
  images?: Array<string | { url?: string; colour_label?: string; colour_finish?: number | null }>;
  finishOptions?: FinishOption[];
  inclusion?: InclusionStatus;
  upgradePrice?: number | null;
  unit?: string;
  description?: string;
};

type Props = {
  product: ProductCardData;
  /** Called when client selects product + colour. No quantity. */
  onSelect?: (payload: {
    productId: number | string;
    variantId?: number | null;
    finishId?: number | null;
    unitPrice: number | null;
  }) => void;
  selected?: boolean;
  className?: string;
};

export function ProductCard({ product, onSelect, selected, className }: Props) {
  const finishes = product.finishOptions || [];
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    const confirmed = finishes.findIndex((f) => f.is_confirmed);
    if (confirmed >= 0) setActiveIdx(confirmed);
    else setActiveIdx(0);
  }, [product.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
      <div className="relative aspect-[4/3] bg-stone-100">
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
                  onClick={() => setActiveIdx(i)}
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

          {onSelect && state !== "unavailable" && (
            <button
              type="button"
              onClick={() =>
                onSelect({
                  productId: product.id,
                  variantId: active?.variant_id ?? null,
                  finishId: active?.id ?? null,
                  unitPrice: price,
                })
              }
              className={cn(
                "rounded-lg px-3 py-1.5 text-sm font-medium transition",
                selected
                  ? "bg-amber-600 text-white hover:bg-amber-700"
                  : "bg-stone-900 text-white hover:bg-stone-800"
              )}
            >
              {selected ? "Selected" : "Select"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default ProductCard;
