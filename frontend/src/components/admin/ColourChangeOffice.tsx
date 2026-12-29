"use client";

import { useEffect, useState } from "react";
import { apiFetch, formatMoney } from "@/lib/api";

type Group = { group_id: number; name: string; current: string; options: { id: number; name: string }[] };
export type Change = {
  id: number; status: string; group: string; old_colour: string; new_colour: string; total: number;
  reason: string; signed_name: string; invoice_number: string; credit_number: string;
};

/** Office: propose a change to an approved colour. Nothing changes until the client signs. */
export function ColourChangeOffice({ projectId }: { projectId: string }) {
  const [data, setData] = useState<{ groups: Group[]; changes: Change[] } | null>(null);
  const [pick, setPick] = useState<Record<number, string>>({});
  const [reason, setReason] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/office/projects/${projectId}/colour-changes/`;
  const box = "rounded border border-stone-300 bg-white px-2 py-1.5 text-sm text-stone-900";

  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    apiFetch<any>(url).then((d) => live && setData(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [url]);

  async function send(body: object) {
    setBusy(true);
    setError("");
    try {
      setData(await apiFetch<any>(url, { method: "POST", body: JSON.stringify(body) }));
    } catch (e: any) {
      setError(e?.message || "Not saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!data?.groups.length && !data?.changes.length && !error) return null;

  return (
    <section className="mb-6 rounded-2xl border border-stone-200 bg-white p-4 text-stone-900">
      <h2 className="font-semibold">Change an approved colour</h2>
      <p className="mb-3 text-xs text-stone-500">The client signs before anything changes. Only the difference is billed.</p>
      {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
      {data?.groups.map((g) => (
        <div key={g.group_id} className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="w-48">{g.name}: <strong>{g.current}</strong></span>
          <select aria-label={`New colour for ${g.name}`} className={box} value={pick[g.group_id] || ""}
            onChange={(e) => setPick({ ...pick, [g.group_id]: e.target.value })}>
            <option value="">New colour</option>
            {g.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <input aria-label={`Reason for ${g.name}`} placeholder="Reason (required)" className={`${box} grow`}
            value={reason[g.group_id] || ""} onChange={(e) => setReason({ ...reason, [g.group_id]: e.target.value })} />
          <button type="button" className="rounded border border-stone-400 px-3 py-1.5 disabled:opacity-50"
            disabled={busy || !pick[g.group_id] || !reason[g.group_id]?.trim()}
            onClick={() => send({ group_id: g.group_id, colour_finish_id: pick[g.group_id], reason: reason[g.group_id] })}>
            Send to client
          </button>
        </div>
      ))}
      {data?.changes.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 py-2 text-sm">
          <span>
            {c.group}: {c.old_colour} to {c.new_colour}, {c.total < 0 ? "credit " : ""}{formatMoney(Math.abs(c.total))}
          </span>
          <span className="text-stone-500">
            {c.status === "pending" ? "Waiting for signature" : c.status === "cancelled" ? "Cancelled" : `Signed by ${c.signed_name}`}
            {c.invoice_number && `, invoice ${c.invoice_number}`}
            {c.credit_number && `, ${c.credit_number}: refund or offset this yourself`}
          </span>
          {c.status === "pending" && (
            <button type="button" className="underline" disabled={busy} onClick={() => send({ action: "cancel", id: c.id })}>
              Cancel change
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
