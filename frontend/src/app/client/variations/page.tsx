"use client";

import { ColourChangeClient } from "@/components/client/ColourChangeClient";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, formatMoney } from "@/lib/api";
import { getActiveProjectId, pickProject } from "@/lib/stages";
import { Button } from "@/components/ui/primitives";
import { WorkflowStepper } from "@/components/selections/WorkflowStepper";
import { LineCard, type SelectionLine } from "@/components/selections/LineCard";

type Run = { skip_invoice?: boolean; due: number; lines: SelectionLine[]; invoice_id: number | null; phase: string; status: string; has_upgrades: boolean; client_signed_name: string; office_notes: string };
type Breakdown = {
  total_incl_gst: number;
  model_lines: { name: string; location?: string; quantity: number; total: number }[];
  colour_lines: { group: string; colour: string; lump_sum: number }[];
};
type Phase = Run & { breakdown: Breakdown };

const NAMES: Record<string, string> = { sof: "External selections", internal: "Internal selections" };
const STATUS: Record<string, string> = {
  draft: "You are still choosing.",
  submitted: "We are pricing your selections.",
  changes_required: "We asked for changes. Update your selections and submit again.",
  awaiting_signature: "Check the items below, then sign to approve. Your invoice is raised as soon as you sign.",
  approved: "Signed. Your invoice is being prepared.",
  awaiting_payment: "Invoiced. Waiting for your payment.",
  partially_paid: "Part paid.",
  ready_to_order: "Approved and ready to order.",
  cancelled: "Rejected. Choose your products again and resubmit.",
};

export default function VariationsPage() {
  const [projectId, setProjectId] = useState<number | null>(null);
  const [phases, setPhases] = useState<Phase[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const projects = await apiFetch<any>("/api/client/projects/");
      const pinned = getActiveProjectId();
      const project = pickProject(projects);
      const pid: number | undefined = project?.id ?? pinned ?? undefined;
      if (!pid) return setPhases([]);
      setProjectId(pid);
      const base = `/api/office/projects/${pid}`;
      const rows = await Promise.all(["sof", "internal"].map(async (key) => {
        const [run, v] = await Promise.all([
          apiFetch<Run>(`${base}/selection-lifecycle/?phase=${key}`),
          apiFetch<{ breakdown: Breakdown }>(`${base}/variation/?phase=${key}`),
        ]);
        return { ...run, breakdown: v.breakdown };
      }));
      setPhases(rows);
    } catch (e: any) {
      setError(e?.message || "Could not load your variations.");
      setPhases((p) => p ?? []);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function sign(phase: string) {
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/office/projects/${projectId}/selection-lifecycle/`, {
        method: "POST", body: JSON.stringify({ phase, action: "client_sign", typed_name: names[phase] }),
      });
      await load();
    } catch (e: any) {
      setError(e?.message || "Your signature was not saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const shown = (phases || []).filter((p) => p.status !== "draft" || p.breakdown?.total_incl_gst > 0);

  return (
    <ClientLuxuryShell>
      <h1 className="mb-6 font-display text-2xl font-semibold">Variations</h1>
      {error && <p role="alert" className="mb-4 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      {!phases && <p className="text-sm text-stone-500">Loading…</p>}
      {phases && !shown.length && !error && (
        <p className="text-sm text-stone-500">Nothing to review yet. Priced upgrades appear here after you submit your selections.</p>
      )}
      {projectId && <ColourChangeClient projectId={projectId} onSigned={load} />}
      {shown.map((p) => (
        <section key={p.phase} className="mb-6 rounded-2xl border border-stone-200 bg-white p-4 text-stone-900">
          <h2 className="font-semibold">{NAMES[p.phase] || p.phase}</h2>
          <WorkflowStepper status={p.status} noPayment={p.skip_invoice} />
          <p className="mb-3 text-sm text-stone-600">{STATUS[p.status] || p.status.replaceAll("_", " ")}</p>
          {p.office_notes && <p className="mb-3 text-sm text-stone-600">Note from our team: {p.office_notes}</p>}
          <div className="mb-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {p.lines.map((l) => {
              const hidden = ["draft", "submitted", "changes_required"].includes(p.status);
              return (
                <LineCard key={l.id} line={l} hidePrice={hidden}>
                  <p className="flex justify-between text-sm">
                    <span className="text-stone-500">Qty {l.quantity}</span>
                    {!hidden && l.unit_price != null && <strong>{formatMoney(l.unit_price * l.quantity)}</strong>}
                  </p>
                </LineCard>
              );
            })}
          </div>
          {p.status !== "submitted" && p.breakdown.colour_lines.filter((c) => c.lump_sum > 0).map((c) => (
            <p key={c.group} className="flex justify-between gap-3 border-t border-stone-100 py-2 text-sm">
              <span>Colour: {c.colour} ({c.group}), charged once</span>
              <span>{formatMoney(c.lump_sum)}</span>
            </p>
          ))}
          {p.status !== "submitted" && (
            <p className="border-t border-stone-200 pt-3 font-semibold">
              {p.status === "awaiting_signature"
                ? p.due > 0
                  ? `To be invoiced when you sign, incl. GST: ${formatMoney(p.due)}`
                  : `Nothing extra to pay. Balance: ${formatMoney(0)}`
                : p.breakdown.total_incl_gst > 0
                  ? `Upgrade total incl. GST: ${formatMoney(p.breakdown.total_incl_gst)}`
                  : `Everything is included. Balance: ${formatMoney(0)}`}
            </p>
          )}
          {p.status === "awaiting_signature" && (
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="text-sm">Type your full name to sign
                <input className="mt-1 block w-72 max-w-full rounded-lg border border-stone-300 px-3 py-2"
                  value={names[p.phase] || ""} onChange={(e) => setNames({ ...names, [p.phase]: e.target.value })} />
              </label>
              <Button disabled={busy || !names[p.phase]?.trim()} onClick={() => sign(p.phase)}>Sign and approve</Button>
            </div>
          )}
          {p.client_signed_name && <p className="mt-2 text-xs text-stone-500">Signed by {p.client_signed_name}</p>}
          {p.invoice_id && (
            <Link href="/client/payments" className="mt-2 inline-block text-sm underline">View your invoice</Link>
          )}
        </section>
      ))}
    </ClientLuxuryShell>
  );
}
