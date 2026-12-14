"use client";

import { useCallback, useEffect, useState } from "react";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, formatMoney } from "@/lib/api";
import { Button } from "@/components/ui/primitives";
import { pickProject } from "@/lib/stages";

type InvoiceLine = {
  description: string;
  location?: string;
  qty?: number;
  total_incl_gst?: number;
  unit_price?: number;
};

type Invoice = {
  id: number | string;
  invoice_number?: string;
  status?: string;
  issue_date?: string;
  due_date?: string;
  company_name?: string;
  subtotal_excl_gst?: number;
  gst?: number;
  total_incl_gst?: number;
  amount_paid?: number;
  balance_due?: number;
  lines?: InvoiceLine[];
};

type PaymentSummary = {
  approved_colour_upgrades?: number;
  approved_model_upgrades?: number;
  total_approved?: number;
  paid?: number;
  outstanding?: number;
  invoices?: Invoice[];
};

export default function ClientPaymentsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [clientName, setClientName] = useState("");
  const [packageTier, setPackageTier] = useState<"essential" | "luxury" | "premium">("luxury");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const projects = await apiFetch<any>("/api/client/projects/");
      const project = pickProject(projects);
      if (!project) {
        setSummary({ invoices: [] });
        return;
      }
      if (project.client_name) setClientName(project.client_name);
      if (project.package_tier) setPackageTier(project.package_tier);

      // Variation breakdown (colour + model) — always available from selections
      let colourUp = 0;
      let modelUp = 0;
      let varTotal = 0;
      try {
        const v = await apiFetch<any>(`/api/client/projects/${project.id}/variation-summary/`);
        colourUp = Number(v?.colour_upgrades_total ?? v?.colour_total ?? 0) || 0;
        modelUp = Number(v?.model_upgrades_total ?? v?.model_total ?? 0) || 0;
        varTotal = Number(v?.total_incl_gst ?? v?.total ?? colourUp + modelUp) || 0;
      } catch { /* no selections yet */ }

      try {
        const data = await apiFetch<PaymentSummary>(`/api/client/projects/${project.id}/payments/`);
        setSummary({
          ...(data || { invoices: [] }),
          approved_colour_upgrades: data?.approved_colour_upgrades ?? colourUp,
          approved_model_upgrades: data?.approved_model_upgrades ?? modelUp,
          total_approved: data?.total_approved ?? varTotal,
          outstanding: data?.outstanding ?? varTotal,
        });
      } catch {
        try {
          const inv = await apiFetch<any>(`/api/client/projects/${project.id}/invoices/`);
          const list: Invoice[] = Array.isArray(inv) ? inv : inv?.results || [];
          const total = list.reduce((s, i) => s + (Number(i.total_incl_gst) || 0), 0) || varTotal;
          const paid = list.reduce((s, i) => s + (Number(i.amount_paid) || 0), 0);
          setSummary({
            invoices: list,
            total_approved: total,
            paid,
            outstanding: Math.max(0, total - paid),
            approved_colour_upgrades: colourUp,
            approved_model_upgrades: modelUp,
          });
        } catch {
          setSummary({
            invoices: [],
            total_approved: varTotal,
            paid: 0,
            outstanding: varTotal,
            approved_colour_upgrades: colourUp,
            approved_model_upgrades: modelUp,
          });
        }
      }
    } catch (e: any) {
      setError(e?.message || "Could not load payment information");
      setSummary({ invoices: [] });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const invoices = summary?.invoices || [];

  return (
    <ClientLuxuryShell packageTier={packageTier} clientName={clientName || "Client"}>
      <h1 className="mb-6 font-display text-2xl font-semibold">Invoices & Payments</h1>

      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
          <button onClick={load} className="ml-3 font-semibold underline">
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-stone-100" />
          ))}
        </div>
      ) : (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Approved colour upgrades", value: summary?.approved_colour_upgrades ?? 0 },
              { label: "Approved model upgrades", value: summary?.approved_model_upgrades ?? 0 },
              { label: "Total approved / invoiced", value: summary?.total_approved ?? 0 },
              { label: "Outstanding", value: summary?.outstanding ?? 0, accent: true },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
                <div className={`text-xl font-bold ${k.accent ? "text-orange-600" : ""}`}>
                  {formatMoney(k.value)}
                </div>
                <div className="mt-0.5 text-xs text-stone-500">{k.label}</div>
              </div>
            ))}
          </div>

          {invoices.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white/60 px-6 py-14 text-center">
              <div className="text-sm font-semibold text-stone-800">No invoices yet</div>
              <p className="mt-1 text-sm text-stone-500">
                Invoices appear here after your selections are approved and any upgrade variations are generated. No dummy figures are shown.
              </p>
            </div>
          ) : (
            invoices.map((inv) => {
              const lines = inv.lines || [];
              const total = Number(inv.total_incl_gst) || 0;
              const paid = Number(inv.amount_paid) || 0;
              const balance = inv.balance_due != null ? Number(inv.balance_due) : Math.max(0, total - paid);
              const gst = Number(inv.gst) || (total > 0 ? +(total - total / 1.1).toFixed(2) : 0);
              const sub = Number(inv.subtotal_excl_gst) || +(total - gst).toFixed(2);
              return (
                <div
                  key={String(inv.id)}
                  className="mb-6 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm"
                >
                  <div className="border-b border-stone-100 px-5 py-3">
                    <h2 className="text-sm font-semibold">
                      Invoice {inv.invoice_number || inv.id}
                    </h2>
                    <p className="text-xs text-stone-500">
                      {[
                        inv.issue_date && `Issue ${inv.issue_date}`,
                        inv.due_date && `Due ${inv.due_date}`,
                        inv.company_name,
                        inv.status,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  {lines.length > 0 && (
                    <table className="w-full text-left text-sm">
                      <thead className="bg-stone-50 text-[10px] uppercase tracking-wider text-stone-500">
                        <tr>
                          <th className="px-4 py-2 font-semibold">Description</th>
                          <th className="px-4 py-2 font-semibold">Location</th>
                          <th className="px-4 py-2 font-semibold">Qty</th>
                          <th className="px-4 py-2 font-semibold text-right">Total incl. GST</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {lines.map((r, idx) => (
                          <tr key={idx}>
                            <td className="px-4 py-2.5">{r.description}</td>
                            <td className="px-4 py-2.5 text-stone-500">{r.location || "—"}</td>
                            <td className="px-4 py-2.5">{r.qty ?? 1}</td>
                            <td className="px-4 py-2.5 text-right font-medium">
                              {formatMoney(r.total_incl_gst ?? r.unit_price ?? 0)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  <div className="space-y-1 border-t border-stone-100 bg-stone-50 px-4 py-4 text-sm">
                    <div className="flex justify-between">
                      <span>Subtotal excl. GST</span>
                      <span>{formatMoney(sub)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>GST</span>
                      <span>{formatMoney(gst)}</span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span>Total incl. GST</span>
                      <span>{formatMoney(total)}</span>
                    </div>
                    <div className="flex justify-between text-emerald-700">
                      <span>Payment received</span>
                      <span>{formatMoney(paid)}</span>
                    </div>
                    <div className="flex justify-between text-base font-bold text-orange-600">
                      <span>Balance due</span>
                      <span>{formatMoney(balance)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 border-t border-stone-100 px-4 py-4">
                    {balance > 0 && <Button>Pay now</Button>}
                    <Button variant="outline">Download PDF</Button>
                    <Button variant="ghost">Payment history</Button>
                  </div>
                </div>
              );
            })
          )}
        </>
      )}
    </ClientLuxuryShell>
  );
}
