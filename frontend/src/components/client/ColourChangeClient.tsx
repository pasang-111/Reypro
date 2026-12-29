"use client";

import { useEffect, useState } from "react";
import { apiFetch, formatMoney } from "@/lib/api";
import { Button } from "@/components/ui/primitives";
import type { Change } from "@/components/admin/ColourChangeOffice";

/** Client: review and sign a colour change the office has proposed. */
export function ColourChangeClient({ projectId, onSigned }: { projectId: number; onSigned: () => void }) {
  const [changes, setChanges] = useState<Change[]>([]);
  const [names, setNames] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/client/projects/${projectId}/colour-changes/`;

  useEffect(() => {
    apiFetch<any>(url).then((d) => setChanges(d.changes)).catch((e) => setError(e.message));
  }, [url]);

  async function sign(id: number) {
    setBusy(true);
    setError("");
    try {
      const d = await apiFetch<any>(url, { method: "POST", body: JSON.stringify({ id, typed_name: names[id] }) });
      setChanges(d.changes);
      onSigned();
    } catch (e: any) {
      setError(e?.message || "Your signature was not saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const shown = changes.filter((c) => c.status !== "cancelled");
  if (!shown.length && !error) return null;

  return (
    <section className="mb-6 rounded-2xl border border-amber-300 bg-white p-4 text-stone-900">
      <h2 className="font-semibold">Colour changes</h2>
      {error && <p role="alert" className="my-2 text-sm text-rose-700">{error}</p>}
      {shown.map((c) => (
        <div key={c.id} className="border-t border-stone-100 py-3 text-sm">
          <p>{c.group}: {c.old_colour} to <strong>{c.new_colour}</strong></p>
          <p className="text-stone-600">Reason: {c.reason}</p>
          <p className="font-semibold">
            {c.total > 0 ? `Extra to pay, incl. GST: ${formatMoney(c.total)}`
              : c.total < 0 ? `Credit to you, incl. GST: ${formatMoney(-c.total)}` : "No price change"}
          </p>
          {c.status === "pending" ? (
            <div className="mt-2 flex flex-wrap items-end gap-3">
              <label>Type your full name to sign
                <input className="mt-1 block w-72 max-w-full rounded-lg border border-stone-300 px-3 py-2"
                  value={names[c.id] || ""} onChange={(e) => setNames({ ...names, [c.id]: e.target.value })} />
              </label>
              <Button disabled={busy || !names[c.id]?.trim()} onClick={() => sign(c.id)}>Sign change</Button>
            </div>
          ) : (
            <p className="text-xs text-stone-500">
              Signed by {c.signed_name}{c.invoice_number && `, invoice ${c.invoice_number}`}
              {c.credit_number && `, credit ${c.credit_number}`}
            </p>
          )}
        </div>
      ))}
    </section>
  );
}
