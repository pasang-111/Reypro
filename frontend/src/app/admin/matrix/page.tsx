"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiBlob, apiFetch, saveBlob, formatMoney } from "@/lib/api";

type State = "unset" | "included" | "upgrade" | "unavailable";
type Cell = { state: State; upgrade_price_inc_gst: number | null; row_id: number | null };
type Pkg = { id: number; code: string; name: string };
type Row = {
  target_type: "product" | "variant" | "colour";
  target_id: number;
  product_id?: number;
  colour_finish_id?: number | null;
  colour?: string;
  name?: string;
  sku?: string;
  phase?: string;
  group?: string;
  packages: Record<string, Cell>;
  group_packages?: Record<string, Cell>;
};
type Data = { packages: Pkg[]; products: Row[]; variants: Row[]; colours: Row[] };
type Save = (row: Row, state: State, price?: number) => void;

const TONE: Record<State, string> = {
  unset: "border-stone-300 bg-white text-stone-600",
  included: "border-emerald-300 bg-emerald-50 text-emerald-900",
  upgrade: "border-amber-300 bg-amber-50 text-amber-900",
  unavailable: "border-rose-300 bg-rose-50 text-rose-900",
};

/** What is stored for this row in this package ("unset" when nothing is). */
const read = (row: Row | undefined, code: string): Cell => {
  const c = row?.packages?.[code];
  return c?.row_id ? c : { state: "unset", upgrade_price_inc_gst: null, row_id: null };
};

