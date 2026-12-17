/**
 * AdminSelectionQtyPanel
 * Shows selected lines for a project and lets admin set quantity.
 * Client never sees this. Quantity is used when generating the invoice.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, formatMoney } from "@/lib/api";
import { Button } from "@/components/ui/primitives";

type Line = {
  id: number;
  product_name?: string;
  name?: string;
  colour_name?: string;
  colour?: string;
  unit?: string;
  quantity: number;
  unit_price_inc_gst?: number | null;
  price_state?: string;
  phase?: string;
};

type Props = {
  projectId: number;
  phase?: string;
  onInvoiceGenerated?: (invoice: any) => void;
};

export function AdminSelectionQtyPanel({ projectId, phase, onInvoiceGenerated }: Props) {
  const [lines, setLines] = useState<Line[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const q = phase ? `?phase=${encodeURIComponent(phase)}` : "";
      const data = await apiFetch<any>(`/api/supervisor/projects/${projectId}/selections/${q}`);
      const items: any[] = Array.isArray(data) ? data : data?.results || data?.items || [];
      setLines(
        items.map((it: any) => ({
          id: it.id,
          product_name: it.name,
          colour_name: it.colour || it.finish,
          unit: it.unit || "ea",
          quantity: Number(it.quantity ?? 1),
          unit_price_inc_gst: it.unit_price != null ? Number(it.unit_price) : null,
          price_state: it.price_state,
          phase: it.phase,
        }))
      );
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, [projectId, phase]);

  useEffect(() => {
    load();
  }, [load]);

  async function setQty(lineId: number, quantity: number) {
    setSaving(lineId);
    setError("");
    try {
      const res = await apiFetch<any>(
        `/api/supervisor/projects/${projectId}/selections/${lineId}/`,
        {
          method: "PATCH",
          body: JSON.stringify({ quantity }),
        }
      );
      setLines((prev) =>
        prev.map((l) =>
          l.id === lineId
            ? {
                ...l,
                quantity: Number(res.quantity ?? quantity),
                unit_price_inc_gst: res.unit_price != null ? Number(res.unit_price) : l.unit_price_inc_gst,
                price_state: res.price_state ?? l.price_state,
              }
            : l
        )
      );
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setSaving(null);
    }
  }

  async function generateInvoice() {
    setGenerating(true);
    setError("");
    setNotice("");
    try {
      const res = await apiFetch<any>(`/api/office/projects/${projectId}/invoices/`, {
        method: "POST",
        body: JSON.stringify({ phase: phase || "internal" }),
      });
      setNotice(`Invoice ${res.invoice_number || `#${res.id}`} generated – total ${formatMoney(res.total_incl_gst)}`);
      onInvoiceGenerated?.(res);
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setGenerating(false);
    }
  }

  if (loading) {
    return <div className="py-8 text-center text-sm text-stone-500">Loading selections…</div>;
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-stone-200">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs uppercase tracking-wide text-stone-500">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Colour</th>
              <th className="px-4 py-3 w-28">Qty (admin)</th>
              <th className="px-4 py-3 text-right">Unit</th>
              <th className="px-4 py-3 text-right">Line total</th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-stone-400">
                  No selection lines yet
                </td>
              </tr>
            )}
            {lines.map((line) => {
              const unit = line.unit_price_inc_gst;
              const isIncluded = (line.price_state || "").toLowerCase() === "included";
              const lineTotal =
                isIncluded || unit == null ? 0 : Number(line.quantity) * Number(unit);
              return (
                <tr key={line.id} className="border-t border-stone-100">
                  <td className="px-4 py-3 font-medium text-stone-900">
                    {line.product_name || line.name}
                  </td>
                  <td className="px-4 py-3 text-stone-600">{line.colour_name || "—"}</td>
                  <td className="px-4 py-3">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={line.quantity}
                      disabled={saving === line.id}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (!Number.isNaN(v)) {
                          setLines((prev) =>
                            prev.map((l) => (l.id === line.id ? { ...l, quantity: v } : l))
                          );
                        }
                      }}
                      onBlur={(e) => {
                        const v = parseFloat(e.target.value);
                        if (!Number.isNaN(v)) {
                          setQty(line.id, v);
                        }
                      }}
                      className="w-full rounded border border-stone-200 px-2 py-1.5 text-sm focus:border-stone-400 focus:outline-none"
                    />
                  </td>
                  <td className="px-4 py-3 text-right text-stone-600">
                    {isIncluded ? "Included" : unit != null ? formatMoney(unit) : "—"}
                  </td>
                  <td className="px-4 py-3 text-right font-medium">
                    {formatMoney(lineTotal)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex justify-end gap-3">
        <Button variant="ghost" onClick={load} disabled={loading}>
          Refresh
        </Button>
        <Button onClick={generateInvoice} disabled={generating || lines.length === 0}>
          {generating ? "Generating…" : "Generate Invoice"}
        </Button>
      </div>
    </div>
  );
}

export default AdminSelectionQtyPanel;
