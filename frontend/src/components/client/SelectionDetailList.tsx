"use client";

/**
 * Client-facing, detailed view of everything selected for a project:
 * grouped by phase, with photo gallery, colour/finish, supplier, code,
 * quantity, price and approval status for every product.
 */

import { useMemo, useState } from "react";
import { cn, formatMoney, mediaUrl } from "@/lib/api";
import { PHASE_LABELS, PHASE_ORDER, normalizePhase, phasePricingMode, type SelectionItem, type SelectionPhase } from "@/lib/types";

function photos(item: SelectionItem): { url: string; label: string }[] {
  const out: { url: string; label: string }[] = [];
  const seen = new Set<string>();
  const add = (u?: string, label = "") => {
    const url = u ? mediaUrl(u) || u : "";
    if (url && !seen.has(url)) {
      seen.add(url);
      out.push({ url, label });
    }
  };
  (item.gallery || []).forEach((g) => add(g.url, g.colour_label));
  (item.images || []).forEach((g) => add(g.display_url || g.url, g.colour_label));
  add(item.display_image_url);
  add(item.image_url);
  return out;
}

function Row({ k, v }: { k: string; v?: string | number | null }) {
  if (v === undefined || v === null || v === "") return null;
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-bold uppercase tracking-wide text-[var(--rc-muted-2)]">{k}</dt>
      <dd className="truncate text-sm font-semibold text-[var(--rc-ink)]">{v}</dd>
    </div>
  );
}

function ItemCard({ item, onZoom }: { item: SelectionItem; onZoom: (imgs: string[], i: number) => void }) {
  const imgs = useMemo(() => photos(item), [item]);
  const [active, setActive] = useState(0);
  const phase = normalizePhase(item.phase || item.category);
  const included = phasePricingMode(item.phase || phase) === "none" || item.price_state === "included" || Number(item.unit_price || 0) === 0;
  const qty = Number(item.quantity || 1);
  const lineTotal =
    item.line_total != null
      ? Number(item.line_total)
      : item.unit_price != null
      ? Number(item.unit_price) * qty
      : null;
  const trail = [item.category_label, item.subcategory_label].filter(Boolean).join(" › ");
  const main = imgs[Math.min(active, imgs.length - 1)];

  return (
    <li className="overflow-hidden rounded-2xl border-2 border-[var(--rc-border)] bg-white shadow-[0_3px_0_0_#e7e5e4]">
      <div className="flex flex-col sm:flex-row">
        {/* Photos */}
        <div className="sm:w-56 sm:shrink-0">
          <button
            type="button"
            disabled={!main}
            onClick={() => onZoom(imgs.map((i) => i.url), Math.min(active, imgs.length - 1))}
            className="relative block aspect-[4/3] w-full overflow-hidden bg-stone-100 sm:aspect-square"
          >
            {main ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={mediaUrl(main.url, 800)} loading="lazy" alt={item.name} className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full items-center justify-center text-3xl text-stone-300">📦</span>
            )}
            {imgs.length > 1 && (
              <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white">
                {imgs.length} photos
              </span>
            )}
          </button>
          {imgs.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto p-2">
              {imgs.map((im, i) => (
                <button
                  key={im.url}
                  type="button"
                  onClick={() => setActive(i)}
                  title={im.label || undefined}
                  className={cn(
                    "h-10 w-10 shrink-0 overflow-hidden rounded-lg border-2",
                    i === active ? "border-[var(--rc-gold)]" : "border-transparent opacity-70"
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={mediaUrl(im.url, 160)} loading="lazy" alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Details */}
        <div className="min-w-0 flex-1 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              {trail && (
                <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--rc-muted-2)]">{trail}</p>
              )}
              <h4 className="text-base font-extrabold text-[var(--rc-ink)]">{item.name}</h4>
            </div>
            <span
              className={cn(
                "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-extrabold",
                item.is_approved
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-900"
              )}
            >
              {item.is_approved ? "✓ Approved" : "Awaiting approval"}
            </span>
          </div>

          {item.description && (
            <p className="mt-2 text-sm font-medium leading-relaxed text-[var(--rc-muted)]">{item.description}</p>
          )}

          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
            <Row k="Colour" v={item.colour} />
            <Row k="Finish" v={item.finish} />
            <Row k="Supplier" v={item.supplier} />
            <Row k="Product code" v={item.product_code} />
            <Row k="Quantity" v={`${qty} ${item.unit || "ea"}`} />
            <Row
              k="Unit price"
              v={included ? "Included" : item.unit_price != null ? formatMoney(Number(item.unit_price)) : "—"}
            />
          </dl>

          {item.line_notes && (
            <p className="mt-3 rounded-xl bg-stone-50 px-3 py-2 text-xs font-medium text-stone-600">
              <span className="font-bold">Notes: </span>
              {item.line_notes}
            </p>
          )}

          <div className="mt-3 flex items-center justify-between border-t border-[var(--rc-border-soft)] pt-3 text-sm">
            <span className="font-bold text-[var(--rc-muted)]">
              {item.approved_at && item.is_approved
                ? `Approved ${new Date(item.approved_at).toLocaleDateString()}`
                : ""}
            </span>
            <span className="font-extrabold text-[var(--rc-ink)]">
              {included ? "Included in tender" : lineTotal != null ? formatMoney(lineTotal) : "—"}
            </span>
          </div>
        </div>
      </div>
    </li>
  );
}