function Control({ row, code, label, blank, busy, save }: {
  row: Row; code: string; label: string; blank: string; busy: boolean; save: Save;
}) {
  const cell = read(row, code);
  return (
    <div className="flex items-center gap-2">
      <select aria-label={`${label} status`} disabled={busy} value={cell.state}
        onChange={(e) => save(row, e.target.value as State, cell.upgrade_price_inc_gst ?? 0)}
        className={`w-40 rounded-lg border px-2 py-1.5 text-sm ${TONE[cell.state]}`}>
        <option value="unset">{blank}</option>
        <option value="included">Included</option>
        <option value="upgrade">Upgrade</option>
        <option value="unavailable">Not offered</option>
      </select>
      {cell.state === "upgrade" && (
        <label className="flex items-center gap-1 text-sm text-stone-700">
          $
          <input key={cell.upgrade_price_inc_gst ?? 0} aria-label={`${label} upgrade price`} type="number" min="0" step="0.01"
            defaultValue={cell.upgrade_price_inc_gst ?? 0} disabled={busy}
            onBlur={(e) => {
              const v = Number(e.target.value);
              if (e.target.value !== "" && v >= 0 && v !== cell.upgrade_price_inc_gst) save(row, "upgrade", v);
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className="w-24 rounded-lg border border-amber-300 bg-white px-2 py-1" />
        </label>
      )}
    </div>
  );
}

/** Same rules as the server, so the office sees what the client will see. */
function clientSees(product: Row, variant: Row | undefined, colour: Row | undefined, code: string) {
  const own = read(variant, code);
  const model = own.state !== "unset" ? own : read(product, code);
  const sof = (product.phase || "").startsWith("sof");
  let extra = colour ? read(colour, code) : undefined;
  if (extra?.state === "unset" && colour?.group_packages?.[code]?.row_id) extra = colour.group_packages[code];
  if (!sof && (model.state === "unset" || model.state === "unavailable" || extra?.state === "unavailable")) {
    return { text: "Unavailable", tone: TONE.unavailable };
  }
  const item = model.state === "upgrade" ? model.upgrade_price_inc_gst || 0 : 0;
  const lump = extra?.state === "upgrade" ? extra.upgrade_price_inc_gst || 0 : 0;
  const parts = [item && `${formatMoney(item)} item`, lump && `${formatMoney(lump)} colour`].filter(Boolean);
  return parts.length
    ? { text: `Upgrade: ${parts.join(" + ")}`, tone: TONE.upgrade }
    : { text: "Included", tone: TONE.included };
}

export default function PriceMatrixPage() {
  const [data, setData] = useState<Data | null>(null);
  const [code, setCode] = useState("");
  const [view, setView] = useState<"products" | "colours">("products");
  const [search, setSearch] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [copyFrom, setCopyFrom] = useState("");
  const [percent, setPercent] = useState("0");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await apiFetch<Data>("/api/office/matrix/");
      setData(d);
      setCode((c) => c || d.packages[0]?.code || "");
    } catch (e: any) {
      setMessage(e.message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const pkg = data?.packages.find((p) => p.code === code);

  async function send(rows: Row[], state: State, price?: number, done = "Saved.") {
    if (!pkg) return;
    setBusy(true);
    setMessage("");
    try {
      await apiFetch("/api/office/matrix/", {
        method: "PATCH",
        body: JSON.stringify({
          rows: rows.map((r) => ({
            target_type: r.target_type, target_id: r.target_id, package_id: pkg.id, state,
            upgrade_price_inc_gst: state === "upgrade" ? price ?? 0 : null,
          })),
        }),
      });
      setMessage(done);
    } catch (e: any) {
      setMessage(e.message);
    }
    await load();
    setBusy(false);
  }
  const save: Save = (row, state, price) => send([row], state, price);

  async function copyPackage() {
    const from = data?.packages.find((p) => String(p.id) === copyFrom);
    if (!from || !pkg) return;
    if (!window.confirm(`Copy settings from ${from.name} into the blank cells of ${pkg.name}?`)) return;
    setBusy(true);
    try {
      await apiFetch("/api/office/matrix/copy-package/", {
        method: "POST",
        body: JSON.stringify({ from_package: from.id, to_package: pkg.id, percent, overwrite: false }),
      });
      setMessage(`Copied from ${from.name}.`);
    } catch (e: any) {
      setMessage(e.message);
    }
    await load();
    setBusy(false);
  }

  async function downloadTemplate() {
    const { blob, filename } = await apiBlob("/api/office/matrix/import/");
    saveBlob(blob, filename || "price_matrix_template.csv");
  }

  const q = search.trim().toLowerCase();
  const source = (view === "products" ? data?.products : data?.colours) || [];
  const rows = source.filter((r) =>
    (!q || [r.name, r.sku, r.group].some((v) => (v || "").toLowerCase().includes(q))) &&
    (!onlyMissing || read(r, code).state === "unset"));
  const colourById = new Map((data?.colours || []).map((c) => [c.target_id, c]));
  const field = "rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-900";

  return (
    <OfficeShell title="Price matrix" subtitle="Choose a package, then set what is included, what is an upgrade and what it costs (including GST)">
      <div className="mb-4 flex flex-wrap items-center gap-2" role="tablist" aria-label="Package">
        {data?.packages.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={p.code === code} onClick={() => setCode(p.code)}
            className={`rounded-full border px-4 py-2 text-sm font-semibold ${p.code === code ? "border-stone-900 bg-stone-900 text-white" : "border-stone-300 bg-white text-stone-700"}`}>
            {p.name}
          </button>
        ))}
        {data && !data.packages.length && <Link className="text-sm underline" href="/admin/packages">Create a package first</Link>}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white p-3">
        {(["products", "colours"] as const).map((v) => (
          <button key={v} type="button" onClick={() => setView(v)}
            className={`text-sm capitalize ${view === v ? "font-bold text-stone-900 underline" : "text-stone-500"}`}>{v}</button>
        ))}
        <input aria-label="Search" placeholder="Search name or SKU" value={search} onChange={(e) => setSearch(e.target.value)} className={field} />
        <label className="flex items-center gap-1 text-sm text-stone-700">
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Not set only
        </label>
        <button type="button" disabled={busy || !rows.length} className={field}
          onClick={() => window.confirm(`Mark ${rows.length} shown ${view} as Included in ${pkg?.name}?`) && send(rows, "included", 0, "Updated.")}>
          Include all {rows.length} shown
        </button>
        <span className="mx-1 text-stone-300">|</span>
        <select aria-label="Copy from package" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} className={field}>
          <option value="">Copy from…</option>
          {data?.packages.filter((p) => p.code !== code).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <label className="flex items-center gap-1 text-sm text-stone-700">
          Adjust prices % <input type="number" value={percent} onChange={(e) => setPercent(e.target.value)} className={`${field} w-20`} />
        </label>
        <button type="button" disabled={busy || !copyFrom} onClick={copyPackage} className={field}>Copy</button>
        <button type="button" onClick={downloadTemplate} className="text-sm underline">CSV template</button>
      </div>

      {message && <p role="status" className="mb-3 rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-800">{message}</p>}
      {!data && <p className="text-sm text-stone-500">Loading…</p>}
      {view === "colours" && data && (
        <p className="mb-3 text-sm text-stone-600">A colour price is charged once per colour group and applies to every product in that colour.</p>
      )}

      <div className="space-y-2">
        {rows.map((row) => {
          const variants = view === "products" ? data!.variants.filter((v) => v.product_id === row.target_id) : [];
          return (
            <div key={row.target_id} className="rounded-xl border border-stone-200 bg-white p-3 text-stone-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-medium">{row.name}</div>
                  <div className="text-xs text-stone-500">{[row.group, row.sku].filter(Boolean).join(" · ")}</div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Control row={row} code={code} label={row.name || ""} busy={busy} save={save}
                    blank={view === "products" ? "Not set" : "No extra charge"} />
                  {!!variants.length && (
                    <button type="button" aria-expanded={open === row.target_id} className="text-sm underline"
                      onClick={() => setOpen(open === row.target_id ? null : row.target_id)}>
                      Colours ({variants.length})
                    </button>
                  )}
                </div>
              </div>

              {open === row.target_id && !!variants.length && (
                <div className="mt-3 overflow-x-auto border-t border-stone-100 pt-2">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs text-stone-500">
                      <tr><th className="py-1">Colour</th><th>This product in this colour</th><th>Colour charge (all products)</th><th>Client sees</th></tr>
                    </thead>
                    <tbody>
                      {variants.map((v) => {
                        const colour = v.colour_finish_id ? colourById.get(v.colour_finish_id) : undefined;
                        const result = clientSees(row, v, colour, code);
                        return (
                          <tr key={v.target_id} className="border-t border-stone-100">
                            <td className="py-2 pr-3 font-medium">{v.colour || "Standard"}</td>
                            <td className="pr-3"><Control row={v} code={code} label={`${row.name} ${v.colour}`} blank="Same as product" busy={busy} save={save} /></td>
                            <td className="pr-3">{colour ? <Control row={colour} code={code} label={`${v.colour} colour`} blank="No extra charge" busy={busy} save={save} /> : "—"}</td>
                            <td><span className={`inline-block rounded-full border px-2 py-0.5 text-xs ${result.tone}`}>{result.text}</span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
        {data && !rows.length && <p className="py-8 text-center text-sm text-stone-500">Nothing to show.</p>}
      </div>
    </OfficeShell>
  );
}
