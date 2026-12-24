/** Pipeline stage constants & selection phase vocabulary — single source of truth */

export type ProjectStageKey =
  | "onboarding"
  | "tender_contract"
  | "sof_external"
  | "harvey_norman"
  | "window_selection"
  | "sit"
  | "approved_docs"
  | "commencement_letter"
  | "noc"
  | "active_construction"
  | "practical_completion"
  | "handover";

/** Active pipeline order. Window selection is part of SOF; SIT is not required. */
export const STAGE_ORDER: ProjectStageKey[] = [
  "onboarding",
  "tender_contract",
  "sof_external",
  "harvey_norman",
  "approved_docs",
  "commencement_letter",
  "noc",
  "active_construction",
  "practical_completion",
  "handover",
];

/** Stages kept for legacy rows but not shown in the client journey */
export const LEGACY_OPTIONAL_STAGES: ProjectStageKey[] = ["window_selection", "sit"];

export const STAGE_LABELS: Record<ProjectStageKey, string> = {
  onboarding: "Onboarding",
  tender_contract: "Tender & Contract",
  sof_external: "SOF",
  harvey_norman: "Internal",
  window_selection: "SOF (Windows)",
  sit: "SIT (not required)",
  approved_docs: "Approved Docs",
  commencement_letter: "Commencement Letter",
  noc: "NOC",
  active_construction: "Active Construction",
  practical_completion: "Practical Completion",
  handover: "Handover",
};

/** Canonical selection phases only — windows fold into SOF; SIT is never a selection phase */
export type SelectionPhase = "sof" | "internal";

export const SELECTION_PHASES: SelectionPhase[] = ["sof", "internal"];

export const SELECTION_PHASE_META: Record<
  SelectionPhase,
  { label: string; short: string; accent: string; icon: string; blurb: string; route: string; pricingMode: "none" | "package_priced" }
> = {
  sof: {
    label: "SOF",
    short: "SOF",
    accent: "#0ea5e9",
    icon: "🏠",
    blurb: "External finishes, cladding, roof, windows, glazing and entry selections — upgrades beyond your inclusions are priced",
    route: "/client/marketplace/sof",
    pricingMode: "package_priced",
  },
  internal: {
    label: "Internal",
    short: "Internal",
    accent: "#8b5cf6",
    icon: "🛋️",
    blurb: "Kitchen, bathroom, flooring and internal fittings — package-priced upgrades",
    route: "/client/marketplace/internal",
    pricingMode: "package_priced",
  },
};

export const PHASE_LABELS: Record<string, string> = {
  sof: "SOF",
  internal: "Internal",
  // legacy aliases still label correctly in old links
  windows: "SOF",
  window_selection: "SOF",
  sof_external: "SOF",
  harvey_norman: "Internal",
};

export const PHASE_ORDER = SELECTION_PHASES;

export function phaseToStageKey(phase: SelectionPhase | string): ProjectStageKey {
  const map: Record<string, ProjectStageKey> = {
    sof: "sof_external",
    sof_external: "sof_external",
    windows: "sof_external",
    window_selection: "sof_external",
    internal: "harvey_norman",
    product_selection: "harvey_norman",
    harvey_norman: "harvey_norman",
  };
  return map[String(phase)] || "harvey_norman";
}

/** Map any phase string to canonical sof | internal. Windows → sof. */
export function normalizePhase(phase?: string | null): SelectionPhase {
  const p = (phase || "").toLowerCase().trim();
  if (!p) return "internal";
  if (p === "sof" || p === "sof_external" || p.startsWith("sof")) return "sof";
  if (p === "windows" || p === "window_selection" || p.includes("window")) return "sof";
  if (
    p === "internal" ||
    p === "product_selection" ||
    p === "harvey_norman" ||
    p.includes("internal") ||
    p.includes("product")
  )
    return "internal";
  return "internal";
}

