"use client";

import { useEffect, useState } from "react";
import { imagesForFinish, type FinishOption, type ProductCardData } from "@/components/selections/ProductCard";
import { cn, formatMoney } from "@/lib/api";

/** What one colour costs this client. SOF colours are always included. */
export function finishInfo(p: ProductCardData, colour: string, sofFree: boolean) {
  const all = p.finishOptions || [];
  const fin: FinishOption | null = all.find((f) => f.name === colour) || null;
  const state = sofFree ? "included" : String(fin?.effective_state || fin?.state || p.inclusion || "included");
  const raw = Number(fin?.price_inc_gst ?? fin?.unit_price ?? p.upgradePrice ?? 0);
  const price = state === "upgrade" && raw > 0 ? raw : 0;
  const lump = sofFree ? 0 : Number(fin?.colour_lump_sum ?? p.colourUpgrade ?? 0);
  return { fin, state, price, lump };
}

/** The colour to show first: the saved one, else the default, else the first the client can have. */
export function startColour(p: ProductCardData, saved: string, sofFree: boolean) {
  const names = p.finishOptions?.length ? p.finishOptions.map((f) => f.name) : p.finishes || [];
  const ok = (n?: string) => !!n && names.includes(n) && finishInfo(p, n, sofFree).state !== "unavailable";
  if (saved) return saved;
  return (ok(p.activeColour) ? p.activeColour : names.find(ok)) || names[0] || "";
}

export function PriceLine({ p, colour, sofFree }: { p: ProductCardData; colour: string; sofFree: boolean }) {
  const { state, price, lump } = finishInfo(p, colour, sofFree);
  if (state === "unavailable") return <span className="text-sm text-stone-500">Not in your package</span>;
  return (
    <span className="text-sm">
      {state === "upgrade" ? (
        <span className="font-bold text-amber-800">{price ? `+${formatMoney(price)}` : "Upgrade"}</span>
      ) : (
        <span className="font-bold text-emerald-700">Included</span>
      )}
      {price > 0 && p.unit && <span className="text-stone-500"> per {p.unit}</span>}
      {lump > 0 && <span className="block text-xs text-stone-500">Colour charge +{formatMoney(lump)}</span>}
    </span>
  );
}

/** True when a photo has been linked to this colour in Admin. */
function hasOwnPhoto(p: ProductCardData, fin: FinishOption | null) {
  if (!fin) return false;
  const name = fin.name.trim().toLowerCase();
  return (
    !!fin.image_url ||
    !!fin.image_urls?.length ||
    (p.images || []).some(
      (im) =>
        typeof im !== "string" &&
        ((im.colour_label || "").trim().toLowerCase() === name || (fin.id != null && im.colour_finish === fin.id))
    )
  );
}

/** Photos for the colour on screen. Name-only colours still match photos by label. */
function photosFor(p: ProductCardData, colour: string, sofFree: boolean) {
  const fin = finishInfo(p, colour, sofFree).fin || (colour ? { name: colour } : null);
  const many = (p.finishOptions?.length || p.finishes?.length || 0) > 1;
  return { photos: imagesForFinish(p, fin), generic: many && !hasOwnPhoto(p, fin) };
}

