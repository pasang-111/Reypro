"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, formatMoney, cn } from "@/lib/api";

type TimelineItem = {
  key: string;
  label: string;
  status: string;
  is_locked?: boolean;
  is_current?: boolean;
};

type ColourRow = {
  group_name?: string;
  finish_name?: string;
  swatch?: string;
  lump_sum?: number;
  is_locked?: boolean;
};

type ChecklistData = {
  project_id: number;
  title?: string;
  package?: string;
  current_stage?: string;
  progress_percent?: number;
  timeline?: TimelineItem[];
  colours?: ColourRow[];
  colour_status?: string;
  payment?: {
    status?: string;
    outstanding?: number;
    total_invoiced?: number;
    total_paid?: number;
    pending_count?: number;
    paid_count?: number;
  };
  variation?: {
    colour_upgrades_total?: number;
    model_upgrades_total?: number;
    total_incl_gst?: number;
  };
  phases?: { phase: string; state: string; label?: string }[];
};

const PKG: Record<string, { label: string; cls: string }> = {
  essential: { label: "Essential", cls: "bg-sky-700 text-white" },
  luxury: { label: "Luxury", cls: "bg-emerald-800 text-white" },
  premium: { label: "Premium", cls: "bg-amber-600 text-white" },
};

function stageTone(status: string, isCurrent?: boolean) {
  const s = (status || "").toLowerCase();
  if (s === "approved" || s === "overridden") return "done";
  if (isCurrent || s === "under_review" || s === "submitted") return "current";
  return "todo";
}

