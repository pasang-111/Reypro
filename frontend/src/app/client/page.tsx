"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { ProgressRing } from "@/components/ProgressTimeline";
import { swrFetch, formatMoney, cn, peekCache, storeCache } from "@/lib/api";
import { pickProject, getActiveProjectId } from "@/lib/stages";
import { gateFor, isDone } from "@/lib/workflow";
import {
  STAGE_LABELS,
  STAGE_ORDER,
  openPhasesForStage,
  projectSlug,
  stageIndex,
} from "@/lib/stages";
import type { ProjectDetail, ProjectSummary, SelectionItem } from "@/lib/types";
import { PHASE_LABELS, type SelectionPhase } from "@/lib/types";

const STAGE_ICONS: Record<string, string> = {
  onboarding: "👋",
  tender_contract: "📝",
  sof_external: "🏗️",
  harvey_norman: "🛋️",
  window_selection: "🪟",
  sit: "🔍",
  approved_docs: "📄",
  commencement_letter: "✉️",
  noc: "✅",
  active_construction: "🔨",
  practical_completion: "🏁",
  handover: "🔑",
};

/** A journey step: a link when unlocked, a shaking padlock button when locked. */
function PathStep({ href, label, onLocked, children }: {
  href: string; label: string; onLocked: () => void; children: React.ReactNode;
}) {
  const style = "group flex flex-col items-center gap-2";
  return href ? (
    <Link href={href} aria-label={label} className={`${style} cursor-pointer`}>{children}</Link>
  ) : (
    <button type="button" onClick={onLocked} aria-label={label} className={`${style} cursor-not-allowed`}>{children}</button>
  );
}

