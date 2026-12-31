"use client";

import { OfficeUpgradeRequests } from "@/components/selections/UpgradeRequests";
import { ColourChangeOffice } from "@/components/admin/ColourChangeOffice";
import { ColourException } from "@/components/admin/ColourException";
import { useEffect, useRef, useState } from "react";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, apiFetchAll, formatMoney } from "@/lib/api";
import { Button } from "@/components/ui/primitives";
import { LineCard, type SelectionLine as Line } from "@/components/selections/LineCard";

type Phase = {
  phase: string; status: string; lines: Line[]; editable: boolean; needs_invoice: boolean; total: number; invoice_number: string;
  colour_lines: { group: string; colour: string; lump_sum: number }[];
};
type Desk = { contract_ready: boolean; gst_ready: boolean; phases: Phase[] };
type Draft = { quantity?: string; unit_price?: string };
const NAMES: Record<string, string> = { sof: "External selections (SOF)", internal: "Internal selections" };
const NEXT: Record<string, string> = {
  draft: "Client is still choosing", submitted: "Price every line, then approve", changes_required: "Waiting for the client to resubmit",
  awaiting_signature: "Waiting for the client to sign", approved: "Signed: invoice not raised yet", awaiting_payment: "Waiting for payment",
  partially_paid: "Part paid", ready_to_order: "Ready to order",
};
const input = "w-full rounded border bg-white px-2 py-1.5 text-sm text-stone-900 disabled:bg-stone-100";