export function ProjectOnboardingChecklist({
  projectId,
  className,
}: {
  projectId: number | string;
  className?: string;
}) {
  const [data, setData] = useState<ChecklistData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch<ChecklistData>(`/api/client/projects/${projectId}/checklist/`);
      setData(res);
    } catch (e: any) {
      setError(e?.message || "Could not load checklist");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (projectId) load();
  }, [projectId, load]);

  if (loading) {
    return (
      <div className={cn("rounded-3xl border border-stone-200 bg-white p-6 shadow-sm", className)}>
        <div className="h-6 w-48 animate-pulse rounded bg-stone-100" />
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-stone-100" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className={cn("rounded-3xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800", className)}>
        {error || "Checklist unavailable"}
        <button type="button" onClick={load} className="ml-3 font-semibold underline">
          Retry
        </button>
      </div>
    );
  }

  const pkg = PKG[(data.package || "luxury").toLowerCase()] || PKG.luxury;
  const pay = data.payment || {};
  const varn = data.variation || {};
  const payStatus = pay.status || "none";
  const colourOk = data.colour_status === "confirmed" || (data.colours && data.colours.length > 0);

  return (
    <section className={cn("overflow-hidden rounded-3xl border border-stone-200 bg-gradient-to-b from-white to-stone-50/80 shadow-sm", className)}>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-100 px-6 py-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--rc-gold-muted)]">
            Onboarding checklist
          </p>
          <h2 className="mt-0.5 font-display text-xl font-semibold text-stone-900">
            {data.title || "Your build"}
          </h2>
          <p className="mt-1 text-sm text-stone-500">
            Stage timeline, package, colour and payment — one place.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wide", pkg.cls)}>
            {pkg.label} package
          </span>
          <span className="rounded-full bg-stone-100 px-3 py-1 text-[11px] font-semibold text-stone-600">
            {data.progress_percent ?? 0}% complete
          </span>
        </div>
      </div>

      {/* Status strip */}
      <div className="grid gap-3 border-b border-stone-100 px-6 py-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatusCard
          label="Package"
          value={pkg.label}
          hint="Drives all upgrade prices"
          tone="gold"
        />
        <StatusCard
          label="Colour"
          value={colourOk ? "Confirmed" : "Outstanding"}
          hint={
            colourOk
              ? `${data.colours?.length || 0} group(s) · ${formatMoney(varn.colour_upgrades_total || 0)}`
              : "Confirm finish before product selection"
          }
          tone={colourOk ? "green" : "amber"}
        />
        <StatusCard
          label="Variation total"
          value={formatMoney(varn.total_incl_gst || 0)}
          hint={`Colour ${formatMoney(varn.colour_upgrades_total || 0)} · Models ${formatMoney(varn.model_upgrades_total || 0)}`}
          tone="stone"
        />
        <StatusCard
          label="Payment"
          value={
            payStatus === "paid"
              ? "Paid"
              : payStatus === "pending" || payStatus === "partial"
                ? "Pending"
                : payStatus === "none"
                  ? "No invoice yet"
                  : payStatus
          }
          hint={
            pay.outstanding
              ? `Outstanding ${formatMoney(pay.outstanding)}`
              : pay.total_invoiced
                ? `Invoiced ${formatMoney(pay.total_invoiced)}`
                : "Generated after approval when upgrades apply"
          }
          tone={payStatus === "paid" ? "green" : payStatus === "pending" || payStatus === "partial" ? "amber" : "stone"}
        />
      </div>

      {/* Stage timeline */}
      <div className="px-6 py-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-stone-800">Stage timeline</h3>
          <span className="text-xs text-stone-400">Current: {data.current_stage?.replace(/_/g, " ")}</span>
        </div>
        <ol className="flex gap-1 overflow-x-auto pb-2">
          {(data.timeline || []).map((t, i) => {
            const tone = stageTone(t.status, t.is_current);
            return (
              <li key={t.key} className="min-w-[4.5rem] flex-1">
                <div
                  className={cn(
                    "rounded-xl border px-2 py-2 text-center",
                    tone === "done" && "border-emerald-200 bg-emerald-50",
                    tone === "current" && "border-[var(--rc-gold)] bg-amber-50 ring-2 ring-[var(--rc-gold)]/30",
                    tone === "todo" && "border-stone-200 bg-white"
                  )}
                >
                  <div
                    className={cn(
                      "mx-auto mb-1 flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold",
                      tone === "done" && "bg-emerald-600 text-white",
                      tone === "current" && "bg-[var(--rc-gold)] text-stone-900",
                      tone === "todo" && "bg-stone-200 text-stone-500"
                    )}
                  >
                    {tone === "done" ? "✓" : i + 1}
                  </div>
                  <div className="truncate text-[10px] font-semibold leading-tight text-stone-800">{t.label}</div>
                  <div className="mt-0.5 truncate text-[9px] uppercase tracking-wide text-stone-400">
                    {t.is_current ? "Current" : t.status?.replace(/_/g, " ")}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Colour + payment detail */}
      <div className="grid gap-4 border-t border-stone-100 px-6 py-5 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-semibold text-stone-800">Colour status</h3>
          {!data.colours?.length ? (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-6 text-center text-sm text-stone-500">
              No colour confirmed yet.
              <div className="mt-2">
                <Link href="/client/colours" className="font-semibold text-[var(--rc-gold-hover)] underline">
                  Open Colour Studio
                </Link>
              </div>
            </div>
          ) : (
            <ul className="space-y-2">
              {data.colours.map((c, idx) => (
                <li
                  key={idx}
                  className="flex items-center gap-3 rounded-xl border border-stone-200 bg-white px-3 py-2.5"
                >
                  <span
                    className="h-6 w-6 rounded-full border border-stone-200 shadow-inner"
                    style={{ background: c.swatch || "#ccc" }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-stone-900">{c.finish_name}</div>
                    <div className="text-xs text-stone-500">{c.group_name}</div>
                  </div>
                  <div className="text-sm font-semibold text-orange-600">
                    {!c.lump_sum ? "Included" : formatMoney(c.lump_sum)}
                  </div>
                  {c.is_locked && (
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-500">
                      Locked
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <h3 className="mb-2 text-sm font-semibold text-stone-800">Payment status</h3>
          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-stone-500">Invoiced</span>
              <span className="font-semibold">{formatMoney(pay.total_invoiced || 0)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-sm">
              <span className="text-stone-500">Paid</span>
              <span className="font-semibold text-emerald-700">{formatMoney(pay.total_paid || 0)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-sm">
              <span className="text-stone-500">Outstanding</span>
              <span className="font-bold text-orange-600">{formatMoney(pay.outstanding || 0)}</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href="/client/payments"
                className="rounded-xl bg-stone-900 px-3 py-2 text-xs font-semibold text-white"
              >
                Invoices & payments
              </Link>
              <Link
                href="/client/marketplace"
                className="rounded-xl border border-stone-200 px-3 py-2 text-xs font-semibold text-stone-700"
              >
                Continue selections
              </Link>
            </div>
            <p className="mt-2 text-[11px] text-stone-400">
              Invoices are created automatically when a selection stage is approved and upgrades total more than $0.
              Status: pending → paid.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function StatusCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone: "gold" | "green" | "amber" | "stone";
}) {
  const ring =
    tone === "green"
      ? "border-emerald-200 bg-emerald-50/80"
      : tone === "amber"
        ? "border-amber-200 bg-amber-50/80"
        : tone === "gold"
          ? "border-amber-200/80 bg-amber-50/40"
          : "border-stone-200 bg-white";
  return (
    <div className={cn("rounded-2xl border px-4 py-3", ring)}>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">{label}</div>
      <div className="mt-0.5 text-sm font-bold text-stone-900">{value}</div>
      <div className="mt-0.5 text-[11px] text-stone-500">{hint}</div>
    </div>
  );
}

export default ProjectOnboardingChecklist;
