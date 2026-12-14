"use client";

import { useEffect, useState } from "react";
import { OfficePage, Card } from "@/components/office/OfficePage";
import { apiFetch } from "@/lib/api";

type Brand = { id: number; name: string };

export default function SettingsPage() {
  const [brands, setBrands] = useState<Brand[]>([]);
  const [brandId, setBrandId] = useState("");
  const [gst, setGst] = useState("10");
  const [currency, setCurrency] = useState("AUD");
  const [companyName, setCompanyName] = useState("");
  const [abn, setAbn] = useState("");
  const [address, setAddress] = useState("");
  const [prefix, setPrefix] = useState("INV");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);

  // Load companies
  useEffect(() => {
    apiFetch<any>("/api/supervisor/brands/")
      .then((d) => {
        const list = Array.isArray(d) ? d : d.results || [];
        setBrands(list);
        if (list.length) {
          setBrandId(String(list[0].id));
          setCompanyName(list[0].name || "");
        }
      })
      .catch(() => {});
  }, []);

  // Load settings when company changes
  useEffect(() => {
    if (!brandId) return;
    apiFetch<any>(`/api/office/settings/?brand=${brandId}`)
      .then((d) => {
        const s = d?.results
          ? Object.fromEntries(d.results.map((r: any) => [r.key, r.value]))
          : d || {};
        if (s.gst_rate != null) setGst(String(s.gst_rate));
        if (s.currency) setCurrency(s.currency);
        if (s.company_name) setCompanyName(s.company_name);
        if (s.company_abn) setAbn(s.company_abn);
        if (s.company_address) setAddress(s.company_address);
        if (s.invoice_prefix) setPrefix(s.invoice_prefix);
      })
      .catch(() => {});
  }, [brandId]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg("");
    setErr("");
    try {
      await apiFetch("/api/office/settings/", {
        method: "PATCH",
        body: JSON.stringify({
          brand: Number(brandId) || undefined,
          brand_id: Number(brandId) || undefined,
          gst_rate: Number(gst),
          currency,
          company_name: companyName,
          company_abn: abn,
          company_address: address,
          invoice_prefix: prefix,
        }),
      });
      setMsg("Saved.");
    } catch (e: any) {
      setErr(e?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <OfficePage title="Settings" subtitle="Company, GST and currency">
      {err && (
        <div className="mb-4 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
          {err}
        </div>
      )}
      {msg && (
        <div className="mb-4 rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
          {msg}
        </div>
      )}

      <Card>
        <form onSubmit={save} className="space-y-5 max-w-lg">
          {/* Company dropdown */}
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1">
              Company
            </label>
            <select
              className="w-full border border-stone-300 rounded-lg px-3 py-2"
              value={brandId}
              onChange={(e) => {
                setBrandId(e.target.value);
                const b = brands.find((x) => String(x.id) === e.target.value);
                if (b) setCompanyName(b.name);
              }}
            >
              {brands.length === 0 && <option value="">No companies</option>}
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          {/* Company name */}
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1">
              Company name
            </label>
            <input
              className="w-full border border-stone-300 rounded-lg px-3 py-2"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
            />
          </div>

          {/* ABN */}
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1">
              ABN
            </label>
            <input
              className="w-full border border-stone-300 rounded-lg px-3 py-2"
              value={abn}
              onChange={(e) => setAbn(e.target.value)}
              placeholder="12 345 678 901"
            />
          </div>

          {/* Address */}
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1">
              Address
            </label>
            <textarea
              className="w-full border border-stone-300 rounded-lg px-3 py-2"
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>

          {/* GST */}
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1">
              GST rate (%)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              className="w-full border border-stone-300 rounded-lg px-3 py-2"
              value={gst}
              onChange={(e) => setGst(e.target.value)}
              required
            />
          </div>

          {/* Currency */}
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1">
              Currency
            </label>
            <select
              className="w-full border border-stone-300 rounded-lg px-3 py-2"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              <option value="AUD">AUD</option>
              <option value="NZD">NZD</option>
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
              <option value="EUR">EUR</option>
            </select>
          </div>

          {/* Invoice prefix */}
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1">
              Invoice prefix
            </label>
            <input
              className="w-full border border-stone-300 rounded-lg px-3 py-2"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
            />
          </div>

          <button
            type="submit"
            disabled={saving || !brandId}
            className="rounded-lg bg-stone-900 text-white px-6 py-2.5 text-sm font-medium disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </form>
      </Card>
    </OfficePage>
  );
}