/** The product's own colour options: photo, name and price for each. */
export function ColourOptions({
  p,
  colour,
  savedColour,
  sofFree,
  onPick,
}: {
  p: ProductCardData;
  colour: string;
  savedColour: string;
  sofFree: boolean;
  onPick: (name: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const options: FinishOption[] = p.finishOptions?.length
    ? p.finishOptions
    : (p.finishes || []).map((name) => ({ name }));
  if (!options.length) return null;
  // Long ranges are folded, but the colour on screen always stays visible
  const shown = showAll ? options : options.filter((f, i) => i < 4 || f.name === colour || f.name === savedColour);

  return (
    <div>
      <p className="mb-2 text-xs font-bold text-stone-600">
        {options.length} colour{options.length === 1 ? "" : "s"}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {shown.map((f) => {
          const { state, price, lump } = finishInfo(p, f.name, sofFree);
          const off = state === "unavailable";
          const photo = hasOwnPhoto(p, f) ? imagesForFinish(p, f)[0] : "";
          const extra = price + lump;
          return (
            <button
              key={f.name}
              type="button"
              aria-pressed={f.name === colour}
              onClick={() => onPick(f.name)}
              className={cn(
                "flex items-center gap-2 rounded-xl border p-1.5 text-left transition",
                f.name === colour ? "border-stone-900 ring-1 ring-stone-900" : "border-stone-200 hover:border-stone-400",
                off && "opacity-50"
              )}
            >
              <span
                className="h-10 w-10 shrink-0 rounded-lg border border-stone-200 bg-stone-100 bg-cover bg-center"
                style={photo ? { backgroundImage: `url("${photo}")` } : f.swatch ? { background: f.swatch } : undefined}
              />
              <span className="min-w-0">
                <span className="line-clamp-2 text-xs font-bold leading-tight text-stone-900">{f.name}</span>
                <span className={cn("block text-[11px]", off ? "text-stone-500" : extra || state === "upgrade" ? "text-amber-800" : "text-emerald-700")}>
                  {f.name === savedColour && "✓ "}
                  {off ? "Not in package" : extra ? `+${formatMoney(extra)}` : state === "upgrade" ? "Upgrade" : "Included"}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {options.length > shown.length && (
        <button type="button" onClick={() => setShowAll(true)} className="mt-2 text-xs font-bold text-stone-700 underline">
          Show all {options.length} colours
        </button>
      )}
    </div>
  );
}

export type ChoiceProps = {
  sofFree: boolean;
  selected: boolean;
  savedColour: string;
  quantity: number;
  approved?: boolean;
  /** Another product already fills this group */
  swaps: boolean;
  loading: boolean;
  locked: boolean;
  onChoose: (colour: string) => void;
  onRemove: () => void;
  onQuantity: (q: number) => void;
};

/** Main button plus quantity / remove, shared by the card and the detail view. */
export function ChoiceActions({ p, colour, ...c }: ChoiceProps & { p: ProductCardData; colour: string }) {
  const unavailable = finishInfo(p, colour, c.sofFree).state === "unavailable";
  const current = c.selected && (!c.savedColour || c.savedColour === colour);
  const label = c.loading
    ? "Saving…"
    : c.approved
      ? "Approved"
      : current
        ? "✓ In your selections"
        : c.selected
          ? "Change to this colour"
          : c.swaps
            ? "Swap to this"
            : "Choose";
  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={c.loading || c.locked || c.approved || current || unavailable}
        onClick={() => c.onChoose(colour)}
        className={cn(
          "w-full rounded-xl py-2.5 text-sm font-bold transition",
          current || (c.approved && c.selected)
            ? "bg-emerald-50 text-emerald-800"
            : "bg-stone-900 text-white hover:bg-stone-700 disabled:bg-stone-100 disabled:text-stone-500"
        )}
      >
        {unavailable && !c.selected ? "Not available" : label}
      </button>
      {c.selected && !c.approved && !c.locked && (
        <div className="flex items-center justify-between text-sm">
          <div className="flex items-center gap-1">
            <span className="mr-1 text-xs text-stone-500">Qty</span>
            <button type="button" aria-label="Decrease quantity" disabled={c.quantity <= 1} onClick={() => c.onQuantity(c.quantity - 1)} className="h-8 w-8 rounded-lg border border-stone-200 disabled:opacity-40">−</button>
            <span className="w-7 text-center tabular-nums">{c.quantity}</span>
            <button type="button" aria-label="Increase quantity" onClick={() => c.onQuantity(c.quantity + 1)} className="h-8 w-8 rounded-lg border border-stone-200">+</button>
          </div>
          <button type="button" onClick={c.onRemove} className="text-xs text-rose-700 underline">Remove</button>
        </div>
      )}
    </div>
  );
}

function Photo({ url, alt }: { url?: string; alt: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  if (!url || broken)
    return <span className="flex h-full w-full items-center justify-center text-xs text-stone-400">Photo coming soon</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} loading="lazy" onError={() => setBroken(true)} className="h-full w-full object-cover" />;
}

function GenericNote({ colour }: { colour: string }) {
  return (
    <span className="absolute inset-x-2 bottom-2 rounded-lg bg-black/65 px-2 py-1 text-center text-xs text-white">
      No photo of {colour} yet
    </span>
  );
}

export function MarketCard({ p, onOpen, ...c }: ChoiceProps & { p: ProductCardData; onOpen: (colour: string) => void }) {
  const [colour, setColour] = useState(() => startColour(p, c.savedColour, c.sofFree));
  useEffect(() => {
    if (c.savedColour) setColour(c.savedColour);
  }, [c.savedColour]);
  const { photos, generic } = photosFor(p, colour, c.sofFree);

  return (
    <article className={cn("flex flex-col overflow-hidden rounded-2xl border bg-white", c.selected ? "border-emerald-500 ring-1 ring-emerald-500" : "border-stone-200")}>
      <button type="button" onClick={() => onOpen(colour)} aria-label={`View ${p.name}`} className="relative block aspect-[4/3] bg-stone-100">
        <Photo url={photos[0]} alt={`${p.name} ${colour}`} />
        {generic && photos.length > 0 && <GenericNote colour={colour} />}
      </button>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <h3 className="font-bold leading-snug text-stone-900">{p.name}</h3>
          {p.brand && <p className="text-xs text-stone-500">{p.brand}</p>}
        </div>
        <ColourOptions p={p} colour={colour} savedColour={c.savedColour} sofFree={c.sofFree} onPick={setColour} />
        <div className="mt-auto space-y-3">
          <PriceLine p={p} colour={colour} sofFree={c.sofFree} />
          <ChoiceActions p={p} colour={colour} {...c} />
        </div>
      </div>
    </article>
  );
}

export function ProductDetail({
  p,
  initialColour,
  onClose,
  ...c
}: ChoiceProps & { p: ProductCardData; initialColour: string; onClose: () => void }) {
  const [colour, setColour] = useState(initialColour);
  const [idx, setIdx] = useState(0);
  const { photos, generic } = photosFor(p, colour, c.sofFree);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={p.name} onClick={(e) => e.stopPropagation()} className="relative grid max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-t-2xl bg-white sm:rounded-2xl md:grid-cols-[3fr_2fr]">
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 z-10 h-9 w-9 rounded-full bg-white shadow">✕</button>
        <div className="bg-stone-100">
          <div className="relative aspect-[4/3]">
            <Photo url={photos[idx] || photos[0]} alt={`${p.name} ${colour}`} />
            {generic && photos.length > 0 && <GenericNote colour={colour} />}
          </div>
          {photos.length > 1 && (
            <div className="flex gap-2 overflow-x-auto p-3">
              {photos.map((url, i) => (
                <button key={url} type="button" aria-label={`Photo ${i + 1}`} onClick={() => setIdx(i)} className={cn("h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2", i === idx ? "border-stone-900" : "border-transparent")}>
                  <Photo url={url} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-4 p-5 md:pt-12">
          <div>
            <h2 className="font-display text-2xl font-bold text-stone-900">{p.name}</h2>
            <p className="text-sm text-stone-500">{[p.brand, p.sku].filter(Boolean).join(", ")}</p>
          </div>
          {p.description && <p className="text-sm text-stone-600">{p.description}</p>}
          <ColourOptions p={p} colour={colour} savedColour={c.savedColour} sofFree={c.sofFree} onPick={(n) => { setColour(n); setIdx(0); }} />
          <div className="mt-auto space-y-3">
            <PriceLine p={p} colour={colour} sofFree={c.sofFree} />
            <ChoiceActions p={p} colour={colour} {...c} />
          </div>
        </div>
      </div>
    </div>
  );
}
