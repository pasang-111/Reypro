"use client";

import { useEffect, useState } from "react";
import { apiFetch, unwrap, apiFetchAll } from "@/lib/api";

const box = "mb-4 flex flex-wrap items-center gap-2 rounded-xl border bg-white p-3 text-sm";
const input = "rounded border px-2 py-1";
const btn = "rounded bg-stone-900 px-3 py-1.5 text-white disabled:opacity-40";

export function BulkAssign({ projects, packages, onDone }: { projects: any[]; packages: any[]; onDone: () => void }) {
  const [ids, setIds] = useState<number[]>([]);
  const [pkg, setPkg] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  async function run() {
    if (!window.confirm(`Activate this package on ${ids.length} projects? Existing contracts are superseded.`)) return;
    setBusy(true);
    try {
      const r: any = await apiFetch("/api/office/contracts/bulk-assign/", { method: "POST", body: JSON.stringify({ project_ids: ids, package_id: Number(pkg) }) });
      const failed = r.results.filter((x: any) => x.result === "error").map((x: any) => `#${x.project}: ${x.detail}`);
      setMsg([`${r.changed} assigned, ${r.unchanged} unchanged, ${r.errors} failed.`, ...failed].join(" "));
      setIds([]);
      onDone();
    } catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  }
  return (
    <div className={box}>
      <b className="w-full">Assign one package to many projects</b>
      <div className="max-h-48 w-full overflow-auto rounded border p-2">
        <label className="block font-semibold">
          <input type="checkbox" checked={!!projects.length && ids.length === projects.length}
            onChange={(e) => setIds(e.target.checked ? projects.map((p) => p.id) : [])} /> Select all
        </label>
        {projects.map((p) => (
          <label key={p.id} className="block">
            <input type="checkbox" checked={ids.includes(p.id)}
              onChange={(e) => setIds((s) => (e.target.checked ? [...s, p.id] : s.filter((i) => i !== p.id)))} /> #{p.id} {p.title} {p.client_name}
          </label>
        ))}
      </div>
      <select aria-label="Package" className={input} value={pkg} onChange={(e) => setPkg(e.target.value)}>
        <option value="">Choose package</option>
        {packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <button type="button" className={btn} disabled={busy || !pkg || !ids.length} onClick={run}>Assign to {ids.length} projects</button>
      <span role="status">{msg}</span>
    </div>
  );
}

export function QuickProduct({ onDone }: { onDone: () => void }) {
  const [cats, setCats] = useState<any[]>([]);
  const [pkgs, setPkgs] = useState<any[]>([]);
  const [f, setF] = useState({ name: "", sku: "", cat: "" });
  const [cells, setCells] = useState<Record<string, { state: string; price?: string }>>({});
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    apiFetch("/api/supervisor/selection-categories/").then((d) => setCats(unwrap(d))).catch((e) => setMsg(e.message));
    apiFetchAll("/api/office/packages/").then((d) => setPkgs(unwrap(d))).catch((e) => setMsg(e.message));
  }, []);
  async function create() {
    const c = cats.find((x) => String(x.id) === f.cat);
    setBusy(true);
    try {
      await apiFetch("/api/office/catalogue/quick-product/", { method: "POST", body: JSON.stringify({
        name: f.name, sku: f.sku, selection_category: c.id, phase: c.phase, brand: c.brand, packages: cells,
      }) });
      setMsg(`${f.name} created.`);
      setF({ ...f, name: "", sku: "" });
      onDone();
    } catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  }
  return (
    <div className={box}>
      <b className="w-full">Quick-create product</b>
      <input aria-label="Name" placeholder="Name" className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input aria-label="SKU" placeholder="SKU" className={input} value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} />
      <select aria-label="Category" className={input} value={f.cat} onChange={(e) => setF({ ...f, cat: e.target.value })}>
        <option value="">Category</option>
        {cats.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
      {pkgs.map((p) => (
        <span key={p.id} className="flex items-center gap-1">
          {p.name}
          <select aria-label={`${p.name} availability`} className={input} value={cells[p.code]?.state || "unavailable"}
            onChange={(e) => setCells({ ...cells, [p.code]: { ...cells[p.code], state: e.target.value } })}>
            <option value="unavailable">Unavailable</option><option value="included">Included</option><option value="upgrade">Upgrade</option>
          </select>
          {cells[p.code]?.state === "upgrade" && (
            <input aria-label={`${p.name} price`} type="number" min="0" placeholder="Price" className={`${input} w-24`}
              onChange={(e) => setCells({ ...cells, [p.code]: { state: "upgrade", price: e.target.value } })} />
          )}
        </span>
      ))}
      <button type="button" className={btn} disabled={busy || !f.name.trim() || !f.cat} onClick={create}>Create product</button>
      <span role="status">{msg}</span>
    </div>
  );
}
