"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiBlob, apiFetch, saveBlob, peekCache, storeCache } from "@/lib/api";

type State = "included" | "upgrade" | "unavailable";
type Cell = { state: State; upgrade_price_inc_gst: number | null; row_id: number | null };
type Pkg = { id: number; code: string; name: string; theme_color: string };
type Row = {
  target_type: "product" | "variant" | "colour";
  target_id: number;
  product_name?: string;
  sku?: string;
  colour?: string;
  name?: string;
  group?: string;
  packages: Record<string, Cell>;
};

const STATE_STYLE: Record<State, string> = {
  included: "bg-emerald-100 text-emerald-800 border-emerald-200",
  upgrade: "bg-amber-100 text-amber-900 border-amber-200",
  unavailable: "bg-stone-100 text-stone-500 border-stone-200",
};
const ORDER: State[] = ["included", "upgrade", "unavailable"];
const EMPTY: Cell = { state: "unavailable", upgrade_price_inc_gst: null, row_id: null };

export default function PriceMatrixPage() {
  const [packages, setPackages] = useState<Pkg[]>([]);
  const [products, setProducts] = useState<Row[]>([]);
  const [variants, setVariants] = useState<Row[]>([]);
  const [colours, setColours] = useState<Row[]>([]);
  const [coverage, setCoverage] = useState<any>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"products" | "variants" | "colours" | "coverage">("products");
  const [savingKey, setSavingKey] = useState("");
  const [priceDraft, setPriceDraft] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [bulkPkg, setBulkPkg] = useState("");
  const [bulkState, setBulkState] = useState<State>("included");
  const [bulkPrice, setBulkPrice] = useState("");
  const [notice, setNotice] = useState("");

  const MATRIX_PATH = "/api/office/matrix/";

  const applyMatrix = (d: any) => {
    setPackages(d.packages || []);
    setProducts(d.products || []);
    setVariants(d.variants || []);
    setColours(d.colours || []);
    setCoverage(d.coverage || null);
  };

  const load = useCallback(async () => {
    // Instant paint on revisit — matrix payload is large; avoid full blank screen
    const cached = peekCache<any>(MATRIX_PATH);
    if (cached) {
      applyMatrix(cached);
      setLoading(false);
    }
    try {
      const d = await apiFetch<any>(MATRIX_PATH);
      applyMatrix(d);
      storeCache(MATRIX_PATH, "staff", d);
      setError("");
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function save(row: Row, pkg: Pkg, state: State, price: number | null) {
    const key = `${row.target_type}-${row.target_id}-${pkg.id}`;
    setSavingKey(key);
    // paint the new value first; put the old one back if the server refuses
    const put = (c: Cell) => {
      const set = row.target_type === "product" ? setProducts : row.target_type === "variant" ? setVariants : setColours;
      set((list) => list.map((r) => (r.target_id === row.target_id ? { ...r, packages: { ...r.packages, [pkg.code]: c } } : r)));
    };
    const before = row.packages[pkg.code] || { state: "unavailable" as State, upgrade_price_inc_gst: null };
    put({ ...before, state, upgrade_price_inc_gst: state === "upgrade" ? price ?? 0 : null });
    try {
      await apiFetch("/api/office/matrix/", {
        method: "PATCH",
        body: JSON.stringify({
          rows: [{
            target_type: row.target_type,
            target_id: row.target_id,
            package_id: pkg.id,
            state,
            upgrade_price_inc_gst: state === "upgrade" ? price ?? 0 : null,
          }],
        }),
      });
    } catch (e: any) {
      put(before);
      setError(e?.message || String(e));
    } finally {
      setSavingKey("");
    }
  }

  function cycle(row: Row, pkg: Pkg, cell: Cell) {
    const next = ORDER[(ORDER.indexOf(cell.state) + 1) % ORDER.length];
    save(row, pkg, next, cell.upgrade_price_inc_gst);
  }

  function commitPrice(row: Row, pkg: Pkg, cell: Cell, key: string) {
    const raw = priceDraft[key];
    if (raw === undefined) return;
    setPriceDraft((d) => { const n = { ...d }; delete n[key]; return n; });
    const v = Number(raw);
    if (raw.trim() === "" || Number.isNaN(v) || v < 0) {
      setError("Upgrade price must be a number of 0 or more.");
      return;
    }
    if (v !== (cell.upgrade_price_inc_gst ?? 0)) save(row, pkg, "upgrade", v);
  }

  async function downloadTemplate() {
    try {
      const { blob, filename } = await apiBlob("/api/office/matrix/import/");
      saveBlob(blob, filename || "price_matrix_template.csv");
    } catch (e: any) {
      setError(e?.message || String(e));
    }
  }

  const allRows = tab === "products" ? products : tab === "variants" ? variants : colours;
  const q = search.trim().toLowerCase();
  const rows = q
    ? allRows.filter((r) =>
        [r.name, r.product_name, r.colour, r.sku, r.group].some((v) => (v || "").toLowerCase().includes(q)))
    : allRows;

  /** Apply one state/price to every visible row for one package (or all packages). */
  async function applyBulk() {
    const targets = packages.filter((p) => !bulkPkg || String(p.id) === bulkPkg);
    const price = bulkState === "upgrade" ? Number(bulkPrice) : null;
    if (bulkState === "upgrade" && (bulkPrice.trim() === "" || Number.isNaN(price) || (price as number) < 0)) {
      setError("Enter the upgrade price (0 or more) to apply to all visible rows.");
      return;
    }
    if (!rows.length || !targets.length) return;
    if (!window.confirm(`Set ${rows.length} ${tab} to "${bulkState}"${price != null ? ` (+$${price})` : ""} for ${bulkPkg ? targets[0].name : "ALL packages"}?`)) return;
    setSavingKey("bulk");
    try {
      const payload = rows.flatMap((r) =>
        targets.map((pkg) => ({
          target_type: r.target_type,
          target_id: r.target_id,
          package_id: pkg.id,
          state: bulkState,
          upgrade_price_inc_gst: bulkState === "upgrade" ? price : null,
        })));
      const res = await apiFetch<any>("/api/office/matrix/", { method: "PATCH", body: JSON.stringify({ rows: payload }) });
      setNotice(`Updated ${res?.updated ?? payload.length} cells.`);
      await load();
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setSavingKey("");
    }
  }

  return (
    <OfficeShell
      title="Package price / availability matrix"
      subtitle="Per package: set products (model), variants (model per colour) and colours (one-time lump sum). A client's colour choice then decides each product's Included / Upgrade / Unavailable. Missing row = Unavailable."
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {(["products", "variants", "colours", "coverage"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-lg border px-3 py-1.5 text-sm capitalize ${tab === t ? "bg-stone-900 text-white" : "bg-white"}`}
            >
              {t}
              {t !== "coverage" && <span className="ml-1 opacity-60">({(t === "products" ? products : t === "variants" ? variants : colours).length})</span>}
            </button>
          ))}
        </div>
        <div className="flex gap-4 text-sm">
          <button type="button" onClick={downloadTemplate} className="text-sky-700 underline">Download CSV template</button>
          <Link href="/admin/colours" className="text-sky-700 underline">Colours</Link>
          <Link href="/admin/readiness" className="text-sky-700 underline">Readiness</Link>
        </div>
      </div>

      {notice && (
        <div className="mb-4 flex justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice("")}>✕</button>
        </div>
      )}

      {tab !== "coverage" && packages.length > 0 && (
        <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border bg-white p-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-stone-500">Search</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="name, SKU, colour, group"
              className="w-56 rounded border px-2 py-1" />
          </label>
          <div className="mx-2 hidden h-8 border-l sm:block" />
          <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">Bulk set {rows.length} shown</span>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-stone-500">Package</span>
            <select value={bulkPkg} onChange={(e) => setBulkPkg(e.target.value)} className="rounded border px-2 py-1">
              <option value="">All packages</option>
              {packages.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-stone-500">State</span>
            <select value={bulkState} onChange={(e) => setBulkState(e.target.value as State)} className="rounded border px-2 py-1">
              {ORDER.map((st) => <option key={st} value={st}>{st}</option>)}
            </select>
          </label>
          {bulkState === "upgrade" && (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-stone-500">{tab === "colours" ? "Lump sum" : "Upgrade"} inc GST</span>
              <input type="number" min={0} step="0.01" value={bulkPrice} onChange={(e) => setBulkPrice(e.target.value)}
                className="w-28 rounded border px-2 py-1" />
            </label>
          )}
          <button type="button" onClick={applyBulk} disabled={savingKey === "bulk" || !rows.length}
            className="rounded-lg bg-stone-900 px-3 py-1.5 text-white disabled:opacity-50">
            {savingKey === "bulk" ? "Applying…" : "Apply to shown rows"}
          </button>
        </div>
      )}

      {error && (
        <div className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} className="text-red-600">✕</button>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-sm text-stone-500">Loading matrix…</div>
      ) : !packages.length && tab !== "coverage" ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-6 py-12 text-center text-sm text-stone-600">
          No active inclusion packages. <Link href="/admin/packages" className="text-sky-700 underline">Create packages</Link> first — they become the matrix columns.
        </div>
      ) : tab === "coverage" ? (
        <div className="space-y-2 rounded-xl border bg-white p-4">
          <h2 className="font-medium">Pricing coverage gaps</h2>
          {(coverage?.packages || []).map((p: any) => (
            <div key={p.code} className="flex justify-between border-b py-2 text-sm">
              <span>{p.name} ({p.code})</span>
              <span className={p.gap_count ? "text-amber-700" : "text-emerald-700"}>{p.gap_count} gaps</span>
            </div>
          ))}
          {!(coverage?.gaps || []).length && <p className="text-sm text-stone-500">No gaps — or no catalogue rows yet.</p>}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-stone-50 text-left">
              <tr>
                <th className="sticky left-0 bg-stone-50 px-3 py-2">Item</th>
                {packages.map((p) => (
                  <th key={p.id} className="px-3 py-2">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-3 w-3 rounded-full border" style={{ background: p.theme_color }} />
                      {p.name}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.target_type}-${row.target_id}`} className="border-t">
                  <td className="sticky left-0 bg-white px-3 py-2">
                    <div className="font-medium">{tab === "variants" ? row.product_name : row.name}</div>
                    {tab === "colours" && <div className="text-[10px] uppercase text-amber-700">one-time lump sum per colour group</div>}
                    {tab === "products" && <div className="text-[10px] uppercase text-stone-400">model price (colour charged separately)</div>}
                    <div className="text-xs text-stone-500">
                      {tab === "variants" ? `${row.colour || "—"} · ${row.sku || "no SKU"}` : tab === "colours" ? row.group : ""}
                    </div>
                  </td>
                  {packages.map((p) => {
                    const cell = row.packages?.[p.code] || EMPTY;
                    const key = `${row.target_type}-${row.target_id}-${p.id}`;
                    const busy = savingKey === key;
                    return (
                      <td key={p.id} className="px-2 py-2 align-top">
                        <div className={`min-w-[9rem] rounded border px-2 py-1 ${STATE_STYLE[cell.state] || STATE_STYLE.unavailable} ${busy ? "opacity-50" : ""}`}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => cycle(row, p, cell)}
                            className="w-full text-left font-medium capitalize"
                            title="Click to cycle state"
                          >
                            {busy ? "Saving…" : cell.state}
                          </button>
                          {cell.state === "upgrade" && (
                            <label className="mt-1 flex items-center gap-1 text-xs">
                              +$
                              <input
                                type="number" min={0} step="0.01"
                                className="w-20 rounded border border-amber-300 bg-white px-1 py-0.5"
                                value={priceDraft[key] ?? String(cell.upgrade_price_inc_gst ?? 0)}
                                onChange={(e) => setPriceDraft((d) => ({ ...d, [key]: e.target.value }))}
                                onBlur={() => commitPrice(row, p, cell, key)}
                                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                              />
                              <span className="opacity-70">inc GST</span>
                            </label>
                          )}
                          {cell.state === "included" && <div className="text-xs">$0</div>}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={packages.length + 1} className="px-3 py-10 text-center text-stone-500">
                    {tab === "products" ? (
                      <>No active products yet. Add them in the <Link href="/admin/products" className="text-sky-700 underline">Product Catalogue</Link>.</>
                    ) : tab === "variants" ? (
                      <>No active product variants yet. Add them in the <Link href="/admin/products" className="text-sky-700 underline">Product Catalogue</Link>.</>
                    ) : (
                      <>No active colour finishes yet. Add them on the <Link href="/admin/colours" className="text-sky-700 underline">Colour &amp; Finish</Link> page.</>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </OfficeShell>
  );
}
