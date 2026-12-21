"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { PackageBadge } from "@/components/shared/PackageBadges";
import { apiFetch, cn, formatMoney, swrFetch } from "@/lib/api";
import { CART_EVENT } from "@/components/client/CartButton";
import { DocumentVault } from "@/components/DocumentVault";
import {
  getActiveProjectId,
  pickProject,
  projectSlug,
  STAGE_LABELS,
  STAGE_STATUS_LABELS,
  STAGE_TO_PHASE,
  type ProjectStageKey,
  type StageStatus,
} from "@/lib/stages";
import { SelectionGroups } from "@/components/client/SelectionGroups";

type SubPhase = {
  id: number;
  key: string;
  label: string;
  status: string;
  completes_via?: string;
};

type Phase = {
  id: number;
  key: string;
  client_label: string;
  label?: string;
  status: string;
  is_locked: boolean;
  kind: string;
  route_slug: string;
  show_in_my_progress: boolean;
  pricing_mode?: string;
  subphases?: SubPhase[];
};

const STATUS_COPY: Record<string, string> = {
  pending: "Coming up",
  in_progress: "In progress",
  submitted: "In review",
  under_review: "In review",
  approved: "Approved",
  completed: "Complete",
  skipped: "Skipped",
  blocked: "Waiting",
  revision_requested: "Changes requested",
  overridden: "Approved",
};

const SUB_COPY: Record<string, string> = {
  pending: "To do",
  in_progress: "Active",
  completed: "Done",
  approved: "Done",
};

function phaseHref(ph: Phase): string | null {
  if (ph.is_locked && !["approved", "completed", "overridden"].includes(ph.status)) return null;
  if (ph.kind === "selection") {
    const slug = ph.route_slug || ph.key;
    if (slug === "sof" || ph.key === "sof_external") return "/client/marketplace/sof";
    if (slug === "internal" || ph.key === "harvey_norman") return "/client/marketplace/internal";
    return `/client/selections/${slug}`;
  }
  if (ph.key === "tender_contract") return "/client";
  if (ph.kind === "document") return "/client";
  return null;
}

/** All 12 phases in build order, including the two that are no longer separate steps. */
const ALL_STAGES: ProjectStageKey[] = [
  "onboarding", "tender_contract", "sof_external", "harvey_norman", "window_selection", "sit",
  "approved_docs", "commencement_letter", "noc", "active_construction", "practical_completion", "handover",
];
const STAGE_NOTES: Partial<Record<ProjectStageKey, string>> = {
  window_selection: "Now chosen as part of SOF",
  sit: "Not required",
};

const TABS = ["phases", "checklist", "selections", "colours", "payments", "documents", "uploads"] as const;
type Tab = (typeof TABS)[number];
const phaseKey = (ph: Phase) => (ph.key === "harvey_norman" || ph.route_slug === "internal" ? "internal" : "sof");
const card = "rounded-2xl border border-stone-200 bg-white p-4 shadow-sm";

function Empty({ text }: { text: string }) {
  return <div className={cn(card, "text-center text-sm text-stone-500")}>{text}</div>;
}

