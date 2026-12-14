"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, cn, formatMoney } from "@/lib/api";
import { PHASE_LABELS, PHASE_ORDER, type SelectionPhase } from "@/lib/types";
import { STAGE_LABELS, type ProjectStageKey } from "@/lib/stages";
import { Badge, Button, EmptyState } from "@/components/ui/primitives";

type ClientDetail = {
  id: number;
  email: string;
  first_name?: string;
  last_name?: string;
  phone?: string;
  notes?: string;
  is_active?: boolean;
  brand_names?: string[];
  project_count?: number;
};

type ProjectSummary = {
  id: number;
  title: string;
  lot_number?: string;
  site_address?: string;
  current_stage?: string;
  stage_label?: string;
  progress_percent?: number;
  client?: number;
  client_name?: string;
  is_bottleneck?: boolean;
  contract_value?: number | null;
};

type SelectionItem = {
  id: number;
  name?: string;
  product_name?: string;
  phase?: string;
  category?: string;
  category_label?: string;
  colour?: string;
  finish?: string;
  unit_price?: number | null;
  quantity?: number;
  unit?: string;
  is_approved?: boolean;
  supplier?: string;
  product_code?: string;
  line_total?: number | null;
};

/** SOF is included in tender/contract — never show price */
function isSofPhase(phase?: string, category?: string) {
  const p = (phase || "").toLowerCase();
  const c = (category || "").toLowerCase();
  return p === "sof_external" || p === "sof" || c === "sof" || c === "sof_external";
}

