"use client";

import { useEffect, useState } from "react";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, formatMoney } from "@/lib/api";
import { Button } from "@/components/ui/primitives";

type Line = { id: number; name: string; colour: string; location: string; quantity: number; unit_price: number | null; manual: boolean };
type Phase = {
  phase: string; status: string; lines: Line[]; editable: boolean; signed: boolean; total: number; invoice_number: string;
  colour_lines: { group: string; colour: string; lump_sum: number }[];
};
type Desk = { contract_ready: boolean; gst_ready: boolean; phases: Phase[] };
const NAMES: Record<string, string> = { sof: "External selections (SOF)", internal: "Internal selections" };
const input = "w-28 rounded border border-stone-300 bg-white px-2 py-1 text-sm text-stone-900 disabled:bg-stone-100";

export default function PricingPage() {
  const [projects, setProjects] = useState<{ id: number; title: string }[]>([]);
  const [projectId, setProjectId] = useState("");
  const [desk, setDesk] = useState<Desk | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<any>("/api/supervisor/projects/")
      .then((d) => setProjects(Array.isArray(d) ? d : d.results || []))
      .catch((e) => setMessage(e.message));
  }, []);

  const load = (id: string) =>
    apiFetch<Desk>(`/api/office/projects/${id}/pricing/`).then(setDesk).catch((e) => setMessage(e.message));

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setMessage("");
    try {
      await work();
      setMessage(done);
    } catch (e: any) {
      setMessage(e.message);
    }
    await load(projectId);
    setBusy(false);
  }

  const save = (line: Line, body: object) =>
    run(() => apiFetch(`/api/office/projects/${projectId}/pricing/${line.id}/`, { method: "PATCH", body: JSON.stringify(body) }), `Saved ${line.name}.`);
  const act = (phase: string, action: string) =>
    run(() => apiFetch(`/api/office/projects/${projectId}/selection-lifecycle/`, { method: "POST", body: JSON.stringify({ phase, action }) }), "Done.");
  const invoice = (phase: string) =>
    run(() => apiFetch(`/api/office/projects/${projectId}/invoices/`, { method: "POST", body: JSON.stringify({ phase }) }), "Invoice issued.");

  return (
    <OfficeShell title="Pricing" subtitle="Set quantity and price (including GST) from the contract and tender">
      <select
        className="mb-4 w-full max-w-md rounded border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
        value={projectId}
        onChange={(e) => { setProjectId(e.target.value); setDesk(null); setMessage(""); if (e.target.value) load(e.target.value); }}
      >
        <option value="">Choose a project</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
      </select>
      {message && <p role="status" className="mb-4 rounded border border-stone-300 bg-white px-3 py-2 text-sm text-stone-800">{message}</p>}
      {desk && !desk.contract_ready && <p className="mb-4 text-sm text-rose-700">Activate the client’s contract before invoicing.</p>}
      {desk && !desk.gst_ready && <p className="mb-4 text-sm text-rose-700">Set the GST rate in Settings before invoicing.</p>}

      {desk?.phases.map((p) => (
        <section key={p.phase} className="mb-6 rounded-2xl border border-stone-200 bg-white p-4 text-stone-900">
          <h2 className="font-semibold">{NAMES[p.phase] || p.phase}</h2>
          <p className="mb-3 text-xs text-stone-500">
            Status: {p.status.replaceAll("_", " ")}{p.invoice_number && `, invoice ${p.invoice_number}`}
          </p>
          {!p.lines.length && <p className="text-sm text-stone-500">The client has not selected anything yet.</p>}
          {!!p.lines.length && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-stone-500">
                  <tr><th className="py-2">Item</th><th>Quantity</th><th>Unit price</th><th className="text-right">Total</th><th /></tr>
                </thead>
                <tbody>
                  {p.lines.map((l) => (
                    <tr key={l.id} className="border-t border-stone-100">
                      <td className="py-2 pr-3">
                        <div className="font-medium">{l.name}</div>
                        <div className="text-xs text-stone-500">{[l.colour, l.location].filter(Boolean).join(", ")}</div>
                      </td>
                      <td>
                        <input key={`q${l.quantity}`} aria-label={`Quantity for ${l.name}`} type="number" min="0.01" step="0.01"
                          className={input} defaultValue={l.quantity} disabled={!p.editable || busy}
                          onBlur={(e) => Number(e.target.value) !== l.quantity && save(l, { quantity: e.target.value })} />
                      </td>
                      <td>
                        <input key={`p${l.unit_price}`} aria-label={`Unit price for ${l.name}`} type="number" min="0" step="0.01"
                          className={input} defaultValue={l.unit_price ?? ""} placeholder="Needs price" disabled={!p.editable || busy}
                          onBlur={(e) => e.target.value !== "" && Number(e.target.value) !== l.unit_price && save(l, { unit_price: e.target.value })} />
                      </td>
                      <td className="text-right">{l.unit_price == null ? "—" : formatMoney(l.unit_price * l.quantity)}</td>
                      <td className="pl-3 text-right">
                        {l.manual && p.editable && (
                          <button className="text-xs underline" disabled={busy} onClick={() => save(l, { reset: true })}>Use contract price</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {p.colour_lines.map((c) => (
            <div key={c.group} className="flex justify-between border-t border-stone-100 py-2 text-sm">
              <span>Colour: {c.colour} ({c.group}), charged once</span><span>{formatMoney(c.lump_sum)}</span>
            </div>
          ))}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-3">
            <strong>Upgrade total incl. GST: {formatMoney(p.total)}</strong>
            <div className="flex gap-2">
              {["submitted", "awaiting_signature"].includes(p.status) && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(p.phase, "request_changes")}>Request changes</Button>
              )}
              {p.status === "submitted" && <Button size="sm" disabled={busy} onClick={() => act(p.phase, "approve")}>Approve and send to client</Button>}
              {p.signed && !p.invoice_number && p.total > 0 && <Button size="sm" disabled={busy} onClick={() => invoice(p.phase)}>Generate invoice</Button>}
            </div>
          </div>
        </section>
      ))}
    </OfficeShell>
  );
}