export function phasePricingMode(phase?: string | null): "none" | "package_priced" {
  const canon = normalizePhase(phase);
  return SELECTION_PHASE_META[canon]?.pricingMode || "none";
}

export const STAGE_TO_OPEN_PHASES: Partial<Record<ProjectStageKey, SelectionPhase[]>> = {
  sof_external: ["sof"],
  harvey_norman: ["internal"],
  window_selection: ["sof"], // legacy stage opens SOF shopping
  sit: [], // SIT not required — no shopping surface
};

export const STAGE_TO_PHASE: Partial<Record<ProjectStageKey, SelectionPhase>> = {
  sof_external: "sof",
  harvey_norman: "internal",
  window_selection: "sof",
};

/** No stage requires a dedicated selection-summary step (SIT removed). */
export const STAGE_SHOWS_SELECTION_SUMMARY: ProjectStageKey[] = [];

export type StageStatus =
  | "pending"
  | "submitted"
  | "under_review"
  | "approved"
  | "revision_requested"
  | "overridden";

export const STAGE_STATUS_LABELS: Record<StageStatus, string> = {
  pending: "Pending",
  submitted: "Submitted",
  under_review: "Under review",
  approved: "Approved",
  revision_requested: "Revision requested",
  overridden: "Force advanced",
};

export function stageIndex(key: string): number {
  const i = STAGE_ORDER.indexOf(key as ProjectStageKey);
  return i >= 0 ? i : 0;
}

export function isStagePast(current: string, target: string): boolean {
  return stageIndex(current) > stageIndex(target);
}

export function isStageCurrentOrPast(current: string, target: string): boolean {
  return stageIndex(current) >= stageIndex(target);
}

export const PHASE_TO_STAGE: Record<string, ProjectStageKey> = {
  sof: "sof_external",
  sof_external: "sof_external",
  windows: "sof_external",
  window_selection: "sof_external",
  internal: "harvey_norman",
  product_selection: "harvey_norman",
  harvey_norman: "harvey_norman",
};

export const PHASE_REQUIRES_APPROVED: Partial<Record<string, string>> = {
  internal: "sof",
  product_selection: "sof",
  // windows no longer a separate gate
};

export type ApprovalStageLike = {
  stage_key?: string;
  key?: string;
  status?: string;
  is_locked?: boolean;
  lock_override?: string;
};

function stageOf(stages: ApprovalStageLike[] | undefined, stageKey: string): ApprovalStageLike | undefined {
  if (!stages?.length) return undefined;
  return stages.find((s) => (s.stage_key || s.key) === stageKey);
}

export function stageStatusOf(
  stages: ApprovalStageLike[] | undefined,
  stageKey: string
): StageStatus | string {
  const s = stageOf(stages, stageKey);
  return (s?.status as StageStatus) || "pending";
}

export function isStageApproved(
  stages: ApprovalStageLike[] | undefined,
  stageKey: string
): boolean {
  const status = stageStatusOf(stages, stageKey);
  return status === "approved" || status === "overridden";
}

export type PhaseAccess = {
  accessible: boolean;
  locked: boolean;
  blocked: boolean;
  reason?: string;
  stageKey: ProjectStageKey | string;
  status: string;
  state?: string;
};

/**
 * Access rules (mirrors backend `phase_access_for_project`):
 *   approved / overridden -> read-only            (locked = true,  blocked = false)
 *   previous phase NOT approved, or stage locked  -> closed        (blocked = true)
 *   otherwise                                     -> open / editable
 * An admin "unlock" (lock_override === "unlocked") opens a phase even out of order.
 *
 * NOTE: `locked` means "approved -> read-only", NOT "closed". Use `blocked` for closed.
 */