export default function MyProgressPage() {
  const [project, setProject] = useState<any>(null);
  const [flow, setFlow] = useState<any>(null);
  const [cart, setCart] = useState<any>(null);
  const [inc, setInc] = useState<any>(null);
  const [colours, setColours] = useState<any>(null);
  const [pay, setPay] = useState<any>(null);
  const [uploads, setUploads] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<any>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("phases");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("All");

  const fail = (e: any) => setError(String(e.message || e));
  const pid = project?.id;

  useEffect(() => {
    const h = window.location.hash.slice(1) as Tab;
    if (TABS.includes(h)) setTab(h);

    // Start immediately with pinned project id so detail/workflow can load in parallel
    // with the projects list (no waterfall).
    const pinned = getActiveProjectId();
    if (pinned) setProject((prev: any) => prev || { id: pinned });

    swrFetch<any>("/api/client/projects/", (d) => {
      const p = pickProject(d);
      if (p) setProject(p);
      else if (!pinned) setError("No projects yet.");
    }).catch(fail);
  }, []);

  // Core data always needed for header / phases tab
  useEffect(() => {
    if (!pid) return;
    swrFetch(`/api/client/projects/${pid}/`, setDetail).catch(fail);
    swrFetch(`/api/office/projects/${pid}/workflow/`, setFlow).catch(fail);
  }, [pid]);

  // Selections-related: cart + inclusions (stats + selections tab)
  const loadItems = useCallback(() => {
    if (!pid) return;
    swrFetch(`/api/client/projects/${pid}/cart/`, setCart).catch(fail);
    swrFetch(`/api/client/projects/${pid}/inclusions/`, setInc).catch(fail);
  }, [pid]);

  useEffect(() => {
    if (!pid) return;
    // Needed for the 4 summary cards on every visit
    loadItems();
    window.addEventListener(CART_EVENT, loadItems);
    return () => window.removeEventListener(CART_EVENT, loadItems);
  }, [pid, loadItems]);

  // Tab-scoped loads — only hit the API when the user opens that tab
  useEffect(() => {
    if (!pid) return;
    if (tab === "colours" && colours == null) {
      swrFetch(`/api/client/projects/${pid}/colours/`, setColours).catch(fail);
    }
    if (tab === "payments" && pay == null) {
      swrFetch(`/api/client/projects/${pid}/payments/`, setPay).catch(fail);
    }
    if (tab === "uploads" && uploads == null) {
      swrFetch<any>(`/api/client/projects/${pid}/contributions/`, setUploads).catch(fail);
    }
    // Preload outstanding amount for the summary card once
    if (pay == null && tab !== "payments") {
      // light: only first time, non-blocking
      swrFetch(`/api/client/projects/${pid}/payments/`, setPay).catch(() => {});
    }
  }, [pid, tab, colours, pay, uploads]);

  const phases: Phase[] = useMemo(
    () => (flow?.phases || []).filter((p: Phase) => p.show_in_my_progress !== false),
    [flow]
  );
  const isDone = (p: Phase) => ["approved", "completed", "overridden"].includes(p.status);
  const next = phases.find((p) => !p.is_locked && !isDone(p) && p.status !== "skipped");
  useEffect(() => {
    if (next) setOpenId((o) => o ?? next.id);
  }, [next]);

  const lines = useMemo(() => {
    const out: any[] = [];
    const add = (phase: string, rows: any[] | undefined, status_text: string) =>
      (rows || []).forEach((l) => out.push({ ...l, phase, status_text }));
    (cart?.phases || []).forEach((p: any) => add(p.phase, p.lines, "In bag"));
    (inc?.phases || []).forEach((p: any) => {
      add(p.phase, p.in_review, "In review");
      add(p.phase, p.approved, "Approved");
    });
    return out;
  }, [cart, inc]);

  const count = (s: string) => lines.filter((l) => l.status_text === s).length;
  const shown = lines.filter(
    (l) =>
      (status === "All" || l.status_text === status) &&
      `${l.name} ${l.colour} ${l.category_label} ${l.subcategory_label}`.toLowerCase().includes(query.toLowerCase())
  );
  const progress = flow?.progress?.client_progress || 0;
  const doneCount = phases.filter(isDone).length;
  const locked0 = (ph: Phase) => ph.is_locked && !isDone(ph);

  function open(t: Tab, s = "All") {
    setTab(t);
    setStatus(s);
    window.history.replaceState(null, "", `#${t}`);
  }

  const stats: [string, string | number, Tab, string][] = [
    ["In bag", count("In bag"), "selections", "In bag"],
    ["In review", count("In review"), "selections", "In review"],
    ["Approved", count("Approved"), "selections", "Approved"],
    ["Outstanding", pay ? formatMoney(pay.outstanding || 0) : "…", "payments", "All"],
  ];

  return (
    <ClientLuxuryShell title="My Progress" subtitle="Your whole build in one place.">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className={card}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-lg font-semibold text-stone-900">
                {next ? `Now: ${next.client_label || next.label}` : project?.title || "Your build"}
              </p>
              <p className="text-sm text-stone-600">
                {doneCount} of {phases.length || "—"} major steps complete
              </p>
              <PackageBadge code={project?.inclusion_package || project?.package_code} name={project?.package_name} />
            </div>
            <div className="text-4xl font-semibold tabular-nums text-stone-900">{progress}%</div>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-stone-100">
            <div className="h-full rounded-full bg-emerald-500 transition-all duration-700" style={{ width: `${progress}%` }} />
          </div>
          {next && phaseHref(next) && (
            <Link href={phaseHref(next)!} className="mt-3 inline-flex rounded-xl bg-stone-900 px-4 py-2 text-sm font-medium text-white">
              Continue
            </Link>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map(([label, value, t, s]) => (
            <button key={label} type="button" onClick={() => open(t, s)} className={cn(card, "text-left hover:border-stone-400")}>
              <div className="text-2xl font-semibold tabular-nums text-stone-900">{value}</div>
              <div className="text-xs text-stone-500">{label}</div>
            </button>
          ))}
        </div>

        <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-stone-200">
          {TABS.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => open(t)}
              className={cn("border-b-2 px-3 py-2 text-sm font-medium capitalize", tab === t ? "border-stone-900 text-stone-900" : "border-transparent text-stone-500")}>
              {t}
            </button>
          ))}
        </div>

        {error && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}

        {tab === "phases" && (
          <ol className="space-y-2">
            {ALL_STAGES.map((key, i) => {
              const row = (detail?.approval_stages || []).find((a: any) => a.stage_key === key);
              const state = (row?.status || "pending") as StageStatus;
              const done = state === "approved" || state === "overridden";
              const current = detail?.current_stage === key;
              const phase = STAGE_TO_PHASE[key];
              const slug = project ? projectSlug(project.id, project.title) : "";
              return (
                <li key={key} className={cn(card, current && "border-stone-900", done && "border-emerald-300")}>
                  <div className="flex items-center gap-3">
                    <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold",
                      done ? "bg-emerald-500 text-white" : current ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600")}>
                      {done ? "✓" : i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-stone-900">{STAGE_LABELS[key]}</div>
                      <div className="text-xs text-stone-500">
                        {STAGE_NOTES[key] || [STAGE_STATUS_LABELS[state], current && "Current", row?.is_locked && !done && "Locked"].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    {slug && row && (
                      <Link href={`/client/projects/${slug}/stages/${key}`} className="rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-medium">
                        Details
                      </Link>
                    )}
                  </div>
                  {phase && key !== "window_selection" && (
                    <div className="mt-2 flex gap-3 pl-11 text-xs">
                      <Link className="underline" href={`/client/marketplace/${phase}`}>Marketplace</Link>
                      <span className="text-stone-500">{lines.filter((l) => l.phase === phase).length} selections</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        {tab === "checklist" && (
          <>
            {flow && !phases.length && <Empty text={flow.message || "Your build journey is being prepared by the office."} />}
        <ol className="space-y-3">
          {phases.map((ph, idx) => {
            const locked = locked0(ph);
            const done = ["approved", "completed", "overridden"].includes(ph.status);
            const current =
              !locked && !done && ph.status !== "skipped" && (openId === ph.id || ph.status === "in_progress");
            const href = phaseHref(ph);
            const subs = ph.subphases || [];
            const expanded = openId === ph.id;

            return (
              <li key={ph.id}>
                <div
                  className={cn(
                    "overflow-hidden rounded-2xl border bg-white shadow-sm transition",
                    current && "border-[#C9A227]/45 ring-1 ring-[#C9A227]/20",
                    done && "border-emerald-200",
                    locked && "opacity-70"
                  )}
                >
                  <button
                    type="button"
                    className="flex w-full items-start gap-3 px-4 py-4 text-left"
                    onClick={() => setOpenId(expanded ? null : ph.id)}
                  >
                    <span
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold",
                        done && "bg-emerald-500 text-white",
                        current && "bg-stone-900 text-white",
                        locked && "bg-stone-200 text-stone-500",
                        !done && !current && !locked && "bg-stone-100 text-stone-600"
                      )}
                    >
                      {done ? "✓" : idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-stone-900">{ph.client_label || ph.label || ph.key}</span>
                        {ph.kind === "selection" && ph.pricing_mode === "package_priced" && (
                          <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-800">
                            Package priced
                          </span>
                        )}
                        {ph.kind === "selection" && ph.pricing_mode === "none" && (
                          <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
                            Included / SOF
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-stone-500">{STATUS_COPY[ph.status] || ph.status}</div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {current && (
                        <span className="rounded-full bg-stone-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                          Current
                        </span>
                      )}
                      <span className="text-xs text-stone-400">{expanded ? "Hide" : "Details"}</span>
                    </div>
                  </button>

                  {expanded && (
                    <div className="border-t border-stone-100 bg-[#FAF8F4]/80 px-4 py-4">
                      {ph.kind === "selection" && !locked && (
                        <div className="mb-3">
                          <SelectionGroups lines={lines.filter((l) => l.phase === phaseKey(ph))} />
                        </div>
                      )}
                      {locked ? (
                        <p className="text-sm text-stone-500">Unlocks after the previous step is complete.</p>
                      ) : (
                        <>
                          {href && (
                            <Link
                              href={href}
                              className="mb-3 inline-flex rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-800"
                            >
                              {ph.kind === "selection" ? "Continue selections" : "Open step"}
                            </Link>
                          )}
                          {subs.length > 0 ? (
                            <ul className="mt-2 space-y-2">
                              {subs.map((sp, j) => {
                                const spDone = ["completed", "approved"].includes(sp.status);
                                return (
                                  <li
                                    key={sp.id || sp.key}
                                    className="flex items-center gap-3 rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm"
                                  >
                                    <span
                                      className={cn(
                                        "flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold",
                                        spDone ? "bg-emerald-500 text-white" : "bg-stone-100 text-stone-500"
                                      )}
                                    >
                                      {spDone ? "✓" : j + 1}
                                    </span>
                                    <span className="flex-1 text-stone-800">{sp.label}</span>
                                    <span className="text-[11px] text-stone-400">
                                      {SUB_COPY[sp.status] || sp.status || "To do"}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <p className="text-xs text-stone-500">No checklist items on this step.</p>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>

          </>
        )}

        {tab === "selections" && (
          <div className={card}>
            <div className="mb-3 flex flex-wrap gap-2">
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your selections…"
                className="min-w-0 flex-1 rounded-xl border border-stone-200 px-3 py-2 text-sm" />
              <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-xl border border-stone-200 px-2 text-sm">
                {["All", "In bag", "In review", "Approved"].map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            {shown.length ? <SelectionGroups lines={shown} /> : <p className="text-sm text-stone-500">{cart ? "No selections match." : "Loading…"}</p>}
            <Link href="/client/marketplace" className="mt-2 inline-block text-sm underline">Open marketplace</Link>
          </div>
        )}

        {tab === "colours" && (
          <div className={card}>
            {(colours?.confirmed || []).map((c: any) => (
              <div key={c.group_key} className="flex justify-between border-b py-2 text-sm">
                <span>{c.group_name}: <b>{c.colour_name}</b></span>
                <span>{Number(c.lump_sum) ? formatMoney(c.lump_sum) : "Included"}</span>
              </div>
            ))}
            {!colours?.confirmed?.length && <p className="text-sm text-stone-500">No colours confirmed yet.</p>}
            <Link href="/client/colours" className="mt-2 inline-block text-sm underline">Open Colour Studio</Link>
          </div>
        )}

        {tab === "payments" && (
          <div className={card}>
            {[["Approved upgrades", pay?.total_approved], ["Paid", pay?.paid], ["Outstanding", pay?.outstanding]].map(([l, v]) => (
              <div key={String(l)} className="flex justify-between border-b py-2 text-sm"><span>{l}</span><b>{formatMoney(v || 0)}</b></div>
            ))}
            {(pay?.invoices || []).map((i: any) => (
              <div key={i.id} className="flex justify-between border-b py-2 text-sm">
                <span>Invoice {i.invoice_number || i.id} · {i.status}</span><span>{formatMoney(i.total_incl_gst || 0)}</span>
              </div>
            ))}
            <Link href="/client/payments" className="mt-2 mr-4 inline-block text-sm underline">All invoices</Link>
            <Link href="/client/variations" className="mt-2 inline-block text-sm underline">Variations</Link>
          </div>
        )}

        {tab === "documents" && pid && (
          <DocumentVault mode="client" projectId={pid} canUpload={false} canDelete={false} title="Your documents" />
        )}

        {tab === "uploads" && (
          <div className={card}>
            {(uploads || []).map((u) => (
              <div key={u.id} className="border-b py-2 text-sm">
                <b>{u.title}</b>
                <div className="text-xs text-stone-500">{[u.room, `${u.files?.length || 0} files`, u.created_at?.slice(0, 10)].filter(Boolean).join(" · ")}</div>
              </div>
            ))}
            {!uploads?.length && <p className="text-sm text-stone-500">Nothing uploaded yet.</p>}
            <Link href="/client/contributions" className="mt-2 inline-block text-sm underline">Add photos or ideas</Link>
          </div>
        )}
      </div>
    </ClientLuxuryShell>
  );
}
