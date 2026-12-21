"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, apiFetchCached, formatMoney, peekCache, storeCache } from "@/lib/api";
import { getActiveProjectId, pickProject } from "@/lib/stages";

type Breakdown = {
  package?: string;
  colour_lines?: { group: string; colour: string; lump_sum: number }[];
  model_lines?: { id: number; name: string; quantity: number; unit: number; total: number }[];
  colour_total?: number;
  model_total?: number;
  total_incl_gst?: number;
  locked?: boolean;
  message?: string;
};

export default function ClientVariationsPage() {
  const [projectId, setProjectId] = useState<number | null>(null);
  const [bd, setBd] = useState<Breakdown | null>(null);
  const [typedName, setTypedName] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setError("");
    try {
      const pinned = getActiveProjectId();
      if (pinned) {
        const cached = peekCache<Breakdown>(`/api/office/projects/${pinned}/variation/`);
        if (cached) { setProjectId(pinned); setBd(cached); setLoading(false); }
      } else {
        setLoading(true);
      }

      const projectsP = apiFetchCached<any>("/api/client/projects/", { ttlMs: 60_000 });
      const varEarlyP = pinned
        ? apiFetch<Breakdown>(`/api/office/projects/${pinned}/variation/`).catch(() => null)
        : Promise.resolve(null);
      const [list, varEarly] = await Promise.all([projectsP, varEarlyP]);
      const project = pickProject(list);
      if (!project) {
        setError("No project found.");
        return;
      }
      setProjectId(project.id);

      if (pinned && pinned === project.id && varEarly) {
        setBd(varEarly);
        storeCache(`/api/office/projects/${project.id}/variation/`, "client", varEarly);
        return;
      }

      try {
        const data = await apiFetch<Breakdown>(`/api/office/projects/${project.id}/variation/`);
        setBd(data);
        storeCache(`/api/office/projects/${project.id}/variation/`, "client", data);
      } catch {
        // Client may not have office route — try client summary
        try {
          const sum = await apiFetch<any>(`/api/client/projects/${project.id}/selection-summary/`);
          const mapped: Breakdown = {
            model_lines: (sum?.phases || []).flatMap((ph: any) =>
              (ph.categories || []).flatMap((c: any) =>
                (c.subcategories || []).flatMap((s: any) =>
                  (s.lines || []).map((l: any) => ({
                    id: l.selection_id,
                    name: l.product,
                    quantity: l.qty,
                    unit: l.unit_price || 0,
                    total: l.line_total || 0,
                  }))
                )
              )
            ),
            total_incl_gst: sum?.total_amount,
          };
          setBd(mapped);
        } catch (e: any) {
          setError(e?.message || "Could not load variation");
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function sign() {
    if (!projectId || !typedName.trim()) return;
    setStatus("");
    setError("");
    try {
      try {
        const res = await apiFetch<any>(`/api/office/projects/${projectId}/selection-lifecycle/`, {
          method: "POST",
          body: JSON.stringify({ action: "client_sign", phase: "internal", typed_name: typedName.trim() }),
        });
        setStatus(res?.status || "signed");
      } catch {
        const res = await apiFetch<any>(`/api/office/projects/${projectId}/variation/sign/`, {
          method: "POST",
          body: JSON.stringify({ typed_name: typedName.trim() }),
        });
        setStatus(res?.status || "signed");
      }
    } catch (e: any) {
      setError(e?.message || "Sign-off failed");
    }
  }

  return (
    <ClientLuxuryShell title="Variation" subtitle="Review upgrade charges before sign-off">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <div className="flex items-center justify-between gap-3">
          <Link href="/client/selections" className="text-sm font-semibold text-sky-700 hover:underline">
            ← My Selections
          </Link>
          {bd?.package && (
            <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-stone-600">
              Package {bd.package}
            </span>
          )}
        </div>

        {loading && <p className="text-sm text-stone-500">Loading…</p>}
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        )}
        {status && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            Variation status: <strong>{status}</strong>
          </div>
        )}

        {bd && !loading && (
          <>
            {(bd.colour_lines || []).length > 0 && (
              <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
                <h2 className="text-sm font-extrabold text-stone-900">Colour upgrades</h2>
                <ul className="mt-3 divide-y">
                  {bd.colour_lines!.map((c, i) => (
                    <li key={i} className="flex justify-between py-2 text-sm">
                      <span>
                        {c.group}: <strong>{c.colour}</strong>
                      </span>
                      <span className="font-mono">{formatMoney(c.lump_sum)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-right text-sm font-bold">
                  Colour total {formatMoney(bd.colour_total || 0)}
                </p>
              </section>
            )}

            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-extrabold text-stone-900">Model upgrades</h2>
              {(bd.model_lines || []).length === 0 ? (
                <p className="mt-2 text-sm text-stone-500">No upgrade charges on package-priced selections.</p>
              ) : (
                <ul className="mt-3 divide-y">
                  {bd.model_lines!.map((m) => (
                    <li key={m.id} className="flex justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0 truncate">
                        {m.name}{" "}
                        <span className="text-stone-400">
                          × {m.quantity}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono">{formatMoney(m.total)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 flex items-center justify-between border-t pt-3">
                <span className="text-sm font-bold text-stone-600">Total incl. GST</span>
                <span className="text-lg font-extrabold text-stone-900">
                  {formatMoney(bd.total_incl_gst || 0)}
                </span>
              </div>
            </section>

            <section className="rounded-2xl border border-stone-200 bg-stone-50 p-5">
              <h2 className="text-sm font-extrabold text-stone-900">Client acknowledgement</h2>
              <p className="mt-1 text-xs text-stone-600">
                Type your full name to acknowledge these upgrade charges. Your builder will countersign next.
              </p>
              <input
                className="mt-3 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm"
                placeholder="Full legal name"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
              />
              <button
                type="button"
                onClick={sign}
                disabled={!typedName.trim()}
                className="mt-3 w-full rounded-xl bg-stone-900 py-2.5 text-sm font-bold text-white disabled:opacity-40"
              >
                Sign variation
              </button>
            </section>
          </>
        )}
      </div>
    </ClientLuxuryShell>
  );
}