export function phaseAccessState(
  phase: string,
  currentStage: string,
  stages?: ApprovalStageLike[]
): PhaseAccess {
  const canon = normalizePhase(phase);
  const stageKey = phaseToStageKey(canon);
  const status = stageStatusOf(stages, stageKey);
  const s = stageOf(stages, stageKey);
  const override = s?.lock_override || "";
  const approved = status === "approved" || status === "overridden";

  let blocked = false;
  let reason: string | undefined;
  if (!approved && override !== "unlocked") {
    const prereq = PHASE_REQUIRES_APPROVED[canon];
    if (prereq) {
      const prereqStage = phaseToStageKey(prereq as SelectionPhase);
      if (!isStageApproved(stages, prereqStage)) {
        blocked = true;
        reason = `Opens after ${PHASE_LABELS[prereq as SelectionPhase] || prereq} is approved`;
      }
    }
    if (!blocked && override === "locked") {
      blocked = true;
      reason = "Locked by your project team";
    }
  }
  return {
    accessible: !blocked,
    locked: approved,
    blocked,
    reason,
    stageKey,
    status: String(status),
    state: blocked ? "locked" : approved ? "approved" : "open",
  };
}

/** Row shape returned by GET /api/client/projects/<id>/phase-access/ */
export type PhaseAccessRow = {
  phase: string;
  stage_key?: string;
  state: string; // locked | open | approved | changes_requested
  status?: string;
  reason?: string;
};

/** Build a PhaseAccess from the backend's authoritative row (preferred over local guessing). */
export function phaseAccessFromRows(
  phase: string,
  rows: PhaseAccessRow[] | null | undefined,
  fallback: PhaseAccess
): PhaseAccess {
  if (!rows?.length) return fallback;
  const canon = normalizePhase(phase);
  const row = rows.find((r) => normalizePhase(r.phase) === canon);
  if (!row) return fallback;
  const blocked = row.state === "locked";
  const approved = row.state === "approved";
  return {
    accessible: !blocked,
    locked: approved,
    blocked,
    reason: row.reason || (blocked ? fallback.reason : undefined),
    stageKey: row.stage_key || fallback.stageKey,
    status: row.status || fallback.status,
    state: row.state,
  };
}

export function shoppablePhasesForStage(
  currentStage: string,
  stages?: ApprovalStageLike[]
): SelectionPhase[] {
  return SELECTION_PHASES.filter((p) => {
    const a = phaseAccessState(p, currentStage, stages);
    return a.accessible && !a.blocked;
  });
}

/* ------------------------------------------------------------------ */
/* Project slug helpers: "12-my-project-title" <-> 12                   */
/* ------------------------------------------------------------------ */

