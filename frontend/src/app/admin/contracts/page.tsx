"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OfficePage, Card, Badge, EmptyHint } from "@/components/office/OfficePage";
import { apiFetch, peekCache, storeCache, apiFetchAll } from "@/lib/api";

type ContractRow = {
  id: number;
  project: number;
  version?: number;
  package_code?: string;
  package_name?: string;
  status: string;
  gst_rate_override?: string | number | null;
};

type PackageOpt = { id: number; name: string; code?: string };
type ProjectOpt = {
  id: number;
  title: string;
  client_name?: string;
  lot_number?: string;
};

import { BulkAssign } from "@/components/admin/OfficeQuickTools";

export default function ContractsPage() {
  const [rows, setRows] = useState<ContractRow[]>([]);
  const [packages, setPackages] = useState<PackageOpt[]>([]);
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  // New contract form
  const [newProjectId, setNewProjectId] = useState("");
  const [newPkgId, setNewPkgId] = useState("");
  const [newGstOverride, setNewGstOverride] = useState("");

  // Amendment form
  const [amendProjectId, setAmendProjectId] = useState("");
  const [amendPkgId, setAmendPkgId] = useState("");
  const [reason, setReason] = useState("");
  const [impact, setImpact] = useState<any>(null);

  const load = useCallback(async () => {
    setErr("");
    const C = "/api/office/contracts/";
    const P = "/api/office/packages/";
    const R = "/api/supervisor/projects/";
    const cC = peekCache(C);
    const cP = peekCache(P);
    const cR = peekCache(R);
    if (cC) setRows(Array.isArray(cC) ? cC : (cC as any)?.results || []);
    if (cP) setPackages(Array.isArray(cP) ? cP : (cP as any)?.results || []);
    if (cR) setProjects(Array.isArray(cR) ? cR : (cR as any)?.results || []);
    try {
      const [cons, pkgs, projs] = await Promise.all([
        apiFetchAll<any>(C).catch(() => []),
        apiFetchAll<any>(P).catch(() => []),
        apiFetchAll<any>(R).catch(() => []),
      ]);
      setRows(Array.isArray(cons) ? cons : cons?.results || []);
      setPackages(Array.isArray(pkgs) ? pkgs : pkgs?.results || []);
      setProjects(Array.isArray(projs) ? projs : projs?.results || []);
      storeCache(C, "staff", cons);
      storeCache(P, "staff", pkgs);
      storeCache(R, "staff", projs);
    } catch (e: any) {
      setErr(e?.message || String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function createAndActivate(e: React.FormEvent) {
    e.preventDefault();
    if (!newProjectId || !newPkgId) return;
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const payload: Record<string, unknown> = {
        project: Number(newProjectId),
        inclusion_package: Number(newPkgId),
        status: "draft",
      };
      if (newGstOverride.trim() !== "") {
        const g = Number(newGstOverride);
        if (Number.isNaN(g) || g < 0 || g > 1) {
          throw new Error("GST override must be between 0 and 1 (e.g. 0.10 for 10%).");
        }
        payload.gst_rate_override = g;
      }
      const c = await apiFetch<any>("/api/office/contracts/", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      await apiFetch(`/api/office/contracts/${c.id}/activate/`, {
        method: "POST",
        body: "{}",
      });
      setMsg(
        `Inclusion package assigned and activated for project #${newProjectId}. Client marketplace is unlocked.`
      );
      setNewProjectId("");
      setNewPkgId("");
      setNewGstOverride("");
      await load();
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  async function activate(id: number) {
    setBusy(true);
    setErr("");
    try {
      await apiFetch(`/api/office/contracts/${id}/activate/`, {
        method: "POST",
        body: "{}",
      });
      setMsg("Contract activated.");
      await load();
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  async function dryRun(e: React.FormEvent) {
    e.preventDefault();
    setImpact(null);
    setErr("");
    try {
      const d = await apiFetch<any>(
        `/api/office/projects/${amendProjectId}/amendments/dry-run/`,
        {
          method: "POST",
          body: JSON.stringify({
            type: "package_change",
            package_id: Number(amendPkgId),
            reason,
          }),
        }
      );
      setImpact(d);
    } catch (e: any) {
      setErr(e?.message || String(e));
    }
  }

  async function applyAmend() {
    if (!impact) return;
    setBusy(true);
    setErr("");
    try {
      await apiFetch(`/api/office/projects/${amendProjectId}/amendments/apply/`, {
        method: "POST",
        body: JSON.stringify({
          type: "package_change",
          package_id: Number(amendPkgId),
          reason,
          client_acknowledgement: { typed_name: "Client Name (portal)" },
          builder_countersigned: true,
        }),
      });
      setImpact(null);
      setMsg("Package change applied.");
      await load();
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  const projectLabel = (p: ProjectOpt) => {
    const bits = [p.title, p.client_name && `· ${p.client_name}`, p.lot_number && `· Lot ${p.lot_number}`]
      .filter(Boolean)
      .join(" ");
    return `#${p.id} ${bits}`;
  };

  return (
    <OfficePage
      title="Contracts & inclusion"
      subtitle="Assign an inclusion package to a project, then activate. Clients only see prices for the active contract."
      actions={
        <Link href="/admin/packages" className="text-sm text-sky-700 underline">
          Manage packages
        </Link>
      }
    >
      {err && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {err}
        </div>
      )}
      {msg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {msg}
        </div>
      )}

      <BulkAssign projects={projects} packages={packages} onDone={load} />

      {/* PRIMARY: assign inclusion */}
      <Card title="Assign inclusion package (new contract)">
        <p className="mb-3 text-xs text-stone-500">
          Pick a project and package, then create &amp; activate. This unlocks the client marketplace for
          that package.
        </p>
        {!packages.length && (
          <EmptyHint>
            No packages yet.{" "}
            <Link href="/admin/packages" className="text-sky-700 underline">
              Create inclusion packages
            </Link>{" "}
            first.
          </EmptyHint>
        )}
        <form onSubmit={createAndActivate} className="mt-2 grid gap-3 md:grid-cols-3 md:items-end">
          <label className="text-sm block">
            Project
            <select
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              value={newProjectId}
              onChange={(e) => setNewProjectId(e.target.value)}
              required
            >
              <option value="">Select project…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectLabel(p)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm block">
            Inclusion package
            <select
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              value={newPkgId}
              onChange={(e) => setNewPkgId(e.target.value)}
              required
            >
              <option value="">Select package…</option>
              {packages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.code ? ` (${p.code})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm block md:col-span-3">
            GST rate override (optional)
            <input
              className="mt-1 w-full max-w-xs rounded-lg border px-3 py-2 text-sm"
              value={newGstOverride}
              onChange={(e) => setNewGstOverride(e.target.value)}
              placeholder="Leave blank = company default (Settings)"
            />
            <span className="mt-1 block text-xs text-stone-500">
              e.g. <strong>0.10</strong> for 10%, <strong>0</strong> for GST-free on this project only. Company default is set under{" "}
              <Link href="/admin/settings" className="text-sky-700 underline">Settings</Link>.
            </span>
          </label>
          <button
            type="submit"
            disabled={busy || !newProjectId || !newPkgId}
            className="rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50 md:col-span-3"
          >
            {busy ? "Working…" : "Create & activate contract"}
          </button>
        </form>
        {newProjectId && (
          <p className="mt-2 text-xs text-stone-500">
            Or open full workspace:{" "}
            <Link
              href={`/admin/projects/workspace/${newProjectId}`}
              className="text-sky-700 underline"
            >
              /admin/projects/workspace/{newProjectId}
            </Link>
          </p>
        )}
      </Card>

      {/* Existing contracts */}
      <Card title="Existing contracts">
        {rows.length === 0 ? (
          <EmptyHint>No contracts yet. Use the form above to assign the first inclusion package.</EmptyHint>
        ) : (
          <ul className="divide-y divide-stone-100">
            {rows.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    Project #{c.project} · v{c.version ?? "—"}
                  </div>
                  <div className="text-xs text-stone-500">
                    {c.package_code || c.package_name || "—"} · {c.status}
                    {c.gst_rate_override != null && c.gst_rate_override !== ""
                      ? ` · GST override ${c.gst_rate_override}`
                      : " · GST company default"}
                  </div>
                </div>
                <Badge tone={c.status === "active" ? "ok" : "neutral"}>{c.status}</Badge>
                <Link
                  href={`/admin/projects/workspace/${c.project}`}
                  className="text-xs text-sky-700 underline"
                >
                  Workspace
                </Link>
                {c.status !== "active" && c.status !== "superseded" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => activate(c.id)}
                    className="rounded bg-emerald-700 px-2 py-1 text-xs text-white disabled:opacity-50"
                  >
                    Activate
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Amendment */}
      <Card title="Change package later (amendment)">
        <p className="mb-3 text-xs text-stone-500">
          Only for projects that already have an active contract. Runs impact analysis first.
        </p>
        <form onSubmit={dryRun} className="grid gap-2 md:grid-cols-4 md:items-end">
          <label className="text-sm block">
            Project
            <select
              className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm"
              value={amendProjectId}
              onChange={(e) => setAmendProjectId(e.target.value)}
              required
            >
              <option value="">Select…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectLabel(p)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm block">
            New package
            <select
              className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm"
              value={amendPkgId}
              onChange={(e) => setAmendPkgId(e.target.value)}
              required
            >
              <option value="">Select…</option>
              {packages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm block md:col-span-2">
            Reason
            <input
              className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </label>
          <button
            type="submit"
            className="rounded-lg bg-stone-900 py-2 text-sm text-white md:col-span-4"
          >
            Run impact analysis
          </button>
        </form>
        {impact && (
          <div className="mt-3 space-y-2 border-t border-stone-100 pt-3 text-sm">
            <div>
              From {impact.from_package} → {impact.to_package} (v{impact.from_version} → v
              {impact.to_version})
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={applyAmend}
              className="rounded-lg bg-emerald-700 px-3 py-2 text-sm text-white disabled:opacity-50"
            >
              Apply package change
            </button>
          </div>
        )}
      </Card>
    </OfficePage>
  );
}
