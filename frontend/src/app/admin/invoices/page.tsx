"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import Link from "next/link";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, formatMoney, peekCache, storeCache } from "@/lib/api";
import { Badge, Button, Modal } from "@/components/ui/primitives";

type Line = { description: string; location: string; line_type: string; qty: number; unit_price: number; total_incl_gst: number };
type Payment = { id: number; amount: number; method_label: string; reference: string; note: string; paid_on: string; recorded_by: string };
type Invoice = {
  id: number; invoice_number: string; status: string; status_label: string;
  project_id: number; project_name: string; client_name: string; site_address: string; company_name: string;
  related_stage_key: string; issue_date: string | null; due_date: string | null; is_overdue: boolean;
  subtotal_excl_gst: number; gst: number; total_incl_gst: number; amount_paid: number; balance_due: number;
  notes: string; lines?: Line[]; payments?: Payment[];
};
type Totals = { invoiced: number; received: number; outstanding: number; overdue: number; overdue_count: number; received_this_month: number; drafts: number };
type Billable = { project_id: number; project_name: string; phase: string; client_name: string; signed_by: string; signed_at: string | null; upgrade_total: number; docs_approved: boolean };

const TONE: Record<string, "neutral" | "green" | "orange" | "amber" | "rose" | "slate"> = {
  draft: "slate", pending: "amber", partially_paid: "orange", paid: "green", void: "neutral",
};
const FILTERS = [
  ["open", "Open"], ["overdue", "Overdue"], ["paid", "Paid"], ["draft", "Drafts"], ["void", "Void"], ["", "All"],
] as const;
const METHODS = [
  ["bank_transfer", "Bank transfer"], ["card", "Card"], ["cash", "Cash"], ["cheque", "Cheque"], ["other", "Other"], ["adjustment", "Adjustment / reversal"],
];
const fmtDate = (d?: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
const today = () => new Date().toISOString().slice(0, 10);
const inputCls = "mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm";

export default function InvoicesPage() {
  const [rows, setRows] = useState<Invoice[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [billable, setBillable] = useState<Billable[]>([]);
  const [filter, setFilter] = useState<string>("open");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [open, setOpen] = useState<Invoice | null>(null);
  const [mode, setMode] = useState<"view" | "pay" | "void">("view");
  const [pay, setPay] = useState({ amount: "", method: "bank_transfer", reference: "", note: "", paid_on: today() });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  // true after the first successful/failed load: later reloads refresh in place, no skeleton flash
  const loadedOnce = useRef(false);
    const load = useCallback(async () => {
    if (!loadedOnce.current) setLoading(true); // skeleton only on the first load
    try {
      const params = new URLSearchParams();
      if (filter === "overdue") params.set("overdue", "1");
      else if (filter) params.set("status", filter);
      if (q.trim()) params.set("q", q.trim());
      const invPath = `/api/office/invoices/?${params}`;
      const billPath = "/api/office/invoices/billable/";
      if (!filter && !q.trim()) {
        const cInv = peekCache<{ results: Invoice[]; totals: Totals }>(invPath);
        const cBill = peekCache<{ results: Billable[] }>(billPath);
        if (cInv) {
          setRows(cInv.results || []);
          setTotals(cInv.totals);
          loadedOnce.current = true;
          setLoading(false);
        }
        if (cBill) setBillable(cBill.results || []);
      }
      const [d, b] = await Promise.all([
        apiFetch<{ results: Invoice[]; totals: Totals }>(invPath),
        apiFetch<{ results: Billable[] }>(billPath).catch(() => ({ results: [] })),
      ]);
      setRows(d.results || []);
      setTotals(d.totals);
      setBillable(b.results || []);
      storeCache(invPath, "staff", d);
      storeCache(billPath, "staff", b);
      setError("");
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, [filter, q]);

  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  async function openInvoice(id: number, m: "view" | "pay" | "void" = "view") {
    setFormError("");
    setReason("");
    try {
      const inv = await apiFetch<Invoice>(`/api/office/invoices/${id}/`);
      setOpen(inv);
      setMode(m);
      setPay({ amount: inv.balance_due ? inv.balance_due.toFixed(2) : "", method: "bank_transfer", reference: "", note: "", paid_on: today() });
    } catch (e: any) {
      setError(e?.message || String(e));
    }
  }

  async function act(op: "issue" | "payments" | "void", body: object = {}) {
    if (!open) return;
    setBusy(true);
    setFormError("");
    try {
      const inv = await apiFetch<Invoice>(`/api/office/invoices/${open.id}/${op}/`, { method: "POST", body: JSON.stringify(body) });
      setOpen(inv);
      setMode("view");
      load();
    } catch (e: any) {
      setFormError(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  async function generate(b: Billable) {
    setBusy(true);
    try {
      const inv = await apiFetch<Invoice>(`/api/office/projects/${b.project_id}/invoices/`, {
        method: "POST", body: JSON.stringify({ phase: b.phase, issue: true }),
      });
      await load();
      openInvoice(inv.id);
    } catch (e: any) {
      setError(`${b.project_name}: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  }

  const stats: [string, number, string?][] = totals
    ? [
        ["Outstanding", totals.outstanding, "text-amber-700"],
        ["Overdue", totals.overdue, totals.overdue ? "text-rose-700" : ""],
        ["Received this month", totals.received_this_month, "text-emerald-700"],
        ["Invoiced to date", totals.invoiced],
      ]
    : [];

  return (
    <OfficeShell title="Invoices & Payments" subtitle="Client upgrade invoices · record payments · issued invoices are never edited">
      {error && (
        <div className="mb-4 flex justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>{error}</span><button onClick={() => setError("")}>✕</button>
        </div>
      )}

      {!!stats.length && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {stats.map(([label, v, cls]) => (
            <div key={label} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-stone-500">{label}</div>
              <div className={`mt-1 text-xl font-semibold ${cls || ""}`}>{formatMoney(v)}</div>
              {label === "Overdue" && !!totals?.overdue_count && <div className="text-xs text-rose-600">{totals.overdue_count} invoice(s)</div>}
            </div>
          ))}
        </div>
      )}

      {!!billable.length && (
        <div className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <h2 className="font-semibold text-amber-900">Signed upgrades not yet invoiced</h2>
          <p className="mb-3 text-xs text-amber-800">Invoices are issued automatically when Approved Docs is approved. If Approved Docs is done and a row is still here (for example GST wasn’t set), generate it manually.</p>
          <ul className="divide-y divide-amber-200">
            {billable.map((b) => (
              <li key={`${b.project_id}-${b.phase}`} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <span><strong>{b.project_name}</strong> · {b.client_name} · {b.phase} · signed by {b.signed_by || "—"} {b.signed_at ? `on ${fmtDate(b.signed_at.slice(0, 10))}` : ""}</span>
                <span className="flex items-center gap-3">
                  <span className="font-semibold">{formatMoney(b.upgrade_total)}</span>
                  {b.docs_approved
                    ? <Button size="sm" loading={busy} onClick={() => generate(b)}>Generate &amp; issue</Button>
                    : <Badge tone="slate">Waiting for Approved Docs</Badge>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map(([k, label]) => (
            <button key={k} onClick={() => setFilter(k)}
              className={`rounded-lg border px-3 py-1.5 text-sm ${filter === k ? "bg-stone-900 text-white" : "bg-white"}`}>
              {label}{k === "draft" && totals?.drafts ? ` (${totals.drafts})` : ""}
            </button>
          ))}
        </div>
        <input className="w-64 rounded-lg border border-stone-300 px-3 py-1.5 text-sm" placeholder="Search number, client, project, address"
          value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-50 text-xs text-stone-500">
            <tr>
              {["Invoice", "Client / project", "Total", "Paid", "Balance", "Status", "Due", ""].map((h) => (
                <th key={h} className="px-4 py-3 font-semibold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {loading ? (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-stone-500">Loading…</td></tr>
            ) : !rows.length ? (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-stone-500">
                No invoices here. Invoices are created once the client has signed and Approved Docs is approved.
              </td></tr>
            ) : rows.map((inv) => (
              <tr key={inv.id} className="cursor-pointer hover:bg-stone-50" onClick={() => openInvoice(inv.id)}>
                <td className="px-4 py-3 font-medium">{inv.invoice_number}</td>
                <td className="px-4 py-3">
                  <div>{inv.client_name || "—"}</div>
                  <div className="text-xs text-stone-500">{inv.project_name}</div>
                </td>
                <td className="px-4 py-3">{formatMoney(inv.total_incl_gst)}</td>
                <td className="px-4 py-3">{formatMoney(inv.amount_paid)}</td>
                <td className={`px-4 py-3 font-semibold ${inv.balance_due ? "text-orange-600" : "text-stone-400"}`}>{formatMoney(inv.balance_due)}</td>
                <td className="px-4 py-3">
                  <Badge tone={inv.is_overdue ? "rose" : TONE[inv.status] || "neutral"}>{inv.is_overdue ? "Overdue" : inv.status_label}</Badge>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{fmtDate(inv.due_date)}</td>
                <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                  {["pending", "partially_paid"].includes(inv.status) && (
                    <Button size="sm" variant="outline" onClick={() => openInvoice(inv.id, "pay")}>Record payment</Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        open={!!open}
        onClose={() => setOpen(null)}
        wide
        title={open ? `${open.invoice_number} · ${open.status_label}` : ""}
        footer={open && mode === "view" ? (
          <div className="flex flex-wrap justify-end gap-2">
            {open.status === "draft" && <Button loading={busy} onClick={() => act("issue")}>Issue to client</Button>}
            {["pending", "partially_paid"].includes(open.status) && <Button onClick={() => setMode("pay")}>Record payment</Button>}
            {open.status !== "void" && open.status !== "paid" && <Button variant="danger" onClick={() => setMode("void")}>Void</Button>}
            {open.status === "paid" && open.amount_paid > 0 && (
              <Button variant="outline" onClick={() => { setPay({ ...pay, amount: "", method: "adjustment" }); setMode("pay"); }}>Record reversal</Button>
            )}
            <Button variant="ghost" onClick={() => setOpen(null)}>Close</Button>
          </div>
        ) : open && mode === "pay" ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setMode("view")}>Back</Button>
            <Button loading={busy} disabled={!pay.amount} onClick={() => act("payments", pay)}>Save payment</Button>
          </div>
        ) : open ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setMode("view")}>Back</Button>
            <Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={() => act("void", { reason })}>Void invoice</Button>
          </div>
        ) : null}
      >
        {open && (
          <div className="space-y-4 text-sm">
            {formError && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">{formError}</div>}

            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <div className="font-medium">{open.client_name || "—"}</div>
                <Link href={`/admin/project/${open.project_id}`} className="text-sky-700 underline">{open.project_name}</Link>
                {open.site_address && <div className="text-xs text-stone-500">{open.site_address}</div>}
              </div>
              <div className="text-stone-600 sm:text-right">
                <div>Issued {fmtDate(open.issue_date)}</div>
                <div className={open.is_overdue ? "font-semibold text-rose-700" : ""}>Due {fmtDate(open.due_date)}{open.is_overdue ? " · overdue" : ""}</div>
                {open.related_stage_key && <div className="text-xs">Phase: {open.related_stage_key}</div>}
              </div>
            </div>

            {mode === "pay" && (
              <div className="grid gap-3 rounded-xl border border-stone-200 bg-stone-50 p-4 sm:grid-cols-2">
                <label>Amount (balance {formatMoney(open.balance_due)})
                  <input type="number" step="0.01" className={inputCls} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} autoFocus />
                </label>
                <label>Date received
                  <input type="date" max={today()} className={inputCls} value={pay.paid_on} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} />
                </label>
                <label>Method
                  <select className={inputCls} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                    {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
                <label>Reference
                  <input className={inputCls} placeholder="Bank ref / receipt no." value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
                </label>
                <label className="sm:col-span-2">Note
                  <input className={inputCls} value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} />
                </label>
                {pay.method === "adjustment" && <p className="text-xs text-stone-500 sm:col-span-2">Use a negative amount to reverse a payment recorded in error.</p>}
              </div>
            )}

            {mode === "void" && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
                <p className="mb-2 text-rose-900">Voiding cancels this invoice permanently and returns the phase to “approved” so a corrected invoice can be issued. Paid invoices must be reversed first.</p>
                <label>Reason (kept in the audit log)
                  <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
                </label>
              </div>
            )}

            <table className="w-full">
              <thead className="text-xs text-stone-500">
                <tr><th className="py-1 text-left">Item</th><th className="py-1 text-right">Qty</th><th className="py-1 text-right">Amount</th></tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {(open.lines || []).map((l, i) => (
                  <tr key={i}>
                    <td className="py-2">{l.description}{l.location && <span className="text-xs text-stone-500"> · {l.location}</span>}</td>
                    <td className="py-2 text-right">{l.qty}</td>
                    <td className="py-2 text-right">{formatMoney(l.total_incl_gst)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="text-stone-600">
                <tr><td colSpan={2} className="pt-3 text-right">Subtotal (ex GST)</td><td className="pt-3 text-right">{formatMoney(open.subtotal_excl_gst)}</td></tr>
                <tr><td colSpan={2} className="text-right">GST</td><td className="text-right">{formatMoney(open.gst)}</td></tr>
                <tr className="font-semibold text-stone-900"><td colSpan={2} className="text-right">Total (inc GST)</td><td className="text-right">{formatMoney(open.total_incl_gst)}</td></tr>
                <tr><td colSpan={2} className="text-right">Paid</td><td className="text-right">{formatMoney(open.amount_paid)}</td></tr>
                <tr className="font-semibold text-orange-600"><td colSpan={2} className="text-right">Balance due</td><td className="text-right">{formatMoney(open.balance_due)}</td></tr>
              </tfoot>
            </table>

            {!!open.payments?.length && (
              <div>
                <h3 className="mb-1 font-medium">Payments</h3>
                <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200">
                  {open.payments.map((p) => (
                    <li key={p.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                      <span>{fmtDate(p.paid_on)} · {p.method_label}{p.reference ? ` · ${p.reference}` : ""}{p.note ? ` · ${p.note}` : ""}</span>
                      <span className={p.amount < 0 ? "text-rose-700" : "font-medium"}>{formatMoney(p.amount)}<span className="ml-2 text-xs text-stone-400">{p.recorded_by}</span></span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {open.notes && <p className="whitespace-pre-line text-xs text-stone-500">{open.notes}</p>}
          </div>
        )}
      </Modal>
    </OfficeShell>
  );
}
