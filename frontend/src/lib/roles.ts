/**
 * Canonical role helpers for ReyPro.
 */

export type Role =
  | "admin"
  | "supervisor"
  | "coordinator"
  | "office"
  | "client"
  | "agent"
  | "staff"
  | "";

const ALIASES: Record<string, Role> = {
  admin: "admin",
  supervisor: "supervisor",
  coordinator: "coordinator",
  office: "office",
  client: "client",
  agent: "agent",
  staff: "staff",
  super_admin: "admin",
  system_admin: "admin",
  site_supervisor: "supervisor",
  selection_coordinator: "coordinator",
  office_admin: "office",
  homeowner: "client",
  homeowner_client: "client",
};

export function normalizeRole(raw?: string | null): Role {
  if (raw == null || raw === "") return "";
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ALIASES[key] ?? (key as Role);
}

export function isStaff(role?: string | null): boolean {
  const r = normalizeRole(role);
  return r !== "" && r !== "client" && r !== "agent";
}

export function homeFor(role?: string | null): string {
  const r = normalizeRole(role);
  switch (r) {
    case "client":
    case "agent":
      return "/client";
    case "office":
    case "admin":
      return "/office";
    case "supervisor":
    case "coordinator":
    case "staff":
    default:
      return "/supervisor/dashboard";
  }
}