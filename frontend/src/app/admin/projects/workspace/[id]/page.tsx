"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { OfficePage, Card, Badge, EmptyHint } from "@/components/office/OfficePage";
import { apiFetch, formatMoney, apiFetchAll } from "@/lib/api";

type Project = {
  id: number;
  title: string;
  site_address?: string;
  inclusion_package?: string;
  current_stage?: string;
  progress_percent?: number;
  client?: number | { id: number; email?: string };
  site_supervisor?: number | null;
  brand?: number | { id: number; name?: string };
};

export default function ProjectWorkspacePage() {
  const params = useParams();
  const id = Number(params.id);
  const [project, setProject] = useState<Project | null>(null);
  const [packages, setPackages] = useState<any[]>([]);
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [contracts, setContracts] = useState<any[]>([]);
  const [wf, setWf] = useState<any>(null);
  const [contractStatus, setContractStatus] = useState<any>(null);
  const [variation, setVariation] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [pkgId, setPkgId] = useState("");
  const [tplId, setTplId] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setErr("");
    try {
      // Ask for everything at once; the header still paints as soon as the project arrives
      const projectP = apiFetch<Project>(`/api/supervisor/projects/${id}/`).then((p) => {
        setProject(p);
        return p;
      });
      const [, pkgs, tpls, cons, status, workflow, varn] = await Promise.all([
        projectP,
        apiFetchAll<any>("/api/office/packages/").catch(() => []),
        apiFetchAll<any>("/api/office/workflows/?status=published").catch(() => []),
        apiFetchAll<any>(`/api/office/contracts/?project=${id}`).catch(() => []),
        apiFetch<any>(`/api/office/projects/${id}/contract-status/`).catch(() => null),
        apiFetch<any>(`/api/office/projects/${id}/workflow/`).catch(() => null),
        apiFetch<any>(`/api/office/projects/${id}/variation/`).catch(() => null),
      ]);
      setPackages(Array.isArray(pkgs) ? pkgs : pkgs.results || []);
      setWorkflows(Array.isArray(tpls) ? tpls : tpls.results || []);
      setContracts(Array.isArray(cons) ? cons : cons.results || []);
      setContractStatus(status);
      setWf(workflow);
      setVariation(varn);
    } catch (e: any) {
      setErr(e?.message || String(e));
    }
  }, [id]);

  useEffect(() => {
    if (id) load();
  }, [id, load]);

  async function createAndActivateContract() {
    if (!pkgId) return;
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      // Calculate next version so we never hit unique(project, version)
      const existing = await apiFetchAll<any>(`/api/office/contracts/?project=${id}`);
      const list = Array.isArray(existing) ? existing : existing.results || [];
      const nextVersion =
        Math.max(0, ...list.map((c: any) => Number(c.version) || 0)) + 1;

      const c = await apiFetch<any>("/api/office/contracts/", {
        method: "POST",
        body: JSON.stringify({
          project: id,
          inclusion_package: Number(pkgId),
          status: "draft",
          version: nextVersion,
        }),
      });

      await apiFetch(`/api/office/contracts/${c.id}/activate/`, {
        method: "POST",
        body: "{}",
      });

      setMsg("Contract activated — marketplace unlocked for this package.");
      load();
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  async function applyWorkflow() {
    if (!tplId) return;
    setBusy(true);
    setErr("");
    try {
      const dry = await apiFetch<any>(
        `/api/office/workflows/${tplId}/apply_to_project/`,
        {
          method: "POST",
          body: JSON.stringify({ project_id: id, dry_run: true }),
        }
      );
      if (
        !confirm(
          `Apply workflow with ${dry.phases_to_create?.length || 0} phases?`
        )
      ) {
        setBusy(false);
        return;
      }
      await apiFetch(`/api/office/workflows/${tplId}/apply_to_project/`, {
        method: "POST",
        body: JSON.stringify({ project_id: id, dry_run: false }),
      });
      setMsg("Workflow applied.");
      load();
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!project && !err) {
    return (
      <OfficePage title="Project">
        <p className="text-stone-500">Loading…</p>
      </OfficePage>
    );
  }

  return (
    <OfficePage
      title={project?.title || `Project #${id}`}
      subtitle={
        project?.site_address || "Project workspace — contract, workflow, variation"
      }
      actions={
        <Link href="/admin/projects" className="text-sm text-sky-700 underline">
          All projects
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

      <div className="grid gap-4 md:grid-cols-3">
        <Card title="Status">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-stone-500">Progress</dt>
              <dd className="font-semibold">
                {project?.progress_percent ?? 0}%
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-stone-500">Stage</dt>
              <dd>{project?.current_stage || "—"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-stone-500">Package mirror</dt>
              <dd>{project?.inclusion_package || "—"}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-stone-500">Marketplace</dt>
              <dd>
                {contractStatus?.marketplace_locked ? (
                  <Badge tone="warn">Locked — needs contract</Badge>
                ) : (
                  <Badge tone="ok">
                    {contractStatus?.package || "Open"}
                  </Badge>
                )}
              </dd>
            </div>
          </dl>
        </Card>

        <Card title="1. Inclusion contract">
          <p className="text-xs text-stone-500 mb-3">
            The contract owns the package. Clients only see prices for the
            active contract.
          </p>
          {contracts.filter((c) => c.status === "active").length > 0 ? (
            <ul className="text-sm space-y-1 mb-3">
              {contracts.map((c) => (
                <li key={c.id} className="flex justify-between gap-2">
                  <span>
                    v{c.version} · {c.package_code || c.package_name}
                  </span>
                  <Badge
                    tone={c.status === "active" ? "ok" : "neutral"}
                  >
                    {c.status}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyHint>
              No active contract. Create one to unlock the client marketplace.
            </EmptyHint>
          )}
          <div className="mt-3 flex flex-col gap-2">
            <select
              className="border rounded-lg px-3 py-2 text-sm"
              value={pkgId}
              onChange={(e) => setPkgId(e.target.value)}
            >
              <option value="">Select package…</option>
              {packages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!pkgId || busy}
              onClick={createAndActivateContract}
              className="rounded-lg bg-stone-900 text-white py-2 text-sm font-medium disabled:opacity-50"
            >
              Create & activate contract
            </button>
            {!packages.length && (
              <Link
                href="/admin/packages"
                className="text-xs text-sky-700 underline"
              >
                Create packages first
              </Link>
            )}
          </div>
        </Card>

        <Card title="2. Workflow template">
          <p className="text-xs text-stone-500 mb-3">
            Published template becomes the client My Build / My Progress
            journey.
          </p>
          {wf?.has_workflow ? (
            <div className="text-sm space-y-1 mb-3">
              <div>Phases: {wf.phases?.length || 0}</div>
              <div>
                Client progress: {wf.progress?.client_progress ?? 0}%
              </div>
              <ul className="mt-2 max-h-32 overflow-auto text-xs space-y-1">
                {(wf.phases || []).map((ph: any) => (
                  <li
                    key={ph.id}
                    className="flex justify-between gap-2 border-b border-stone-100 py-1"
                  >
                    <span>{ph.client_label || ph.label}</span>
                    <Badge tone={ph.is_locked ? "neutral" : "ok"}>
                      {ph.status}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <EmptyHint>No workflow on this project yet.</EmptyHint>
          )}
          <div className="mt-3 flex flex-col gap-2">
            <select
              className="border rounded-lg px-3 py-2 text-sm"
              value={tplId}
              onChange={(e) => setTplId(e.target.value)}
            >
              <option value="">Published template…</option>
              {workflows.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} v{t.version}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!tplId || busy}
              onClick={applyWorkflow}
              className="rounded-lg bg-stone-900 text-white py-2 text-sm font-medium disabled:opacity-50"
            >
              Apply workflow
            </button>
            <Link
              href="/admin/workflows"
              className="text-xs text-sky-700 underline"
            >
              Build templates
            </Link>
          </div>
        </Card>
      </div>

      <Card
        title="Variation summary"
        action={
          <button
            type="button"
            className="text-sm text-sky-700 underline"
            onClick={async () => {
              try {
                await apiFetch(`/api/office/projects/${id}/variation/`, {
                  method: "POST",
                  body: "{}",
                });
                setMsg("Variation submitted.");
                load();
              } catch (e: any) {
                setErr(e?.message || String(e));
              }
            }}
          >
            Submit variation
          </button>
        }
      >
        {variation?.breakdown ? (
          <div className="grid sm:grid-cols-3 gap-4 text-sm">
            <div>
              <div className="text-stone-500 text-xs">Colour upgrades</div>
              <div className="text-lg font-semibold">
                {formatMoney(variation.breakdown.colour_total)}
              </div>
            </div>
            <div>
              <div className="text-stone-500 text-xs">Model upgrades</div>
              <div className="text-lg font-semibold">
                {formatMoney(variation.breakdown.model_total)}
              </div>
            </div>
            <div>
              <div className="text-stone-500 text-xs">Total incl. GST</div>
              <div className="text-lg font-semibold">
                {formatMoney(variation.breakdown.total_incl_gst)}
              </div>
            </div>
            <div className="sm:col-span-3 text-xs text-stone-500">
              Status: {variation.variation?.status || "—"}
              {variation.marketplace_locked ? " · marketplace locked" : ""}
            </div>
          </div>
        ) : (
          <EmptyHint>
            No variation data yet. Activate a contract and let the client
            select products.
          </EmptyHint>
        )}
      </Card>
    </OfficePage>
  );
}