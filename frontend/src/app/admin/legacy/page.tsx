"use client";
import { useEffect, useState } from "react";
import { getAccessToken } from "@/lib/auth-storage";
const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
function h(): HeadersInit {
  const t = typeof window !== "undefined" ? getAccessToken("staff") : null;
  return t ? { Authorization: `Bearer ${t}`, "Content-Type": "application/json" } : { "Content-Type": "application/json" };
}
export default function LegacyPage() {
  const [info, setInfo] = useState<any>(null);
  const [stageMap, setStageMap] = useState<Record<string, string>>({});
  const [packageMap, setPackageMap] = useState<Record<string, string>>({});
  const [report, setReport] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch(`${API}/api/office/legacy/`, { headers: h() })
      .then(async (r) => { if (!r.ok) throw new Error(await r.text()); return r.json(); })
      .then(setInfo)
      .catch((e) => setErr(String(e.message || e)));
  }, []);

  async function run(dry_run: boolean) {
    setErr("");
    const r = await fetch(`${API}/api/office/legacy/`, {
      method: "POST", headers: h(),
      body: JSON.stringify({ stage_map: stageMap, package_map: packageMap, dry_run }),
    });
    const d = await r.json();
    if (!r.ok) { setErr(d.detail || JSON.stringify(d)); setReport(d); return; }
    setReport(d);
  }

  return (
    <main className="max-w-3xl mx-auto p-6 space-y-6">
      <h1 className="text-2xl font-semibold">Legacy Data Assistant</h1>
      <p className="text-sm text-stone-600">Maps existing rows into the new structure without inventing content. Unmapped items are listed, never guessed.</p>
      {err && <div className="text-sm text-red-700 bg-red-50 border rounded px-3 py-2">{err}</div>}
      {info && (
        <div className="space-y-4">
          <section className="bg-white border rounded-xl p-4">
            <h2 className="font-medium mb-2">Step 1 — Legacy stage keys</h2>
            {(info.step1_legacy_stage_keys || []).map((k: string) => (
              <label key={k} className="flex items-center gap-2 text-sm py-1">
                <span className="w-40 font-mono text-xs">{k}</span>
                <input className="flex-1 border rounded px-2 py-1" placeholder="map to phase key you created"
                  value={stageMap[k] || ""} onChange={(e) => setStageMap({ ...stageMap, [k]: e.target.value })} />
              </label>
            ))}
            {!(info.step1_legacy_stage_keys || []).length && <p className="text-sm text-stone-500">None found.</p>}
          </section>
          <section className="bg-white border rounded-xl p-4">
            <h2 className="font-medium mb-2">Step 2 — Legacy package strings</h2>
            {(info.step2_legacy_package_strings || []).map((k: string) => (
              <label key={k} className="flex items-center gap-2 text-sm py-1">
                <span className="w-40 font-mono text-xs">{k}</span>
                <select className="flex-1 border rounded px-2 py-1" value={packageMap[k] || ""}
                  onChange={(e) => setPackageMap({ ...packageMap, [k]: e.target.value })}>
                  <option value="">— select admin package —</option>
                  {(info.admin_packages || []).map((p: any) => (
                    <option key={p.id} value={p.code}>{p.name} ({p.code})</option>
                  ))}
                </select>
              </label>
            ))}
            {!(info.step2_legacy_package_strings || []).length && <p className="text-sm text-stone-500">None found.</p>}
          </section>
          <div className="flex gap-2">
            <button type="button" onClick={() => run(true)} className="bg-stone-900 text-white rounded-lg px-4 py-2 text-sm">Dry-run report</button>
            <button type="button" onClick={() => run(false)} className="border rounded-lg px-4 py-2 text-sm">Commit mapped drafts</button>
          </div>
        </div>
      )}
      {report && (
        <pre className="bg-stone-50 border rounded-xl p-4 text-xs overflow-auto max-h-96">{JSON.stringify(report, null, 2)}</pre>
      )}
    </main>
  );
}
