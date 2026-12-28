"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, formatMoney, mediaUrl } from "@/lib/api";
import { pickProject } from "@/lib/stages";

type Phase = {
  phase: string;
  status: string;
  signedBy: string;
  total: number;
  colours: { key: string; label: string; amount: number }[];
  products: any[];
};
const NAMES: Record<string, string> = { sof: "External selections", internal: "Internal selections" };

export default function VariationsPage() {
  const [projectId, setProjectId] = useState<number | null>(null);
  const [phases, setPhases] = useState<Phase[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const list = await apiFetch<any>("/api/client/projects/");
      const projects: any[] = Array.isArray(list) ? list : list.results || [];
      const project = pickProject(projects);
      if (!project) throw new Error("No project found.");
      setProjectId(project.id);
      const base = `/api/office/projects/${project.id}`;
      const inclusions = await apiFetch<any>(`/api/client/projects/${project.id}/inclusions/`);
      const rows = await Promise.all(["sof", "internal"].map(async (phase) => {
        const [run, variation] = await Promise.all([
          apiFetch<any>(`${base}/selection-lifecycle/?phase=${phase}`),
          apiFetch<any>(`${base}/variation/?phase=${phase}`),
        ]);
        const bd = variation.breakdown || {};
        return {
          phase,
          status: run.status,
          signedBy: run.client_signed_name || "",
          total: bd.total_incl_gst || 0,
          colours: (bd.colour_lines || []).map((c: any) => ({ key: `c${c.group}`, label: `Colour: ${c.colour} (${c.group}), charged once`, amount: c.lump_sum })),
          products: (() => {
            const found = inclusions.phases?.find((x: any) => x.phase === phase);
            return [...(found?.in_review || []), ...(found?.approved || [])];
          })(),
        };
      }));
      setPhases(rows);
    } catch (e: any) {
      setError(e.message || "Could not load your variations.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function sign(phase: string) {
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/office/projects/${projectId}/selection-lifecycle/`, {
        method: "POST",
        body: JSON.stringify({ action: "client_sign", phase, typed_name: name.trim() }),
      });
      await load();
    } catch (e: any) {
      setError(e.message || "Sign-off failed.");
    }
    setBusy(false);
  }

  const shown = phases.filter((p) => p.products.length > 0 || p.total > 0);

  return (
    <ClientLuxuryShell title="Variations" subtitle="Check the price of each product, then sign">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <Link href="/client/selections" className="text-sm font-semibold underline">Back to My Selections</Link>
        {loading && <p className="text-sm text-stone-500">Loading…</p>}
        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
        {!loading && !error && !shown.length && <p className="text-sm text-stone-500">Nothing to review yet. Products appear here once you submit them.</p>}

        {shown.map((p) => (
          <section key={p.phase} className="rounded-2xl border border-stone-200 bg-white p-5 text-stone-900 shadow-sm">
            <h2 className="font-bold">{NAMES[p.phase]}</h2>
            <ul className="mt-3 divide-y">
              {p.products.map((l) => {
                const image = l.display_image_url || l.image_url;
                const qty = Number(l.quantity);
                return (
                  <li key={l.id} className="flex items-center gap-3 py-3 text-sm">
                    {image && <img src={mediaUrl(image, 160)} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-lg object-cover" />}
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{l.name}</div>
                      <div className="text-xs text-stone-500">{[l.colour, l.location, `Qty ${qty}`].filter(Boolean).join(", ")}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      {l.state === "upgrade" ? (
                        <>
                          <div className="font-semibold">{formatMoney(l.line_total)}</div>
                          <div className="text-xs text-stone-500">{formatMoney(Number(l.unit_price))} each</div>
                        </>
                      ) : l.state === "quote" ? "To be priced" : "Included"}
                    </div>
                  </li>
                );
              })}
              {p.colours.map((c) => (
                <li key={c.key} className="flex justify-between gap-3 py-2 text-sm">
                  <span>{c.label}</span><span className="shrink-0">{formatMoney(c.amount)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between border-t pt-3 font-bold">
              <span>Upgrade total including GST</span><span>{formatMoney(p.total)}</span>
            </div>
            {p.status === "awaiting_signature" ? (
              <div className="mt-4">
                <input aria-label="Full legal name" placeholder="Full legal name" value={name} onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm" />
                <button type="button" disabled={busy || !name.trim()} onClick={() => sign(p.phase)}
                  className="mt-3 w-full rounded-xl bg-stone-900 py-2.5 text-sm font-bold text-white disabled:opacity-40">
                  Sign and accept
                </button>
              </div>
            ) : p.total > 0 && (
              <p className="mt-3 text-sm text-stone-500">
                {p.signedBy ? <>Signed by {p.signedBy}. Your invoice appears under <Link className="underline" href="/client/payments">Payments</Link>.</>
                  : "The office is still reviewing this. You can sign once it is sent to you."}
              </p>
            )}
          </section>
        ))}
      </div>
    </ClientLuxuryShell>
  );
}
