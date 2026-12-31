"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/primitives";
import { ProjectScopePicker } from "./ProjectScopePicker";

type Product = { id: number; name: string; project_ids?: number[] };
type Pkg = { code: string; name: string };

/** Actions applied to every ticked product. Failed ones stay ticked. */
export function ProductBulkBar({ selected, shownIds, setIds, onDone }: {
  selected: Product[]; shownIds: number[]; setIds: (ids: number[]) => void; onDone: () => unknown;
}) {
  const [projects, setProjects] = useState<number[]>([]);
  const [packages, setPackages] = useState<Pkg[]>([]);
  const [codes, setCodes] = useState<string[]>([]);
  const [rule, setRule] = useState("included");
  const [rulePrice, setRulePrice] = useState("");
  const [reason, setReason] = useState("");
  const [state, setState] = useState("included");
  const [price, setPrice] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const first = selected[0]?.id;

  useEffect(() => {
    if (!first || packages.length) return;
    apiFetch<{ packages: Pkg[] }>(`/api/office/catalogue/products/${first}/packages/`)
      .then((d) => setPackages(d.packages)).catch(() => {});
  }, [first, packages.length]);

  const run = async (label: string, call: (p: Product) => Promise<unknown>) => {
    if (!window.confirm(`${label}: ${selected.length} product(s)?`)) return;
    setBusy(true);
    const failed: number[] = [];
    for (const p of selected) {
      try { await call(p); } catch { failed.push(p.id); }
    }
    setIds(failed);
    setMessage(failed.length ? `${failed.length} failed and are still ticked.` : "Done.");
    await onDone();
    setBusy(false);
  };
  const patch = (p: Product, body: object) =>
    apiFetch(`/api/supervisor/catalog-products/${p.id}/`, { method: "PATCH", body: JSON.stringify(body) });
  const assign = (add: boolean) => run(add ? "Assign to projects" : "Remove from projects", (p) => {
    const next = new Set(p.project_ids || []);
    projects.forEach((id) => (add ? next.add(id) : next.delete(id)));
    return patch(p, { project_ids: Array.from(next) });
  });

  const applyException = async () => {
    if (!window.confirm(`Project exception (${rule}): ${selected.length} product(s), ${projects.length} project(s)?`)) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ projects: number; skipped: string[] }>("/api/office/catalogue/project-exceptions/", {
        method: "POST",
        body: JSON.stringify({ project_ids: projects, product_ids: selected.map((p) => p.id), override: rule, price: rulePrice, reason }),
      });
      setMessage(`Applied to ${r.projects} project(s).${r.skipped.length ? ` No active contract: ${r.skipped.join(", ")}.` : ""}`);
      await onDone();
    } catch (e: any) {
      setMessage(e?.message || "That did not save.");
    }
    setBusy(false);
  };

  return (
    <div className="mb-4 rounded-2xl border border-stone-200 bg-white p-3 text-sm text-stone-900">
      <div className="flex flex-wrap items-center gap-2">
        <b>{selected.length} selected</b>
        <Button size="sm" variant="ghost" onClick={() => setIds(shownIds)}>Select all shown ({shownIds.length})</Button>
        {selected.length > 0 && <Button size="sm" variant="ghost" onClick={() => setIds([])}>Clear</Button>}
        {message && <span role="status">{message}</span>}
      </div>
      {selected.length > 0 && (
        <fieldset disabled={busy} className="mt-2 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => run("Show in marketplace", (p) => patch(p, { is_active: true }))}>Show</Button>
            <Button size="sm" variant="ghost" onClick={() => run("Hide from marketplace", (p) => patch(p, { is_active: false }))}>Hide</Button>
            {packages.map((p) => (
              <label key={p.code} className="flex items-center gap-1">
                <input type="checkbox" checked={codes.includes(p.code)}
                  onChange={(e) => setCodes(e.target.checked ? [...codes, p.code] : codes.filter((c) => c !== p.code))} />
                {p.name}
              </label>
            ))}
            <select aria-label="Inclusion" className="rounded border px-2 py-1" value={state} onChange={(e) => setState(e.target.value)}>
              <option value="included">Included</option>
              <option value="upgrade">Upgrade</option>
              <option value="unavailable">Unavailable</option>
            </select>
            {state === "upgrade" && (
              <input aria-label="Upgrade price incl. GST" placeholder="Price incl. GST" inputMode="decimal"
                className="w-32 rounded border px-2 py-1" value={price} onChange={(e) => setPrice(e.target.value)} />
            )}
            <Button size="sm" disabled={!codes.length || (state === "upgrade" && !(Number(price) > 0))}
              onClick={() => run(`Set ${codes.join(", ")} to ${state}`, (p) =>
                apiFetch(`/api/office/catalogue/products/${p.id}/packages/`, {
                  method: "PUT",
                  body: JSON.stringify({ packages: Object.fromEntries(codes.map((c) => [c, { state, price: state === "upgrade" ? Number(price) : null }])) }),
                }))}>Apply to packages</Button>
          </div>
          <details>
            <summary className="cursor-pointer">Client projects: assign or make an exception</summary>
            <ProjectScopePicker value={projects} onChange={setProjects} label="Projects" />
            <div className="mt-2 flex gap-2">
              <Button size="sm" disabled={!projects.length} onClick={() => assign(true)}>Assign</Button>
              <Button size="sm" variant="ghost" disabled={!projects.length} onClick={() => assign(false)}>Remove</Button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-2">
              <b>Project exception</b>
              <select aria-label="Exception rule" className="rounded border px-2 py-1" value={rule} onChange={(e) => setRule(e.target.value)}>
                <option value="included">Included</option>
                <option value="upgrade">Upgrade at price</option>
                <option value="unavailable">Unavailable</option>
                <option value="reset">Remove exception</option>
              </select>
              {rule === "upgrade" && (
                <input aria-label="Exception price incl. GST" placeholder="Price incl. GST" inputMode="decimal"
                  className="w-32 rounded border px-2 py-1" value={rulePrice} onChange={(e) => setRulePrice(e.target.value)} />
              )}
              {rule !== "reset" && (
                <input aria-label="Reason" placeholder="Reason (required)" className="w-56 rounded border px-2 py-1"
                  value={reason} onChange={(e) => setReason(e.target.value)} />
              )}
              <Button size="sm" onClick={applyException}
                disabled={!projects.length || (rule !== "reset" && !reason.trim()) || (rule === "upgrade" && !(Number(rulePrice) > 0))}>
                Apply exception
              </Button>
            </div>
          </details>
        </fieldset>
      )}
    </div>
  );
}