export default function ClientHomePage() {
  // Seed from SWR cache (warmed at login) so the first paint is real content, not "Loading…"
  const [project, setProject] = useState<ProjectDetail | null>(() => {
    if (typeof window === "undefined") return null;
    const pinned = getActiveProjectId();
    if (pinned) {
      const d = peekCache<ProjectDetail>(`/api/client/projects/${pinned}/`);
      if (d) return d;
    }
    const list = peekCache<ProjectSummary[] | { results: ProjectSummary[] }>("/api/client/projects/");
    const rows = Array.isArray(list) ? list : list?.results || [];
    const first = rows[0] as any;
    return first ? (first as ProjectDetail) : null;
  });
  const [loading, setLoading] = useState(() => {
    if (typeof window === "undefined") return true;
    const pinned = getActiveProjectId();
    if (pinned && peekCache(`/api/client/projects/${pinned}/`)) return false;
    if (peekCache("/api/client/projects/")) return false;
    return true;
  });
  const [shakeKey, setShakeKey] = useState<string | null>(null);

  const [extraSelections, setExtraSelections] = useState<SelectionItem[]>(() => {
    if (typeof window === "undefined") return [];
    const pinned = getActiveProjectId();
    if (!pinned) return [];
    const sels = peekCache<SelectionItem[] | { results: SelectionItem[] }>(
      `/api/client/projects/${pinned}/selections/`
    );
    return Array.isArray(sels) ? sels : (sels as any)?.results || [];
  });

  useEffect(() => {
    let cancelled = false;
    const role = "client" as const;
    const jobs: Promise<unknown>[] = [];
    let startedId: number | null = null;

    const startProject = (id: number, summary?: ProjectSummary | null) => {
      if (startedId === id) return;
      startedId = id;
      if (summary) {
        setProject((prev) => prev ?? (summary as unknown as ProjectDetail));
        setLoading(false);
      }
      // Prefer light detail for home (faster); full detail still fine if light missing
      jobs.push(
        swrFetch<ProjectDetail>(
          `/api/client/projects/${id}/?light=1`,
          (d) => {
            if (cancelled) return;
            setProject(d);
            setLoading(false);
            // Also seed the un-lighted cache key used elsewhere
            storeCache(`/api/client/projects/${id}/`, role, d);
          },
          { role }
        ).catch(() =>
          swrFetch<ProjectDetail>(
            `/api/client/projects/${id}/`,
            (d) => {
              if (cancelled) return;
              setProject(d);
              setLoading(false);
            },
            { role }
          )
        )
      );
      jobs.push(
        swrFetch<SelectionItem[] | { results: SelectionItem[] }>(
          `/api/client/projects/${id}/selections/`,
          (sels) => {
            if (cancelled) return;
            setExtraSelections(Array.isArray(sels) ? sels : (sels as any)?.results || []);
          },
          { role }
        ).catch(() => {})
      );
    };

    // 1) Instant path: login already warmed bootstrap / project caches
    const pinned = getActiveProjectId();
    if (pinned) startProject(pinned);

    // 2) Single bootstrap call (preferred) — fills list + project together
    jobs.push(
      swrFetch<any>(
        "/api/client/bootstrap/",
        (boot) => {
          if (cancelled || !boot) return;
          const list = boot.projects || [];
          if (boot.project) {
            setProject(boot.project);
            setLoading(false);
            if (boot.project.id) {
              startedId = boot.project.id;
              storeCache(`/api/client/projects/${boot.project.id}/`, role, boot.project);
              storeCache("/api/client/projects/", role, list);
            }
          } else {
            const first = pickProject(list) as ProjectSummary | null;
            if (first) startProject(first.id, first);
          }
        },
        { role }
      ).catch(() => {
        // 3) Fallback: list-only if bootstrap not deployed
        return swrFetch<ProjectSummary[] | { results: ProjectSummary[] }>(
          "/api/client/projects/",
          (raw) => {
            if (cancelled) return;
            const first = pickProject(raw as any) as ProjectSummary | null;
            if (first) startProject(first.id, first);
          },
          { role }
        );
      })
    );

    Promise.allSettled(jobs).then(() => {
      if (!cancelled) setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const currentStage = project?.current_stage || "onboarding";
  const currentIdx = stageIndex(currentStage);
  const openPhases = openPhasesForStage(
    currentStage,
    (project as any)?.approval_stages || (project as any)?.stages
  );
  // Prefer dedicated selections fetch; fall back to detail payload
  const selections =
    extraSelections.length > 0
      ? extraSelections
      : project?.selection_items || [];
  const slug = project ? projectSlug(project.id, project.title) : "";

  const stageRows: { stage_key: string; status?: string }[] = (project as any)?.approval_stages || [];
  const gate = gateFor(project as any);

  function handleLockedClick(key: string) {
    setShakeKey(key);
    setTimeout(() => setShakeKey(null), 450);
  }

  return (
    <ClientLuxuryShell
      clientName={project?.client_name}
      siteAddress={project?.site_address}
    >
      {/* Hero */}
      <section className="relative mb-10 overflow-hidden rounded-[1.75rem] rc-gold-band shadow-[0_6px_0_0_#e2e8f0]">
        <div className="relative grid gap-8 px-6 py-10 sm:px-10 sm:py-12 lg:grid-cols-[1.4fr_1fr] lg:items-center">
          <div>
            <p className="text-sm font-bold uppercase tracking-wider text-[var(--rc-green)]">
              Your build journey
            </p>
            <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-[var(--rc-ink)] sm:text-4xl">
              {loading
                ? "Loading…"
                : project
                ? `Hey${project.client_name ? `, ${project.client_name.split(" ")[0]}` : ""}! 👋`
                : "Welcome to ReyPro"}
            </h1>
            <p className="mt-3 max-w-lg text-sm font-medium leading-relaxed text-[var(--rc-muted)]">
              {project?.site_address ||
                "Your build progress, selections and documents appear here. Complete each stage to unlock the next."}
            </p>

            <div className="mt-8 flex flex-wrap gap-3">
              {project && (
                <Link
                  href={`/client/projects/${slug}`}
                  className="rc-btn rc-btn-primary text-sm"
                >
                  View progress path →
                </Link>
              )}
              {openPhases.length > 0 && (
                <Link
                  href={`/client/marketplace?phase=${openPhases[0]}`}
                  className="rc-btn rc-btn-secondary text-sm"
                >
                  Shop open phases
                </Link>
              )}
              <Link
                href="/client/colours"
                className="rc-btn rc-btn-outline text-sm"
              >
                Colour Studio
              </Link>
            </div>
          </div>

          {project && (
            <div className="flex flex-col items-center gap-3 sm:items-end">
              <div className="rounded-full bg-white p-3 shadow-[0_4px_0_0_#e2e8f0]">
                <ProgressRing
                  percent={project.progress_percent || 0}
                  size={120}
                  stroke={10}
                />
              </div>
              <div className="text-center sm:text-right">
                <div className="text-xs font-bold uppercase tracking-wide text-[var(--rc-muted)]">
                  Current stage
                </div>
                <div className="font-extrabold text-[var(--rc-ink)]">
                  {STAGE_LABELS[project.current_stage as keyof typeof STAGE_LABELS] ||
                    project.stage_label ||
                    project.current_stage}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {project?.is_bottleneck && (
        <div className="mb-8 flex items-start gap-3 rounded-2xl border-2 border-amber-300 bg-amber-50 px-5 py-4 text-sm text-amber-900 animate-scale-in">
          <span className="text-xl">⚠️</span>
          <div>
            <span className="font-extrabold">Action needed.</span>{" "}
            {project.bottleneck_reason ||
              "Please complete the current step so your build can move forward."}
            <Link
              href={`/client/projects/${slug}`}
              className="ml-2 font-bold text-amber-700 underline"
            >
              Open tracker
            </Link>
          </div>
        </div>
      )}

      {/* Gamified progress path */}
      {project && (
        <section className="mb-10">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-xl font-extrabold text-[var(--rc-ink)]">
              Your path
            </h2>
            <span className="rounded-full bg-[var(--rc-green-soft)] px-3 py-1 text-xs font-bold text-[var(--rc-green-dark)]">
              {Math.round(project.progress_percent || 0)}% complete
            </span>
          </div>
          <div className="overflow-x-auto pb-4 no-scrollbar">
            <div className="flex min-w-max items-center gap-0 px-2">
              {STAGE_ORDER.map((key, i) => {
                // Status comes from the approvals themselves, not a single "current stage"
                const done = isDone(stageRows.find((r) => r.stage_key === key)?.status);
                const status = done
                  ? "completed"
                  : !gate[key]?.unlocked
                  ? "locked"
                  : "current";
                const label = STAGE_LABELS[key];
                const icon = STAGE_ICONS[key] || "•";
                const isLocked = status === "locked";

                return (
                  <div key={key} className="flex items-center">
                    <PathStep
                      href={isLocked ? "" : `/client/projects/${slug}/stages/${key}`}
                      label={`${label}: ${status}`}
                      onLocked={() => handleLockedClick(key)}
                    >
                      <div
                        className={cn(
                          "rc-path-node",
                          status,
                          shakeKey === key && "animate-lock-shake"
                        )}
                      >
                        {status === "completed" ? "✓" : status === "locked" ? "🔒" : icon}
                      </div>
                      <span
                        className={cn(
                          "max-w-[72px] text-center text-[10px] font-bold leading-tight",
                          status === "locked"
                            ? "text-[var(--rc-muted-2)]"
                            : status === "current"
                            ? "text-amber-700"
                            : "text-[var(--rc-green-dark)]"
                        )}
                      >
                        {label}
                      </span>
                    </PathStep>
                    {i < STAGE_ORDER.length - 1 && (
                      <div
                        className={cn(
                          "mx-1 h-1.5 w-8 rounded-full sm:w-10",
                          done
                            ? "bg-[var(--rc-green)]"
                            : "bg-[var(--rc-border)]"
                        )}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <p className="mt-2 text-center text-xs font-medium text-[var(--rc-muted)]">
            Tap any unlocked step to open it. Locked steps open once the one before is approved.
          </p>
        </section>
      )}

      {/* Open phases — lead into marketplace */}
      {openPhases.length > 0 && project && (
        <section className="mb-10">
          <h2 className="font-display text-lg font-extrabold text-[var(--rc-ink)]">
            Unlocked for selection
          </h2>
          <p className="mt-1 text-sm font-medium text-[var(--rc-muted)]">
            These phases are open — browse products and add to your package.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3 stagger">
            {openPhases.map((phase) => (
              <Link
                key={phase}
                href={`/client/marketplace?phase=${phase}`}
                className="group rounded-2xl border-2 border-[var(--rc-border)] bg-white p-5 shadow-[0_4px_0_0_#e2e8f0] transition hover:border-[var(--rc-green)] hover:shadow-[0_4px_0_0_var(--rc-green-dark)]"
              >
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--rc-green-soft)] text-sm">
                    🛒
                  </span>
                  <div className="text-xs font-bold uppercase tracking-wide text-[var(--rc-green)]">
                    Open
                  </div>
                </div>
                <div className="mt-2 font-extrabold text-[var(--rc-ink)] group-hover:text-[var(--rc-green-dark)]">
                  {PHASE_LABELS[phase as SelectionPhase] || phase}
                </div>
                <div className="mt-2 text-xs font-semibold text-[var(--rc-muted)]">
                  Shop products →
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Selections snapshot */}
      <section className="mb-10 overflow-hidden rounded-2xl border-2 border-[var(--rc-border)] bg-white shadow-[0_4px_0_0_#e2e8f0]">
        <div className="flex items-center justify-between border-b-2 border-[var(--rc-border-soft)] px-5 py-4">
          <h2 className="font-display text-base font-extrabold text-[var(--rc-ink)]">
            Your selections
          </h2>
          <Link
            href="/client/selections"
            className="text-xs font-bold text-[var(--rc-green)] hover:underline"
          >
            View all
          </Link>
        </div>
        {loading ? (
          <div className="p-8 text-center text-sm font-medium text-[var(--rc-muted)]">
            Loading…
          </div>
        ) : selections.length === 0 ? (
          <div className="p-8 text-center text-sm font-medium text-[var(--rc-muted)]">
            No confirmed selections yet. When a phase unlocks, shop from the open phase cards above.
          </div>
        ) : (
          <ul className="divide-y-2 divide-[var(--rc-border-soft)]">
            {selections.slice(0, 6).map((item: SelectionItem) => (
              <li key={item.id} className="flex items-center gap-4 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold text-[var(--rc-ink)]">
                    {item.name}
                  </div>
                  <div className="text-[11px] font-medium text-[var(--rc-muted)]">
                    {[item.category_label || item.category, item.colour]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <div className="text-sm font-bold text-[var(--rc-ink)]">
                  {item.unit_price != null ? formatMoney(item.unit_price) : "—"}
                </div>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase",
                    item.is_approved
                      ? "bg-[var(--rc-green-soft)] text-[var(--rc-green-dark)]"
                      : "bg-[var(--rc-surface-3)] text-[var(--rc-muted)]"
                  )}
                >
                  {item.is_approved ? "Approved" : "Pending"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Quick links */}
      <div className="grid gap-3 sm:grid-cols-3 stagger">
        {[
          {
            href: project ? `/client/projects/${slug}` : "/client/projects",
            label: "Progress tracker",
            desc: "Tender, SOF, NOC, handover",
            icon: "🗺️",
            color: "bg-[var(--rc-blue-soft)]",
          },
          {
            href: "/client/payments",
            label: "Invoices & pay",
            desc: "Claims and payments",
            icon: "💳",
            color: "bg-[var(--rc-yellow-soft)]",
          },
          {
            href: "/client/selections",
            label: "Review & sign",
            desc: "Confirm your package",
            icon: "✅",
            color: "bg-[var(--rc-green-soft)]",
          },
        ].map((c) => (
          <Link
            key={c.href}
            href={c.href}
            className="group rounded-2xl border-2 border-[var(--rc-border)] bg-white p-5 shadow-[0_4px_0_0_#e2e8f0] transition hover:border-[var(--rc-green)] hover:shadow-[0_4px_0_0_var(--rc-green-dark)]"
          >
            <div
              className={cn(
                "mb-3 flex h-11 w-11 items-center justify-center rounded-2xl text-xl transition group-hover:scale-110",
                c.color
              )}
            >
              {c.icon}
            </div>
            <div className="font-extrabold text-[var(--rc-ink)]">{c.label}</div>
            <div className="mt-0.5 text-xs font-medium text-[var(--rc-muted)]">
              {c.desc}
            </div>
          </Link>
        ))}
      </div>
    </ClientLuxuryShell>
  );
}
