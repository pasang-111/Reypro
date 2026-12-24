"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, formatMoney } from "@/lib/api";
import { pickProject } from "@/lib/stages";

type Phase = {
  phase: string;
  status: string;
  signedBy: string;
  total: number;
  lines: { key: string; label: string; amount: number }[];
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
          lines: [
            ...(bd.colour_lines || []).map((c: any) => ({ key: `c${c.group}`, label: `${c.group}: ${c.colour}`, amount: c.lump_sum })),
            ...(bd.model_lines || []).filter((m: any) => m.total > 0)
              .map((m: any) => ({ key: `m${m.id}`, label: `${m.name} × ${m.quantity}`, amount: m.total })),
          ],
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

  const shown = phases.filter((p) => p.total > 0);

  return (
    <ClientLuxuryShell title="Variations" subtitle="Review and sign your upgrade charges">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <Link href="/client/selections" className="text-sm font-semibold underline">Back to My Selections</Link>
        {loading && <p className="text-sm text-stone-500">Loading…</p>}
        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
        {!loading && !error && !shown.length && <p className="text-sm text-stone-500">You have no upgrade charges.</p>}

        {shown.map((p) => (
          <section key={p.phase} className="rounded-2xl border border-stone-200 bg-white p-5 text-stone-900 shadow-sm">
            <h2 className="font-bold">{NAMES[p.phase]}</h2>
            <ul className="mt-3 divide-y">
              {p.lines.map((l) => (
                <li key={l.key} className="flex justify-between gap-3 py-2 text-sm">
                  <span>{l.label}</span><span className="shrink-0">{formatMoney(l.amount)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between border-t pt-3 font-bold">
              <span>Total including GST</span><span>{formatMoney(p.total)}</span>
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
            ) : (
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
