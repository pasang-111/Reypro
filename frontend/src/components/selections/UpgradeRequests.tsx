"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, formatMoney } from "@/lib/api";
import { Button } from "@/components/ui/primitives";

type Row = { id: number; product: string; colour: string; quantity: number; note: string; status: string; price: number | null; office_note: string; phase: string };
type Item = { id: number | string; name: string; offColour?: boolean; inclusion?: string; finishOptions?: { name: string }[] };

function useRequests(projectId: number) {
  const url = `/api/office/projects/${projectId}/upgrade-requests/`;
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(() => apiFetch<Row[]>(url).then(setRows).catch((e) => setError(e.message)), [url]);
  useEffect(() => { load(); }, [load]);
  const send = async (path: string, body: object) => {
    setError("");
    try {
      await apiFetch(url + path, { method: "POST", body: JSON.stringify(body) });
      await load();
      return true;
    } catch (e: any) {
      setError(e?.message || "That did not save. Please try again.");
      return false;
    }
  };
  return { rows, error, send };
}

/** Client: products outside their colour or package, plus the status of past requests. */
export function ClientUpgradeRequests({ projectId, phase, products }: { projectId: number; phase: string; products: Item[] }) {
  const { rows, error, send } = useRequests(projectId);
  const [colour, setColour] = useState<Record<string, string>>({});
  const outside = products.filter((p) => p.offColour || p.inclusion === "unavailable");
  const mine = rows.filter((r) => r.phase === phase);
  if (!outside.length && !mine.length) return null;
  return (
    <section className="mt-10 rounded-2xl border border-stone-200 bg-white p-4 text-stone-900">
      <h2 className="font-semibold">Outside your package or colour</h2>
      <p className="mb-3 text-sm text-stone-500">Ask us for a price. Nothing is charged until you sign.</p>
      {error && <p role="alert" className="mb-2 text-sm text-rose-700">{error}</p>}
      {outside.map((p) => {
        const names = p.finishOptions?.map((f) => f.name) || [];
        const chosen = colour[p.id] || names[0] || "";
        return (
          <div key={p.id} className="flex flex-wrap items-center gap-2 border-t border-stone-100 py-2 text-sm">
            <span className="flex-1">{p.name}</span>
            {names.length > 0 && (
              <select aria-label={`Colour for ${p.name}`} value={chosen} className="rounded border border-stone-300 px-2 py-1"
                onChange={(e) => setColour({ ...colour, [p.id]: e.target.value })}>
                {names.map((n) => <option key={n}>{n}</option>)}
              </select>
            )}
            <Button size="sm" onClick={() => send("", { product_id: p.id, colour: chosen })}>Request upgrade</Button>
          </div>
        );
      })}
      {mine.map((r) => (
        <p key={r.id} className="border-t border-stone-100 py-2 text-sm">
          {r.product} {r.colour && `(${r.colour})`}: <b>{r.status}</b>
          {r.status === "approved" && r.price != null && ` at ${formatMoney(r.price)} each, added to your selections`}
          {r.office_note && `. ${r.office_note}`}
        </p>
      ))}
    </section>
  );
}

/** Office: price or decline pending requests. */
export function OfficeUpgradeRequests({ projectId, onDecided }: { projectId: number; onDecided?: () => void }) {
  const { rows, error, send } = useRequests(projectId);
  const [price, setPrice] = useState<Record<number, string>>({});
  const [note, setNote] = useState<Record<number, string>>({});
  const pending = rows.filter((r) => r.status === "pending");
  if (!pending.length && !error) return null;
  const decide = async (id: number, action: string) => {
    if (await send(`${id}/`, { action, price: price[id], note: note[id] || "" })) onDecided?.();
  };
  return (
    <section className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-stone-900">
      <h2 className="mb-2 font-semibold">Upgrade requests ({pending.length})</h2>
      {error && <p role="alert" className="mb-2 text-sm text-rose-700">{error}</p>}
      {pending.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-2 border-t border-amber-200 py-2 text-sm">
          <span className="flex-1">{r.quantity} × {r.product} {r.colour && `(${r.colour})`}</span>
          <input aria-label="Price each incl. GST" inputMode="decimal" placeholder="Price incl. GST" className="w-32 rounded border px-2 py-1"
            value={price[r.id] || ""} onChange={(e) => setPrice({ ...price, [r.id]: e.target.value })} />
          <input aria-label="Note to client" placeholder="Note (needed to decline)" className="w-48 rounded border px-2 py-1"
            value={note[r.id] || ""} onChange={(e) => setNote({ ...note, [r.id]: e.target.value })} />
          <Button size="sm" disabled={!price[r.id]?.trim()} onClick={() => decide(r.id, "approve")}>Approve</Button>
          <Button size="sm" variant="ghost" disabled={!note[r.id]?.trim()} onClick={() => decide(r.id, "decline")}>Decline</Button>
        </div>
      ))}
    </section>
  );
}