export function SelectionDetailList({ items }: { items: SelectionItem[] }) {
  const [zoom, setZoom] = useState<{ imgs: string[]; i: number } | null>(null);

  const groups = useMemo(() => {
    const map: Record<string, SelectionItem[]> = {};
    for (const p of PHASE_ORDER) map[p] = [];
    for (const it of items) {
      const p = normalizePhase(it.phase || it.category);
      (map[p] ||= []).push(it);
    }
    return PHASE_ORDER.map((p) => ({ phase: p as SelectionPhase, list: map[p] || [] })).filter(
      (g) => g.list.length > 0
    );
  }, [items]);

  if (!items.length) return null;

  return (
    <section className="mt-10">
      <h3 className="text-sm font-extrabold text-[var(--rc-ink)]">Your selections in detail</h3>
      <p className="mt-1 text-xs font-medium text-[var(--rc-muted)]">
        {items.length} product{items.length === 1 ? "" : "s"} selected. Tap a photo to enlarge it.
      </p>

      <div className="mt-4 space-y-8">
        {groups.map(({ phase, list }) => {
          const spend =
            phase === "sof"
              ? 0
              : list.reduce((s, it) => s + (Number(it.unit_price) || 0) * Number(it.quantity || 1), 0);
          const approved = list.filter((i) => i.is_approved).length;
          return (
            <div key={phase}>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--rc-gold)]">
                  {PHASE_LABELS[phase]}
                </h4>
                <span className="text-[11px] font-bold text-[var(--rc-muted-2)]">
                  {list.length} item{list.length === 1 ? "" : "s"} · {approved} approved
                  {phase === "sof" ? " · Included in tender" : spend > 0 ? ` · ${formatMoney(spend)}` : ""}
                </span>
              </div>
              <ul className="space-y-3">
                {list.map((it) => (
                  <ItemCard key={it.id} item={it} onZoom={(imgs, i) => setZoom({ imgs, i })} />
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      {zoom && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setZoom(null)}
        >
          <button type="button" className="absolute right-4 top-4 text-3xl text-white" onClick={() => setZoom(null)}>
            ×
          </button>
          {zoom.imgs.length > 1 && (
            <>
              <button
                type="button"
                className="absolute left-4 top-1/2 -translate-y-1/2 rounded-full bg-white/20 px-3 py-2 text-xl text-white"
                onClick={(e) => {
                  e.stopPropagation();
                  setZoom({ ...zoom, i: (zoom.i - 1 + zoom.imgs.length) % zoom.imgs.length });
                }}
              >
                ‹
              </button>
              <button
                type="button"
                className="absolute right-4 top-1/2 -translate-y-1/2 rounded-full bg-white/20 px-3 py-2 text-xl text-white"
                onClick={(e) => {
                  e.stopPropagation();
                  setZoom({ ...zoom, i: (zoom.i + 1) % zoom.imgs.length });
                }}
              >
                ›
              </button>
            </>
          )}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoom.imgs[zoom.i]}
            alt=""
            className="max-h-[85vh] max-w-full rounded-xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </section>
  );
}