export function projectSlug(id: number | string, title?: string | null): string {
  const name = (title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return name ? `${id}-${name}` : String(id);
}

export function parseProjectSlug(slug: string): number | null {
  const m = String(slug || "").match(/^(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

/* ------------------------------------------------------------------ */
/* Status badge colours                                                 */
/* ------------------------------------------------------------------ */

export function statusTone(status?: string | null): string {
  switch (status) {
    case "approved":
      return "border-emerald-200 bg-emerald-50 text-emerald-800";
    case "overridden":
      return "border-violet-200 bg-violet-50 text-violet-800";
    case "submitted":
    case "under_review":
      return "border-amber-200 bg-amber-50 text-amber-900";
    case "revision_requested":
      return "border-rose-200 bg-rose-50 text-rose-800";
    default:
      return "border-stone-200 bg-stone-100 text-stone-600";
  }
}

/* ------------------------------------------------------------------ */
/* Per-stage display metadata                                           */
/* ------------------------------------------------------------------ */

export type StageMeta = {
  icon: string;
  blurb: string;
  /** Call-to-action text when the client must act in this stage; empty if staff-driven */
  clientAction?: string;
};

export const STAGE_META: Record<ProjectStageKey, StageMeta> = {
  onboarding: { icon: "👋", blurb: "We are setting up your project and confirming your details." },
  tender_contract: {
    icon: "📄",
    blurb: "Review and sign your tender and contract documents.",
    clientAction: "Review contract",
  },
  sof_external: {
    icon: "🏠",
    blurb: "Choose external finishes, cladding, roof, windows, glazing and entry selections. Included in tender — no upgrade charges.",
    clientAction: "Choose SOF selections",
  },
  harvey_norman: {
    icon: "🛋️",
    blurb: "Choose kitchen, bathroom, flooring and internal fittings. Package upgrades apply.",
    clientAction: "Choose internal selections",
  },
  window_selection: {
    icon: "🪟",
    blurb: "Windows are selected as part of SOF.",
    clientAction: "Choose SOF selections",
  },
  sit: {
    icon: "🔍",
    blurb: "SIT is not required for this project.",
    clientAction: "Continue",
  },
  approved_docs: { icon: "✅", blurb: "Your approved documents are being prepared." },
  commencement_letter: { icon: "✉️", blurb: "Your commencement letter is being issued." },
  noc: { icon: "📋", blurb: "Notice of Commencement is being lodged." },
  active_construction: { icon: "🏗️", blurb: "Construction is underway." },
  practical_completion: { icon: "🔑", blurb: "Final checks before handover." },
  handover: { icon: "🎉", blurb: "Your home is ready. Welcome home!" },
};

/** Selection phases a client may shop in right now, given current stage + approvals */
export function openPhasesForStage(
  currentStage: string,
  stages?: ApprovalStageLike[]
): SelectionPhase[] {
  return shoppablePhasesForStage(currentStage, stages);
}
/* ------------------------------------------------------------------ */
/* Client project picker                                                */
/* ------------------------------------------------------------------ */

type ProjectPickable = {
  id: number;
  title?: string;
  updated_at?: string;
  is_active?: boolean;
  client_name?: string;
  package_tier?: "essential" | "luxury" | "premium";
};

/**
 * Choose which project a client portal page should load.
 * Accepts a bare array or a DRF-style `{ results: [...] }` payload.
 * Prefers the most recently updated active project.
 */
const ACTIVE_PROJECT_KEY = "rp:active-project";
export const ACTIVE_PROJECT_EVENT = "reypro:project";

/** The project the client is working in. Pinned so the header bag, pickers and pages all agree. */
export function getActiveProjectId(): number | null {
  try {
    const v = typeof window !== "undefined" ? window.localStorage.getItem(ACTIVE_PROJECT_KEY) : null;
    return v ? Number(v) : null;
  } catch {
    return null;
  }
}

export function clearActiveProjectId() {
  try {
    if (typeof window !== "undefined") window.localStorage.removeItem(ACTIVE_PROJECT_KEY);
  } catch {
    /* storage unavailable */
  }
}

export function setActiveProjectId(id: number | string | null | undefined) {
  if (typeof window === "undefined" || !id) return;
  const next = Number(id);
  if (!next || getActiveProjectId() === next) return;
  try {
    window.localStorage.setItem(ACTIVE_PROJECT_KEY, String(next));
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new CustomEvent(ACTIVE_PROJECT_EVENT, { detail: { id: next } }));
}

export function pickProject<T extends ProjectPickable>(
  list: T[] | { results?: T[] } | null | undefined
): T | null {
  const rows: T[] = Array.isArray(list)
    ? list
    : Array.isArray(list?.results)
      ? list!.results!
      : [];
  if (!rows.length) return null;
  // Honour the project the client is already working in, so the header bag, pickers and pages never
  // disagree when a client has several projects and updated_at keeps changing which one is "latest".
  const pinned = getActiveProjectId();
  const mine = pinned ? rows.find((p: any) => Number(p.id) === pinned) : undefined;
  if (mine) return mine;
  const active = rows.filter((p) => p.is_active !== false);
  const pool = active.length ? active : rows;
  const sorted = [...pool].sort((a, b) => {
    const ta = a.updated_at ? Date.parse(a.updated_at) : 0;
    const tb = b.updated_at ? Date.parse(b.updated_at) : 0;
    return tb - ta;
  });
  const chosen = sorted[0] || null;
  if (chosen) setActiveProjectId((chosen as any).id);
  return chosen;
}