export default function PricingPage() {
  const [projects, setProjects] = useState<{ id: number; title: string }[]>([]);
  const [projectId, setProjectId] = useState("");
  const [desk, setDesk] = useState<Desk | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [onlyUnpriced, setOnlyUnpriced] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef(""); // ignore a slow reply for a project you have already left
  const dirty = Object.keys(drafts).length;
  const base = `/api/office/projects/${projectId}`;

  async function load(id: string) {
    try {
      const data = await apiFetch<Desk>(`/api/office/projects/${id}/pricing/`);
      if (current.current === id) setDesk(data);
    } catch (e: any) {
      if (current.current === id) setMessage(e.message);
    }
  }

  function open(id: string) {
    if (dirty && !window.confirm("Discard your unsaved prices?")) return;
    current.current = id;
    setProjectId(id); setDesk(null); setDrafts({}); setMessage("");
    window.history.replaceState(null, "", id ? `?project=${id}` : window.location.pathname);
    if (id) load(id);
  }

  useEffect(() => {
    apiFetchAll<any[]>("/api/supervisor/projects/").then(setProjects).catch((e) => setMessage(e.message));
    const id = new URLSearchParams(window.location.search).get("project");
    if (id) open(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function edit(line: Line, key: keyof Draft, value: string) {
    setDrafts((all) => {
      const d: Draft = { ...all[line.id], [key]: value };
      const saved = key === "quantity" ? line.quantity : line.unit_price;
      if (value === "" || Number(value) === saved) delete d[key];
      const next = { ...all, [line.id]: d };
      if (!Object.keys(d).length) delete next[line.id];
      return next;
    });
  }

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setMessage("");
    try {
      setMessage(await work());
    } catch (e: any) {
      setMessage(e.message);
    }
    await load(projectId);
    setBusy(false);
  }

  async function saveDrafts() {
    let saved = 0;
    for (const [id, body] of Object.entries(drafts)) {
      await apiFetch(`${base}/pricing/${id}/`, { method: "PATCH", body: JSON.stringify(body) });
      setDrafts((all) => { const next = { ...all }; delete next[Number(id)]; return next; });
      saved++;
    }
    return saved;
  }

  const saveAll = () => run(async () => {
    const saved = await saveDrafts();
    return `Saved ${saved} line${saved === 1 ? "" : "s"}.`;
  });

  // Show a client's signature and its invoice when the office comes back to this tab
  useEffect(() => {
    if (!projectId || dirty || busy) return;
    const refresh = () => load(projectId);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [projectId, dirty, busy]);

  const reset = (line: Line) => run(async () => {
    await apiFetch(`${base}/pricing/${line.id}/`, { method: "PATCH", body: JSON.stringify({ reset: true }) });
    setDrafts((all) => { const next = { ...all }; delete next[line.id]; return next; });
    return `${line.name} is back to the contract price.`;
  });

  function act(phase: string, action: string) {
    let notes = "";
    if (action === "request_changes" || action === "reject") {
      const answer = window.prompt(action === "reject" ? "Why are you rejecting these selections? (required)" : "What should the client change?");
      if (answer === null || !answer.trim()) return;
      notes = answer;
    } else if (!window.confirm("Approve these prices and submit them to the client to sign?")) return;
    run(async () => {
      if (action === "approve") await saveDrafts();
      await apiFetch(`${base}/selection-lifecycle/`, { method: "POST", body: JSON.stringify({ phase, action, notes }) });
      return action === "approve" ? "Submitted. The invoice is raised when the client signs." : action === "reject" ? "Rejected. The client has been told why." : "Sent back to the client.";
    });
  }

  const invoice = (phase: string) => run(async () => {
    await apiFetch(`${base}/invoices/`, { method: "POST", body: JSON.stringify({ phase }) });
    return "Invoice issued.";
  });

  const unpriced = desk?.phases.reduce((n, p) => n + p.lines.filter((l) => l.unit_price == null).length, 0) || 0;

  return (
    <OfficeShell title="Pricing" subtitle="Check quantities and prices (including GST, 0 = included), then approve and submit">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select aria-label="Project" className="w-full max-w-md rounded border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
          value={projectId} disabled={busy} onChange={(e) => open(e.target.value)}>
          <option value="">Choose a project</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
        {desk && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyUnpriced} onChange={(e) => setOnlyUnpriced(e.target.checked)} />
            Only lines needing a price ({unpriced})
          </label>
        )}
      </div>
      {message && <p role="status" className="mb-4 rounded border border-stone-300 bg-white px-3 py-2 text-sm text-stone-800">{message}</p>}
      {projectId && !desk && !message && <p className="text-sm text-stone-500">Loading…</p>}
      {desk && !desk.contract_ready && <p className="mb-4 text-sm text-rose-700">Activate the client’s contract before invoicing.</p>}
      {desk && !desk.gst_ready && <p className="mb-4 text-sm text-rose-700">Set the GST rate in Settings before invoicing.</p>}

      {desk && <ColourChangeOffice projectId={projectId} />}
      {desk && <OfficeUpgradeRequests key={projectId} projectId={Number(projectId)} onDecided={() => load(projectId)} />}

      {desk?.phases.map((p) => {
        const missing = p.lines.filter((l) => (drafts[l.id]?.unit_price ?? l.unit_price ?? "") === "").length;
        const lines = onlyUnpriced ? p.lines.filter((l) => l.unit_price == null) : p.lines;
        return (
          <section key={p.phase} className="mb-6 rounded-2xl border border-stone-200 bg-white p-4 text-stone-900">
            <h2 className="font-semibold">{NAMES[p.phase] || p.phase}</h2>
            <p className="mb-3 text-xs text-stone-500">
              {p.lines.length ? NEXT[p.status] || p.status.replaceAll("_", " ") : "The client has not selected anything yet."}
              {p.invoice_number && `, invoice ${p.invoice_number}`}
            </p>
            {!!lines.length && (
              <div className="grid gap-4 pb-3 sm:grid-cols-2 xl:grid-cols-3">
                {lines.map((l) => {
                  const d = drafts[l.id] || {};
                  const qty = d.quantity ?? String(l.quantity);
                  const price = d.unit_price ?? (l.unit_price == null ? "" : String(l.unit_price));
                  // The card follows what is typed, before it is saved
                  const shown: Line = {
                    ...l, unit_price: price === "" ? null : Number(price),
                    state: price === "" ? "quote" : Number(price) > 0 ? "upgrade" : "included",
                  };
                  const field = (key: keyof Draft, value: string, label: string) => (
                    <label className="text-xs text-stone-500">{label}
                      <input type="number" min={key === "quantity" ? "0.01" : "0"} step="0.01" value={value}
                        aria-label={`${label} for ${l.name}`} placeholder={key === "unit_price" ? "Needs price" : ""}
                        className={`${input} mt-1 block ${d[key] !== undefined ? "border-amber-500 bg-amber-50" : "border-stone-300"}`}
                        disabled={!p.editable || l.billed || busy} onChange={(e) => edit(l, key, e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && dirty && saveAll()} />
                    </label>
                  );
                  return (
                    <LineCard key={l.id} line={shown}>
                      <div className="grid grid-cols-2 gap-2">
                        {field("quantity", qty, "Quantity")}
                        {field("unit_price", price, "Unit price")}
                      </div>
                      <div className="flex items-center justify-between text-sm">
                        <strong>{price === "" ? "—" : formatMoney(Number(price) * Number(qty))}</strong>
                        {l.manual && p.editable && !l.billed && (
                          <button type="button" className="text-xs underline" disabled={busy} onClick={() => reset(l)}>Use contract price</button>
                        )}
                      </div>
                      {!!(l as any).colour_options?.length && p.editable && !l.billed && (
                        <ColourException<Desk> url={`${base}/pricing/${l.id}/colour-exception/`}
                          options={(l as any).colour_options} reason={(l as any).exception_reason} onDone={setDesk} />
                      )}
                    </LineCard>
                  );
                })}
              </div>
            )}
            {p.colour_lines.map((c) => (
              <div key={c.group} className="flex justify-between border-t border-stone-100 py-2 text-sm">
                <span>Colour: {c.colour} ({c.group}), charged once</span><span>{formatMoney(c.lump_sum)}</span>
              </div>
            ))}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-3">
              <strong>To be invoiced, incl. GST: {formatMoney(p.total)}</strong>
              <div className="flex flex-wrap items-center gap-2">
                {p.status === "submitted" && missing > 0 && <span className="text-xs text-rose-700">{missing} still need a price</span>}
                {["submitted", "awaiting_signature"].includes(p.status) && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(p.phase, "request_changes")}>Request changes</Button>
                )}
                {["submitted", "awaiting_signature"].includes(p.status) && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(p.phase, "reject")}>Reject</Button>
                )}
                {p.status === "submitted" && (
                  <Button size="sm" disabled={busy || missing > 0} onClick={() => act(p.phase, "approve")}>Approve and submit to client</Button>
                )}
                {p.needs_invoice && <Button size="sm" disabled={busy || !!dirty} onClick={() => invoice(p.phase)}>Generate invoice</Button>}
              </div>
            </div>
          </section>
        );
      })}

      {!!dirty && (
        <div className="sticky bottom-3 flex items-center justify-end gap-3 rounded-2xl border border-amber-400 bg-amber-50 p-3 text-sm text-stone-900 shadow-lg">
          <span className="mr-auto">{dirty} unsaved line{dirty === 1 ? "" : "s"}</span>
          <button type="button" className="underline" disabled={busy} onClick={() => setDrafts({})}>Discard</button>
          <Button size="sm" disabled={busy} onClick={saveAll}>{busy ? "Saving…" : "Save changes"}</Button>
        </div>
      )}
    </OfficeShell>
  );
}
