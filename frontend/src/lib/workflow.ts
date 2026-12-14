/**
 * Sequential stage gate — which stages are unlocked based on prior approvals.
 * Single source used by CheckpointRail, JourneyPath, StepJourney, and staff UIs.
 */
import {
  STAGE_LABELS,
  STAGE_ORDER,
  type ProjectStageKey,
  type StageStatus,
} from "@/lib/stages";

export type GateStatus = "locked" | "open" | "done";

export type StageGateMap = Record<string, GateStatus>;

/** Per-stage lock detail used by CheckpointRail / JourneyPath (API-shaped). */
export type StageGateEntry = {
  unlocked: boolean;
  blocked_by?: string | null;
  status?: string;
  /** open | locked | done */
  state?: GateStatus;
};

export type StageGate = Record<string, StageGateEntry>;

export type WorkflowStageRow = {
  stage_key: string;
  status?: string | null;
  is_locked?: boolean;
  lock_override?: string;
  feedback?: string;
  submitted_at?: string | null;
  reviewed_at?: string | null;
};

export type WorkflowProject = {
  id?: number;
  title?: string;
  current_stage?: string;
  progress_percent?: number;
  approval_stages?: WorkflowStageRow[];
  stage_gate?: StageGate;
};

export function stageLabel(key?: string | null): string {
  if (!key) return "";
  return STAGE_LABELS[key as ProjectStageKey] || String(key).replace(/_/g, " ");
}

export function isDone(status?: string | null): boolean {
  const s = (status || "").toLowerCase();
  return s === "approved" || s === "overridden" || s === "completed" || s === "done";
}

/**
 * Build a map of stage_key → locked | open | done.
 * A stage is open when every previous stage is approved/overridden/done,
 * or it is the first stage.
 */
export function computeGate(
  stages: Array<{ stage_key: string; status?: string | null }>
): StageGateMap {
  const byKey = new Map(
    stages.map((s) => [s.stage_key, (s.status || "").toLowerCase()])
  );
  const gate: StageGateMap = {};
  let previousDone = true;

  for (const key of STAGE_ORDER) {
    const status = byKey.get(key) || "pending";
    const done = isDone(status);
    if (!previousDone) {
      gate[key] = "locked";
    } else if (done) {
      gate[key] = "done";
    } else {
      gate[key] = "open";
    }
    previousDone = done;
  }

  for (const s of stages) {
    if (!(s.stage_key in gate)) {
      gate[s.stage_key] = "open";
    }
  }
  return gate;
}

export function isStageUnlocked(
  stageKey: string,
  stages: Array<{ stage_key: string; status?: string | null }>
): boolean {
  const g = computeGate(stages);
  return g[stageKey] === "open" || g[stageKey] === "done";
}

/**
 * Rich gate map for UI: unlocked + blocked_by (previous stage key).
 * Prefer project.stage_gate from API when present; otherwise derive from approval_stages.
 */
export function gateFor(project: WorkflowProject | null | undefined): StageGate {
  if (project?.stage_gate && typeof project.stage_gate === "object") {
    const fromApi: StageGate = {};
    for (const [k, v] of Object.entries(project.stage_gate)) {
      if (v && typeof v === "object") {
        fromApi[k] = {
          unlocked: !!(v as StageGateEntry).unlocked,
          blocked_by: (v as StageGateEntry).blocked_by ?? null,
          status: (v as StageGateEntry).status,
          state: (v as StageGateEntry).state,
        };
      }
    }
    // Ensure every STAGE_ORDER key exists
    for (const key of STAGE_ORDER) {
      if (!(key in fromApi)) {
        fromApi[key] = { unlocked: key === STAGE_ORDER[0], blocked_by: null };
      }
    }
    return fromApi;
  }

  const stages = project?.approval_stages || [];
  const byKey = new Map(stages.map((s) => [s.stage_key, s]));
  const simple = computeGate(stages);
  const gate: StageGate = {};
  let prevKey: string | null = null;

  for (const key of STAGE_ORDER) {
    const row = byKey.get(key);
    const status = row?.status || "pending";
    const simpleState = simple[key] || "locked";
    const unlocked = simpleState === "open" || simpleState === "done";
    // Admin lock_override "unlocked" wins; "locked" forces closed unless done
    const override = (row?.lock_override || "").toLowerCase();
    let finalUnlocked = unlocked;
    if (override === "unlocked") finalUnlocked = true;
    if (override === "locked" && !isDone(status)) finalUnlocked = false;
    if (row?.is_locked && status === "pending" && override !== "unlocked") {
      // respect sequential: still locked if previous not done
      if (simpleState === "locked") finalUnlocked = false;
    }

    gate[key] = {
      unlocked: finalUnlocked,
      blocked_by: finalUnlocked ? null : prevKey,
      status: String(status),
      state: isDone(status) ? "done" : finalUnlocked ? "open" : "locked",
    };
    prevKey = key;
  }

  for (const s of stages) {
    if (!(s.stage_key in gate)) {
      gate[s.stage_key] = {
        unlocked: true,
        blocked_by: null,
        status: String(s.status || "pending"),
        state: "open",
      };
    }
  }
  return gate;
}

/**
 * Progress from how many stages are cleared (approved/overridden), sequential.
 * Prefer this over a stale progress_percent when stages are fully approved.
 */
export function progressFromStages(
  stages?: Array<{ stage_key?: string; key?: string; status?: string | null }> | null,
  fallbackPercent?: number
): number {
  if (!stages?.length) {
    return typeof fallbackPercent === "number" ? fallbackPercent : 0;
  }
  const byKey = new Map(
    stages.map((s) => [(s.stage_key || s.key || "") as string, (s.status || "").toLowerCase()])
  );
  let cleared = 0;
  for (const key of STAGE_ORDER) {
    if (isDone(byKey.get(key))) cleared += 1;
    else break; // sequential: stop at first incomplete
  }
  // If later stages were approved out of order, still count all approved for a fair bar
  const anyApproved = STAGE_ORDER.filter((k) => isDone(byKey.get(k))).length;
  const sequential = Math.round((cleared / STAGE_ORDER.length) * 100);
  const loose = Math.round((anyApproved / STAGE_ORDER.length) * 100);
  // Use the higher of sequential-prefix vs total approved so "everything approved" → 100
  const computed = Math.max(sequential, loose);
  if (computed === 0 && typeof fallbackPercent === "number") return fallbackPercent;
  return Math.min(100, computed);
}

/** Resolve display percent: recompute when stages exist so bar is never stuck at seed 42%. */
export function resolveProgressPercent(project: {
  progress_percent?: number | null;
  approval_stages?: Array<{ stage_key?: string; key?: string; status?: string | null }>;
} | null | undefined): number {
  if (!project) return 0;
  if (project.approval_stages?.length) {
    return progressFromStages(project.approval_stages, project.progress_percent ?? 0);
  }
  return project.progress_percent ?? 0;
}

export type { StageStatus, ProjectStageKey };
