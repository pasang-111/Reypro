"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { PackageBadge } from "@/components/shared/PackageBadges";
import { apiFetch, cn } from "@/lib/api";
import { PhaseItems } from "@/components/client/SelectionGroups";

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

export default function MyProgressPage() {
  const [phases, setPhases] = useState<Phase[]>([]);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [packageCode, setPackageCode] = useState<string | null>(null);
  const [packageName, setPackageName] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const pdata = await apiFetch<any>("/api/client/projects/");
        const list = Array.isArray(pdata) ? pdata : pdata.results || [];
        if (!list.length) {
          setMessage("No projects yet.");
          return;
        }
        const proj = list[0];
        setPackageCode(proj.inclusion_package || proj.package_code || null);
        setPackageName(proj.package_name || null);
        const pid = proj.id;
        setProjectId(pid);
        const d = await apiFetch<any>(`/api/office/projects/${pid}/workflow/`);
        if (!d.has_workflow) {
          setMessage(d.message || "Your build journey is being prepared by the office.");
          setProgress(d.progress?.client_progress || 0);
          return;
        }
        setProgress(d.progress?.client_progress || 0);
        const listPh: Phase[] = (d.phases || []).filter((p: Phase) => p.show_in_my_progress !== false);
        setPhases(listPh);
        const current = listPh.find(
          (p) =>
            !p.is_locked &&
            !["approved", "completed", "overridden", "skipped"].includes(p.status)
        );
        setOpenId(current?.id ?? listPh[0]?.id ?? null);
      } catch (e: any) {
        setError(String(e.message || e));
      }
    })();
  }, []);

  const doneCount = useMemo(
    () => phases.filter((p) => ["approved", "completed", "overridden"].includes(p.status)).length,
    [phases]
  );

  return (
    <ClientLuxuryShell
      title="My Progress"
      subtitle="Your build journey — from welcome to handover. Expand any step to see the checklist inside."
    >
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C9A227]">
              Build journey
            </p>
            <p className="mt-1 text-sm text-stone-600">
              {doneCount} of {phases.length || "—"} major steps complete
            </p>
            {packageCode || packageName ? (
              <div className="mt-2">
                <PackageBadge code={packageCode} name={packageName} />
              </div>
            ) : null}
          </div>
          <div className="text-right">
            <div className="text-4xl font-semibold tabular-nums tracking-tight text-stone-900">{progress}%</div>
            <div className="text-xs text-stone-500">complete</div>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#C9A227] to-emerald-500 transition-all duration-700"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>
        )}
        {message && (
          <div className="rounded-2xl border border-stone-200 bg-stone-50 px-4 py-10 text-center text-sm text-stone-600">
            {message}
          </div>
        )}

        <ol className="space-y-3">
          {phases.map((ph, idx) => {
            const locked =
              ph.is_locked && !["approved", "completed", "overridden"].includes(ph.status);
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
                      {projectId && ph.kind === "selection" && !locked && (
                        <PhaseItems projectId={projectId}
                          phase={ph.key === "harvey_norman" || ph.route_slug === "internal" ? "internal" : "sof"} />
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

        <p className="text-center text-xs text-stone-400">
          Like a premium order tracker — each stage unlocks in sequence. Internal selections follow your
          contracted inclusion package.
        </p>
      </div>
    </ClientLuxuryShell>
  );
}
