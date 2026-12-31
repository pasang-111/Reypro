"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, swrFetch, formatMoney, unwrap, peekCache } from "@/lib/api";
import type { OfficeKPI } from "@/lib/reycorp-types";

type ProjectRow = {
  id: number;
  title: string;
  lot_number?: string;
  site_address?: string;
  current_stage?: string;
  progress_percent?: number;
  is_bottleneck?: boolean;
  client_name?: string;
  brand_name?: string;
  slug?: string;
};

const EMPTY_KPI: OfficeKPI = {
  active_projects: 0,
  selections_in_progress: 0,
  outstanding_colour_selections: 0,
  waiting_for_approval: 0,
  awaiting_signature: 0,
  overdue_selections: 0,
  unpaid_invoices: 0,
  outstanding_payments: 0,
  approved_selections: 0,
  pending_purchase_orders: 0,
};

const CARDS: {
  key: keyof OfficeKPI;
  label: string;
  href: string;
  money?: boolean;
  accent?: string;
}[] = [
  { key: "active_projects", label: "Active projects", href: "/admin/project", accent: "from-stone-50" },
  { key: "selections_in_progress", label: "In progress", href: "/admin/approvals", accent: "from-sky-50" },
  { key: "outstanding_colour_selections", label: "Colour outstanding", href: "/admin/colours", accent: "from-amber-50" },
  { key: "waiting_for_approval", label: "Awaiting approval", href: "/admin/approvals", accent: "from-orange-50" },
  { key: "awaiting_signature", label: "Awaiting signature", href: "/admin/approvals", accent: "from-violet-50" },
  { key: "overdue_selections", label: "Overdue / bottleneck", href: "/admin/approvals", accent: "from-rose-50" },
  { key: "unpaid_invoices", label: "Unpaid invoices", href: "/admin/invoices", accent: "from-rose-50" },
  {
    key: "outstanding_payments",
    label: "Outstanding $",
    href: "/admin/invoices",
    money: true,
    accent: "from-[var(--rc-gold-soft)]",
  },
  { key: "approved_selections", label: "Approved stages", href: "/admin/approvals", accent: "from-emerald-50" },
  { key: "pending_purchase_orders", label: "Pending POs", href: "/admin/suppliers", accent: "from-stone-50" },
];

