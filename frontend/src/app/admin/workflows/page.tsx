"use client";

import { useEffect, useState } from "react";
import { getAccessToken } from "@/lib/auth-storage";
import Link from "next/link";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

function authHeaders(): HeadersInit {
  const token = typeof window !== "undefined" ? getAccessToken("staff") : null;
  return token
    ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
    : { "Content-Type": "application/json" };
}

type Phase = { id: number; key: string; label: string; kind: string; sort_order: number; pricing_mode: string; subphases?: { id: number; key: string; label: string }[] };
type Tpl = {
  id: number;
  name: string;
  status: string;
  version: number;
  gating_mode: string;
  progress_mode: string;
  phases: Phase[];
};

export default function WorkflowsPage() {
  const [rows, setRows] = useState<Tpl[]>([]);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<Tpl | null>(null);
  const [phaseKey, setPhaseKey] = useState("");
  const [phaseLabel, setPhaseLabel] = useState("");
  const [phaseKind, setPhaseKind] = useState("selection");
  const [phasePricing, setPhasePricing] = useState<"none" | "package_priced">("none");

  function load() {
    fetch(`${API}/api/office/workflows/?page_size=200`, { headers: authHeaders() })
      .then(async (r) => {
        if (!r.ok) throw new Error(await r.text());
        return r.json();
      })
      .then((d) => setRows(Array.isArray(d) ? d : d.results || []))
      .catch((e) => setError(String(e.message || e)));
  }

  useEffect(() => {
    load();
  }, []);

  async function createTpl(e: React.FormEvent) {
    e.preventDefault();
    const r = await fetch(`${API}/api/office/workflows/`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ name, gating_mode: "sequential", progress_mode: "weighted" }),
    });
    const d = await r.json();
    if (!r.ok) {
      setError(JSON.stringify(d));
      return;
    }
    setName("");
    load();
    setSelected(d);
  }

  async function addPhase(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const r = await fetch(`${API}/api/office/workflows/${selected.id}/add_phase/`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        key: phaseKey,
        label: phaseLabel,
        kind: phaseKind,
        pricing_mode: phaseKind === "selection" ? phasePricing : "none",
        route_slug: phaseKey,
      }),
    });
    const d = await r.json();
    if (!r.ok) {
      setError(JSON.stringify(d));
      return;
    }
    setPhaseKey("");
    setPhaseLabel("");
    // refresh selected
    const r2 = await fetch(`${API}/api/office/workflows/${selected.id}/`, { headers: authHeaders() });
    const full = await r2.json();
    setSelected(full);
    load();
  }

  async function publish(id: number) {
    const r = await fetch(`${API}/api/office/workflows/${id}/publish/`, {
      method: "POST",
      headers: authHeaders(),
    });
    const d = await r.json();
    if (!r.ok) {
      setError(d.detail || JSON.stringify(d));
      return;
    }
    load();
    setSelected(d);
  }

  return (
    <main className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Workflow templates</h1>
        <Link href="/admin/readiness" className="text-sm text-sky-700 underline">
          Readiness
        </Link>
      </div>
      <p className="text-sm text-stone-600">
        No template is pre-seeded. Create phases your business uses, publish, then apply to projects.
      </p>
      <div className="mb-4 rounded-xl border border-violet-100 bg-violet-50 px-4 py-3 text-sm text-violet-950">
        <p className="font-semibold">Brand workflows</p>
        <p className="mt-1 text-violet-900/80">
          Create a template per brand (or a global default). Include selection phases (SOF / Internal) plus
          construction phases with sub-phases for document packs and site photos after Internal is approved.
          Activating a project contract applies that brand published template automatically.
        </p>
      </div>
      {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{error}</div>}

      <form onSubmit={createTpl} className="flex gap-3 items-end bg-white border rounded-xl p-4">
        <label className="text-sm flex-1">
          Template name
          <input className="mt-1 w-full border rounded px-3 py-2" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Standard residential" />
        </label>
        <button type="submit" className="bg-stone-900 text-white rounded-lg px-4 py-2.5">
          Create draft
        </button>
      </form>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="bg-white border rounded-xl divide-y">
          {rows.length === 0 && (
            <div className="px-4 py-10 text-center text-stone-500">No templates yet.</div>
          )}
          {rows.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSelected(t)}
              className={`w-full text-left px-4 py-3 hover:bg-stone-50 ${selected?.id === t.id ? "bg-stone-50" : ""}`}
            >
              <div className="font-medium">{t.name}</div>
              <div className="text-xs text-stone-500">
                v{t.version} · {t.status} · {t.phases?.length || 0} phases · {t.gating_mode}
              </div>
            </button>
          ))}
        </div>

        <div className="bg-white border rounded-xl p-4 space-y-4">
          {!selected && <p className="text-stone-500 text-sm">Select a template to edit phases.</p>}
          {selected && (
            <>
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-semibold">{selected.name}</h2>
                  <p className="text-xs text-stone-500">
                    {selected.status} · v{selected.version}
                  </p>
                </div>
                {selected.status !== "published" && (
                  <button
                    type="button"
                    onClick={() => publish(selected.id)}
                    className="text-sm bg-emerald-700 text-white rounded-lg px-3 py-1.5"
                  >
                    Publish
                  </button>
                )}
              </div>
              <ol className="space-y-2">
                {(selected.phases || [])
                  .slice()
                  .sort((a, b) => a.sort_order - b.sort_order)
                  .map((ph, i) => (
                    <li key={ph.id} className="border rounded-lg px-3 py-2 text-sm flex gap-2">
                      <span className="text-stone-400 w-6">{i + 1}.</span>
                      <div className="flex-1">
                        <div className="font-medium">{ph.label}</div>
                        <div className="text-xs text-stone-500">
                          {ph.key} · {ph.kind}
                          {ph.kind === "selection" ? (
                            ph.pricing_mode === "package_priced" ? (
                              <span className="ml-1 text-violet-700">· Package priced</span>
                            ) : (
                              <span className="ml-1 text-sky-700">· Non-priced (specification)</span>
                            )
                          ) : null}
                        </div>
                      </div>
                    </li>
                  ))}
              </ol>
              {selected.status !== "published" && (
                <form onSubmit={addPhase} className="space-y-2 border-t pt-3">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      className="border rounded px-2 py-1.5 text-sm"
                      placeholder="key (slug)"
                      value={phaseKey}
                      onChange={(e) => setPhaseKey(e.target.value)}
                      required
                    />
                    <input
                      className="border rounded px-2 py-1.5 text-sm"
                      placeholder="Label"
                      value={phaseLabel}
                      onChange={(e) => setPhaseLabel(e.target.value)}
                      required
                    />
                  </div>
                  <select
                    className="w-full border rounded px-2 py-1.5 text-sm"
                    value={phaseKind}
                    onChange={(e) => {
                      const k = e.target.value;
                      setPhaseKind(k);
                      if (k === "selection") {
                        // SOF-style default for new selection phases
                        setPhasePricing(phaseKey === "internal" || phaseKey.includes("internal") ? "package_priced" : "none");
                      }
                    }}
                  >
                    <option value="selection">Selection</option>
                    <option value="approval">Approval</option>
                    <option value="document">Document</option>
                    <option value="milestone">Milestone</option>
                    <option value="construction">Construction</option>
                    <option value="payment">Payment</option>
                    <option value="custom">Custom</option>
                  </select>
                  {phaseKind === "selection" && (
                    <div className="rounded-lg border border-stone-200 bg-stone-50 p-3 space-y-2">
                      <label className="block text-xs font-semibold uppercase tracking-wide text-stone-500">
                        Pricing
                      </label>
                      <select
                        className="w-full border rounded px-2 py-1.5 text-sm bg-white"
                        value={phasePricing}
                        onChange={(e) => setPhasePricing(e.target.value as "none" | "package_priced")}
                      >
                        <option value="none">Non-priced specification step</option>
                        <option value="package_priced">Package priced (upgrades apply)</option>
                      </select>
                      <p className="text-xs text-stone-500 leading-relaxed">
                        {phasePricing === "none"
                          ? "Client chooses finishes only. No upgrade charges, excluded from variation totals. Use for SOF (incl. windows)."
                          : "Included / Upgrade / Unavailable badges and package prices apply. Feeds the consolidated variation."}
                      </p>
                    </div>
                  )}
                  <button type="submit" className="w-full border rounded-lg py-2 text-sm font-medium">
                    Add phase
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