function parseClientId(slug: string): number | null {
  const m = String(slug).match(/^(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

function displayName(c: ClientDetail | null) {
  if (!c) return "Client";
  const n = [c.first_name, c.last_name].filter(Boolean).join(" ").trim();
  return n || c.email;
}

export default function ClientDetailPage() {
  const params = useParams();
  const slug = String(params.slug || "");
  const clientId = parseClientId(slug);

  const [client, setClient] = useState<ClientDetail | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<number | null>(null);
  const [selections, setSelections] = useState<SelectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selLoading, setSelLoading] = useState(false);
  const [phaseFilter, setPhaseFilter] = useState<string>("all");
  const [error, setError] = useState<string | null>(null);

  const loadClient = useCallback(async () => {
    if (!clientId) {
      setError("Invalid client link");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [c, allProjects] = await Promise.all([
        apiFetch<ClientDetail>(`/api/supervisor/clients/${clientId}/`),
        apiFetch<ProjectSummary[] | { results: ProjectSummary[] }>("/api/supervisor/projects/").catch(() => []),
      ]);
      setClient(c);
      const list = Array.isArray(allProjects) ? allProjects : (allProjects as any).results || [];
      const mine = list.filter(
        (p: ProjectSummary) =>
          p.client === clientId ||
          (p.client_name &&
            c &&
            `${c.first_name || ""} ${c.last_name || ""}`.trim() &&
            p.client_name.toLowerCase().includes(String(c.first_name || "").toLowerCase()))
      );
      // Prefer explicit client FK match; else show all and let staff pick
      const linked = list.filter((p: ProjectSummary) => Number(p.client) === clientId);
      const projectsForClient = linked.length ? linked : mine.length ? mine : [];
      setProjects(projectsForClient);
      if (projectsForClient.length) {
        setActiveProjectId(projectsForClient[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load client");
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    loadClient();
  }, [loadClient]);

  useEffect(() => {
    if (!activeProjectId) {
      setSelections([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setSelLoading(true);
      try {
        // Prefer selections endpoint; fall back to project detail
        let items: SelectionItem[] = [];
        try {
          const data = await apiFetch<any>(`/api/supervisor/projects/${activeProjectId}/selections/`);
          items = Array.isArray(data) ? data : data?.results || data?.items || [];
        } catch {
          const detail = await apiFetch<any>(`/api/supervisor/projects/${activeProjectId}/`);
          items = detail?.selection_items || [];
        }
        if (!cancelled) setSelections(items);
      } catch {
        if (!cancelled) setSelections([]);
      } finally {
        if (!cancelled) setSelLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProjectId]);

  const activeProject = projects.find((p) => p.id === activeProjectId) || null;

  const grouped = useMemo(() => {
    const map: Record<string, SelectionItem[]> = {};
    for (const phase of PHASE_ORDER) map[phase] = [];
    map.other = [];
    for (const item of selections) {
      // Canonical phase keys: sof | internal (windows → sof)
      let phase = (item.phase || "").toLowerCase();
      if (isSofPhase(item.phase, item.category) || phase.includes("window")) phase = "sof";
      else if (!phase || phase === "other" || phase === "product_selection" || phase === "harvey_norman")
        phase = "internal";
      if (!PHASE_ORDER.includes(phase as any)) phase = "internal";
      if (!map[phase]) map[phase] = [];
      map[phase].push(item);
    }
    return map;
  }, [selections]);

  const filteredPhases = useMemo(() => {
    if (phaseFilter === "all") return PHASE_ORDER.filter((p) => (grouped[p] || []).length > 0).concat(
      (grouped.other || []).length ? (["other"] as unknown as SelectionPhase[]) : []
    );
    return [phaseFilter as SelectionPhase];
  }, [grouped, phaseFilter]);

  /** Totals exclude SOF — included in tender */
  const moneyTotals = useMemo(() => {
    let upgrade = 0;
    let countPriced = 0;
    let countSof = 0;
    for (const item of selections) {
      if (isSofPhase(item.phase, item.category)) {
        countSof += 1;
        continue;
      }
      const line =
        item.line_total != null
          ? Number(item.line_total)
          : Number(item.unit_price || 0) * Number(item.quantity || 1);
      if (line) {
        upgrade += line;
        countPriced += 1;
      }
    }
    return { upgrade, countPriced, countSof, totalLines: selections.length };
  }, [selections]);

  if (loading) {
    return (
      <OfficeShell title="Client" subtitle="Loading…">
        <div className="h-64 animate-pulse rounded-2xl bg-[var(--rc-surface)]" />
      </OfficeShell>
    );
  }

  if (error || !client) {
    return (
      <OfficeShell title="Client" subtitle="Not found">
        <EmptyState title="Client not found" description={error || "Check the link and try again."} />
        <Link href="/admin/clients" className="mt-4 inline-block text-sm font-semibold text-[var(--rc-gold)]">
          ← Back to clients
        </Link>
      </OfficeShell>
    );
  }

  return (
    <OfficeShell
      title={displayName(client)}
      subtitle={client.email}
      actions={
        <div className="flex gap-2">
          <Link href="/admin/clients">
            <Button variant="outline" size="sm">All clients</Button>
          </Link>
          {activeProjectId && (
            <Link href={`/supervisor/projects/${activeProjectId}`}>
              <Button size="sm">Open project</Button>
            </Link>
          )}
        </div>
      }
    >
      {/* Hero */}
      <section className="mb-6 overflow-hidden rounded-2xl border border-[var(--rc-border)] bg-[var(--rc-surface)] shadow-rc-sm">
        <div className="rc-gold-band relative px-6 py-6 text-white">
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-2xl font-semibold tracking-tight">{displayName(client)}</h2>
                {client.is_active === false ? (
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold uppercase">Inactive</span>
                ) : (
                  <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-bold uppercase text-emerald-200">Active</span>
                )}
              </div>
              <p className="mt-1 text-sm text-stone-300">{client.email}</p>
              {client.phone && <p className="text-sm text-stone-400">{client.phone}</p>}
              {(client.brand_names || []).length > 0 && (
                <p className="mt-2 text-xs text-stone-400">
                  Brands: {(client.brand_names || []).join(" · ")}
                </p>
              )}
            </div>
            <div className="rounded-2xl border border-white/10 bg-black/25 px-4 py-3 text-right backdrop-blur">
              <div className="text-[10px] uppercase tracking-wider text-stone-400">Projects</div>
              <div className="font-display text-2xl font-semibold text-[var(--rc-gold)]">
                {projects.length || client.project_count || 0}
              </div>
            </div>
          </div>
        </div>

        {/* Project switcher */}
        <div className="border-t border-[var(--rc-border)] px-4 py-3">
          {projects.length === 0 ? (
            <p className="text-sm text-[var(--rc-muted)]">
              No projects linked yet.{" "}
              <Link href="/admin/projects" className="font-semibold text-[var(--rc-gold)] hover:underline">
                Create a project
              </Link>{" "}
              and assign this client.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setActiveProjectId(p.id)}
                  className={cn(
                    "rounded-full px-3.5 py-1.5 text-xs font-semibold transition",
                    activeProjectId === p.id
                      ? "bg-[var(--rc-gold)] text-[#1c1917]"
                      : "bg-[var(--rc-bg)] text-[var(--rc-muted)] ring-1 ring-[var(--rc-border)] hover:text-[var(--rc-ink)]"
                  )}
                >
                  {p.title}
                  {p.lot_number ? ` · Lot ${p.lot_number}` : ""}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {activeProject && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-[var(--rc-border)] bg-[var(--rc-surface)] px-4 py-3">
            <div className="text-[11px] uppercase tracking-wider text-[var(--rc-muted-2)]">Stage</div>
            <div className="mt-1 font-medium text-[var(--rc-ink)]">
              {activeProject.stage_label ||
                STAGE_LABELS[activeProject.current_stage as ProjectStageKey] ||
                activeProject.current_stage ||
                "—"}
            </div>
          </div>
          <div className="rounded-2xl border border-[var(--rc-border)] bg-[var(--rc-surface)] px-4 py-3">
            <div className="text-[11px] uppercase tracking-wider text-[var(--rc-muted-2)]">Progress</div>
            <div className="mt-2 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--rc-border)]">
                <div
                  className="h-full rounded-full bg-[var(--rc-gold)] transition-all duration-700"
                  style={{ width: `${activeProject.progress_percent || 0}%` }}
                />
              </div>
              <span className="text-sm font-semibold text-[var(--rc-ink)]">
                {activeProject.progress_percent || 0}%
              </span>
            </div>
          </div>
          <div className="rounded-2xl border border-[var(--rc-border)] bg-[var(--rc-surface)] px-4 py-3">
            <div className="text-[11px] uppercase tracking-wider text-[var(--rc-muted-2)]">
              Selection upgrades
            </div>
            <div className="mt-1 font-display text-xl font-semibold text-[var(--rc-gold)]">
              {formatMoney(moneyTotals.upgrade)}
            </div>
            <div className="text-[11px] text-[var(--rc-muted-2)]">
              Excludes SOF (in tender) · {moneyTotals.countSof} SOF lines
            </div>
          </div>
        </div>
      )}

      {/* Selections */}
      <section className="rounded-2xl border border-[var(--rc-border)] bg-[var(--rc-surface)] shadow-rc-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--rc-border)] px-5 py-4">
          <div>
            <h3 className="font-display text-lg font-semibold text-[var(--rc-ink)]">Selections</h3>
            <p className="text-xs text-[var(--rc-muted)]">
              SOF (incl. windows) has no price — included in tender &amp; contract. Internal shows package upgrades.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setPhaseFilter("all")}
              className={cn(
                "rounded-full px-3 py-1 text-[11px] font-semibold",
                phaseFilter === "all" ? "bg-[var(--rc-gold)] text-[#1c1917]" : "bg-[var(--rc-bg)] text-[var(--rc-muted)]"
              )}
            >
              All
            </button>
            {PHASE_ORDER.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPhaseFilter(p)}
                className={cn(
                  "rounded-full px-3 py-1 text-[11px] font-semibold",
                  phaseFilter === p ? "bg-[var(--rc-gold)] text-[#1c1917]" : "bg-[var(--rc-bg)] text-[var(--rc-muted)]"
                )}
              >
                {PHASE_LABELS[p]}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5">
          {!activeProjectId ? (
            <p className="py-8 text-center text-sm text-[var(--rc-muted)]">Select a project to view selections.</p>
          ) : selLoading ? (
            <div className="h-32 animate-pulse rounded-xl bg-[var(--rc-bg)]" />
          ) : selections.length === 0 ? (
            <EmptyState
              title="No selections yet"
              description="Staff can add lines in Selection Studio for this project."
            />
          ) : (
            <div className="space-y-6">
              {filteredPhases.map((phase) => {
                const items = grouped[phase] || [];
                if (!items.length) return null;
                const sof = isSofPhase(phase);
                return (
                  <div key={phase}>
                    <div className="mb-3 flex items-center gap-2">
                      <h4 className="text-sm font-semibold text-[var(--rc-ink)]">
                        {PHASE_LABELS[phase as SelectionPhase] || phase}
                      </h4>
                      <span className="rounded-full bg-[var(--rc-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--rc-muted)]">
                        {items.length}
                      </span>
                      {sof && (
                        <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                          Included in tender — no price
                        </span>
                      )}
                    </div>
                    <div className="overflow-hidden rounded-xl border border-[var(--rc-border)]">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-[var(--rc-bg-elevated)] text-[11px] uppercase tracking-wider text-[var(--rc-muted)]">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Item</th>
                            <th className="px-3 py-2 font-semibold">Colour / finish</th>
                            <th className="px-3 py-2 font-semibold">Qty</th>
                            <th className="px-3 py-2 font-semibold">Status</th>
                            <th className="px-3 py-2 font-semibold text-right">
                              {sof ? "Price" : "Line total"}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--rc-border)]">
                          {items.map((item) => {
                            const name = item.name || item.product_name || "Selection";
                            const line =
                              item.line_total != null
                                ? Number(item.line_total)
                                : Number(item.unit_price || 0) * Number(item.quantity || 1);
                            return (
                              <tr key={item.id} className="hover:bg-[var(--rc-surface-2)]">
                                <td className="px-3 py-2.5">
                                  <div className="font-medium text-[var(--rc-ink)]">{name}</div>
                                  <div className="text-[11px] text-[var(--rc-muted-2)]">
                                    {[item.category_label || item.category, item.supplier, item.product_code]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 text-[var(--rc-muted)]">
                                  {[item.colour, item.finish].filter(Boolean).join(" / ") || "—"}
                                </td>
                                <td className="px-3 py-2.5 text-[var(--rc-muted)]">
                                  {item.quantity || 1}
                                  {item.unit ? ` ${item.unit}` : ""}
                                </td>
                                <td className="px-3 py-2.5">
                                  {item.is_approved ? (
                                    <Badge tone="green">Approved</Badge>
                                  ) : (
                                    <Badge tone="amber">Pending</Badge>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {sof ? (
                                    <span className="text-xs font-medium text-sky-300/90">Included</span>
                                  ) : line ? (
                                    <span className="font-medium text-[var(--rc-ink)]">{formatMoney(line)}</span>
                                  ) : (
                                    <span className="text-[var(--rc-muted-2)]">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {client.notes && (
        <section className="mt-6 rounded-2xl border border-[var(--rc-border)] bg-[var(--rc-surface)] px-5 py-4">
          <h3 className="text-sm font-semibold text-[var(--rc-ink)]">Notes</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--rc-muted)]">{client.notes}</p>
        </section>
      )}
    </OfficeShell>
  );
}