function stageLabel(key?: string) {
  if (!key) return "—";
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function toneForProject(p: ProjectRow): string {
  if (p.is_bottleneck) return "rose";
  const s = (p.current_stage || "").toLowerCase();
  if (s.includes("approval") || s.includes("under_review") || s === "submitted") return "orange";
  if (s.includes("colour") || s.includes("harvey") || s.includes("internal")) return "amber";
  if (s.includes("sit") || s.includes("signature")) return "violet";
  if (s.includes("approved") || s.includes("complete")) return "emerald";
  return "stone";
}

const STATUS_TONE: Record<string, string> = {
  rose: "bg-rose-100 text-rose-800",
  orange: "bg-orange-100 text-orange-800",
  amber: "bg-amber-100 text-amber-900",
  violet: "bg-violet-100 text-violet-800",
  emerald: "bg-emerald-100 text-emerald-800",
  stone: "bg-stone-100 text-stone-700",
};

const KPI_PATH = "/api/supervisor/projects/kpis/";
const RECENT_PATH = "/api/supervisor/projects/?ordering=-updated_at&page_size=8";

export default function OfficeDashboardPage() {
  // Seed from login-warmed SWR cache so the dashboard is not a wall of skeletons
  const [kpi, setKpi] = useState<OfficeKPI>(() => {
    if (typeof window === "undefined") return EMPTY_KPI;
    const d = peekCache<Partial<OfficeKPI> & Record<string, number>>(KPI_PATH);
    if (!d) return EMPTY_KPI;
    return {
      active_projects: Number(d.active_projects ?? d.total_projects ?? 0),
      selections_in_progress: Number(d.selections_in_progress ?? 0),
      outstanding_colour_selections: Number(d.outstanding_colour_selections ?? 0),
      waiting_for_approval: Number(d.waiting_for_approval ?? d.pending_approvals ?? 0),
      awaiting_signature: Number(d.awaiting_signature ?? 0),
      overdue_selections: Number(d.overdue_selections ?? d.stalled_selections ?? 0),
      unpaid_invoices: Number(d.unpaid_invoices ?? 0),
      outstanding_payments: Number(d.outstanding_payments ?? 0),
      approved_selections: Number(d.approved_selections ?? 0),
      pending_purchase_orders: Number(d.pending_purchase_orders ?? 0),
    };
  });
  const [recent, setRecent] = useState<ProjectRow[]>(() => {
    if (typeof window === "undefined") return [];
    const d = peekCache<ProjectRow[] | { results: ProjectRow[] }>(RECENT_PATH);
    if (!d) return [];
    return (Array.isArray(d) ? d : d.results || []).slice(0, 8);
  });
  const [loading, setLoading] = useState(() => {
    if (typeof window === "undefined") return true;
    // If login already warmed both endpoints, skip the skeleton entirely
    return !(peekCache(KPI_PATH) && peekCache(RECENT_PATH));
  });
  const [error, setError] = useState<string | null>(null);
  const [upgrades, setUpgrades] = useState<number | null>(null);
  useEffect(() => {
    apiFetch<unknown[]>("/api/office/upgrade-requests/").then((r) => setUpgrades(r.length)).catch(() => setUpgrades(null));
  }, []);

  // Count of the two requests that have produced data at least once (cached OR fresh).
  const ready = useRef(0);

  const applyKpi = useCallback((kpiRes: Partial<OfficeKPI> & Record<string, number>) => {
    setKpi({
      active_projects: Number(kpiRes.active_projects ?? kpiRes.total_projects ?? 0),
      selections_in_progress: Number(kpiRes.selections_in_progress ?? 0),
      outstanding_colour_selections: Number(kpiRes.outstanding_colour_selections ?? 0),
      waiting_for_approval: Number(kpiRes.waiting_for_approval ?? kpiRes.pending_approvals ?? 0),
      awaiting_signature: Number(kpiRes.awaiting_signature ?? 0),
      overdue_selections: Number(kpiRes.overdue_selections ?? kpiRes.stalled_selections ?? 0),
      unpaid_invoices: Number(kpiRes.unpaid_invoices ?? 0),
      outstanding_payments: Number(kpiRes.outstanding_payments ?? 0),
      approved_selections: Number(kpiRes.approved_selections ?? 0),
      pending_purchase_orders: Number(kpiRes.pending_purchase_orders ?? 0),
    });
  }, []);

  const load = useCallback(async () => {
    setError(null);
    const first = { kpi: true, proj: true };
    const markReady = (k: "kpi" | "proj") => {
      if (!first[k]) return;
      first[k] = false;
      ready.current += 1;
      if (ready.current >= 2) setLoading(false);
    };
    // swrFetch paints the remembered response instantly (skeleton only on the very first visit)
    // and then swaps in fresh data in the background.
    const results = await Promise.allSettled([
      swrFetch<Partial<OfficeKPI> & Record<string, number>>(
        "/api/supervisor/projects/kpis/",
        (d) => {
          applyKpi(d || {});
          markReady("kpi");
        }
      ),
      swrFetch<ProjectRow[] | { results: ProjectRow[] }>(
        "/api/supervisor/projects/?ordering=-updated_at&page_size=8",
        (d) => {
          setRecent(unwrap<ProjectRow>(d).slice(0, 8));
          markReady("proj");
        }
      ),
    ]);
    setLoading(false);
    if (results.every((r) => r.status === "rejected")) {
      const reason = (results[0] as PromiseRejectedResult).reason;
      setError(reason instanceof Error ? reason.message : "Failed to load dashboard");
    }
  }, [applyKpi]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <OfficeShell
      title="Admin dashboard"
      subtitle="Selections, approvals and payments"
      actions={
        <button
          type="button"
          onClick={load}
          className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-stone-300 hover:bg-white/10"
        >
          Refresh
        </button>
      }
    >
      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-stone-500">
            {loading ? (
              "Loading live metrics…"
            ) : (
              <>
                {kpi.overdue_selections} overdue · {kpi.waiting_for_approval} waiting approval ·{" "}
                {formatMoney(kpi.outstanding_payments)} outstanding
              </>
            )}
          </p>
        </div>
        <Link
          href="/admin/approvals"
          className="rounded-full bg-[var(--rc-charcoal)] px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
        >
          Open approvals →
        </Link>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {CARDS.map((c) => (
          <Link
            key={c.key}
            href={c.href}
            className={`group rounded-2xl border border-[var(--rc-border)] bg-gradient-to-b ${c.accent || "from-white"} to-white p-4 shadow-rc-sm transition hover:-translate-y-0.5 hover:shadow-rc-md`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
              {c.label}
            </div>
            <div className="mt-2 font-display text-2xl font-semibold tracking-tight text-stone-900">
              {loading ? "—" : c.money ? formatMoney(kpi[c.key] as number) : kpi[c.key]}
            </div>
          </Link>
        ))}
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_320px]">
        <section className="rounded-2xl border border-[var(--rc-border)] bg-white shadow-rc-md">
          <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
            <h2 className="font-display text-base font-semibold">Recent projects</h2>
            <Link href="/admin/project" className="text-xs font-semibold text-[var(--rc-gold-hover)]">
              View all
            </Link>
          </div>
          <ul className="divide-y divide-stone-100">
            {loading && (
              <li className="px-5 py-8 text-center text-sm text-stone-400">Loading projects…</li>
            )}
            {!loading && recent.length === 0 && (
              <li className="px-5 py-8 text-center text-sm text-stone-400">
                No projects yet. Create one under Projects & Clients.
              </li>
            )}
            {recent.map((r) => {
              const tone = toneForProject(r);
              const name = r.client_name || r.title || `Project #${r.id}`;
              const href = r.slug
                ? `/admin/clients/${r.slug}`
                : `/admin/project/${r.id}`;
              return (
                <li key={r.id}>
                  <Link
                    href={href}
                    className="flex items-center gap-4 px-5 py-3.5 transition hover:bg-[var(--rc-gold-soft)]/40"
                  >
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-stone-100 to-stone-50 text-sm font-semibold text-stone-600 shadow-sm">
                      {name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-stone-900">{name}</div>
                      <div className="truncate text-xs text-stone-500">
                        {[r.lot_number && `Lot ${r.lot_number}`, r.site_address, r.brand_name]
                          .filter(Boolean)
                          .join(" · ") || r.title}
                      </div>
                    </div>
                    <div className="hidden text-right sm:block">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_TONE[tone]}`}
                      >
                        {stageLabel(r.current_stage)}
                      </span>
                      {r.progress_percent != null && (
                        <div className="mt-1 text-[10px] text-stone-400">{r.progress_percent}%</div>
                      )}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="rounded-2xl border border-[var(--rc-border)] bg-white p-5 shadow-rc-md">
          <h2 className="font-display text-base font-semibold">Needs your action</h2>
          <div className="mt-4 space-y-2">
            {[
              { href: "/admin/upgrades", label: "Upgrade requests to price", n: upgrades },
              { href: "/admin/approvals", label: "Selections to review", n: kpi.waiting_for_approval },
              { href: "/admin/approvals", label: "Waiting on client signature", n: kpi.awaiting_signature },
              { href: "/admin/deadlines", label: "Overdue selections", n: kpi.overdue_selections },
              { href: "/admin/invoices", label: "Unpaid invoices", n: kpi.unpaid_invoices },
              { href: "/admin/suppliers", label: "Purchase orders pending", n: kpi.pending_purchase_orders },
            ].map((a) => (
              <Link key={a.label} href={a.href}
                className="flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium text-stone-700 hover:bg-[var(--rc-gold-soft)]">
                {a.label}
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${a.n ? "bg-amber-100 text-amber-900" : "bg-stone-100 text-stone-400"}`}>
                  {a.n ?? "—"}
                </span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </OfficeShell>
  );
}
