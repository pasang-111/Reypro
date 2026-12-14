"use client";

import { getAccessToken } from "@/lib/auth-storage";

import { useBrandTheme } from "@/context/BrandThemeProvider";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/api";
import {
  STAGE_ORDER,
  STAGE_LABELS,
  projectSlug,
  stageIndex,
} from "@/lib/stages";
import type { KPI, ProjectSummary } from "@/lib/types";
import { API_BASE } from "@/lib/api";

const API = API_BASE;


function authHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const token = getAccessToken("staff");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

type ViewMode = "focus" | "board" | "table";

export function SupervisorCommandCenter() {
  const { activeBrand, setBrands } = useBrandTheme();
  const [kpis, setKpis] = useState<KPI | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [view, setView] = useState<ViewMode>("focus");
  const [stageFilter, setStageFilter] = useState("");
  const [search, setSearch] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createOk, setCreateOk] = useState<string | null>(null);
  const [brandOptions, setBrandOptions] = useState<{ id: number; name: string; slug: string }[]>([]);
  const [form, setForm] = useState({
    client_first_name: "",
    client_last_name: "",
    client_email: "",
    client_phone: "",
    client_password: "",
    title: "",
    lot_number: "",
    site_address: "",
    brand_id: "",
    contract_value: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const brandQ = activeBrand && activeBrand !== "all" ? `&brand__slug=${activeBrand}` : "";
      const stageQ = stageFilter ? `&current_stage=${stageFilter}` : "";
      const searchQ = search ? `&search=${encodeURIComponent(search)}` : "";

      const [kpiRes, projRes, brandRes] = await Promise.all([
        fetch(`${API}/api/supervisor/projects/kpis/?${brandQ.replace(/^&/, "")}`, {
          headers: authHeaders(),
        }),
        fetch(
          `${API}/api/supervisor/projects/?${brandQ}${stageQ}${searchQ}`.replace("?&", "?"),
          { headers: authHeaders() }
        ),
        fetch(`${API}/api/supervisor/brands/`, { headers: authHeaders() }),
      ]);

      if (kpiRes.ok) setKpis(await kpiRes.json());
      if (projRes.ok) {
        const data = await projRes.json();
        setProjects(Array.isArray(data) ? data : data.results || []);
      }
      if (brandRes.ok && setBrands) {
        const brands = await brandRes.json();
        setBrands(Array.isArray(brands) ? brands : brands.results || []);
      }
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  }, [activeBrand, stageFilter, search, setBrands]);

  useEffect(() => {
    load();
  }, [load]);

  // Load brands for the create form
  useEffect(() => {
    fetch(`${API}/api/supervisor/brands/`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        const list = Array.isArray(d) ? d : d.results || [];
        setBrandOptions(list);
        if (list.length && !form.brand_id) {
          setForm((f) => ({ ...f, brand_id: String(list[0].id) }));
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createClientProject() {
    setCreateError(null);
    setCreateOk(null);
    if (!form.client_email.trim()) {
      setCreateError("Client email is required");
      return;
    }
    if (!form.brand_id) {
      setCreateError("Select a brand");
      return;
    }
    setCreating(true);
    try {
      const body: Record<string, unknown> = {
        client_email: form.client_email.trim().toLowerCase(),
        client_first_name: form.client_first_name.trim(),
        client_last_name: form.client_last_name.trim(),
        client_phone: form.client_phone.trim(),
        brand_id: Number(form.brand_id),
        title:
          form.title.trim() ||
          `${[form.client_first_name, form.client_last_name].filter(Boolean).join(" ") || form.client_email} Build`,
        lot_number: form.lot_number.trim(),
        site_address: form.site_address.trim(),
      };
      if (form.client_password.trim()) body.client_password = form.client_password.trim();
      if (form.contract_value.trim()) body.contract_value = form.contract_value.trim();

      const res = await fetch(`${API}/api/supervisor/projects/`, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail =
          data.detail ||
          data.client_email?.[0] ||
          data.brand_id?.[0] ||
          data.title?.[0] ||
          (typeof data === "object" ? JSON.stringify(data) : "Create failed");
        throw new Error(typeof detail === "string" ? detail : "Create failed");
      }
      setCreateOk(
        `Created project #${data.id} for ${data.client_name || form.client_email}` +
          (form.client_password ? "" : " (client password: ChangeMe123!)")
      );
      setForm((f) => ({
        ...f,
        client_first_name: "",
        client_last_name: "",
        client_email: "",
        client_phone: "",
        client_password: "",
        title: "",
        lot_number: "",
        site_address: "",
        contract_value: "",
      }));
      await load();
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : "Create failed");
    } finally {
      setCreating(false);
    }
  }

  const needsAttention = useMemo(() => {
    return projects.filter(
      (p) =>
        p.is_bottleneck ||
        (p as any).pending_approvals > 0 ||
        ["submitted", "under_review", "revision_requested"].includes(
          // approximate — list serializer may expose pending_approvals
          ""
        ) ||
        p.is_bottleneck
    );
  }, [projects]);

  const attentionList = useMemo(() => {
    return [...projects]
      .filter((p) => p.is_bottleneck || (p as any).pending_approvals > 0)
      .sort((a, b) => Number(b.is_bottleneck) - Number(a.is_bottleneck));
  }, [projects]);

  const byStage = useMemo(() => {
    const map: Record<string, ProjectSummary[]> = {};
    for (const key of STAGE_ORDER) map[key] = [];
    for (const p of projects) {
      const k = p.current_stage || "onboarding";
      if (!map[k]) map[k] = [];
      map[k].push(p);
    }
    return map;
  }, [projects]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Command centre
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            What needs you today — then open any build for the full pipeline.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(["focus", "board", "table"] as ViewMode[]).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-xs font-semibold capitalize transition",
                view === v
                  ? "bg-slate-900 text-white"
                  : "bg-white text-slate-600 ring-1 ring-slate-200 hover:ring-slate-300"
              )}
            >
              {v === "focus" ? "Focus" : v === "board" ? "Board" : "Table"}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-xs font-semibold transition",
              showAdvanced
                ? "bg-amber-100 text-amber-900 ring-1 ring-amber-200"
                : "bg-white text-slate-600 ring-1 ring-slate-200"
            )}
          >
            {showAdvanced ? "Advanced on" : "Advanced"}
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setCreateOk(null);
              setCreateOpen(true);
            }}
            className="rounded-full bg-[var(--brand-secondary,#C9A227)] px-3.5 py-1.5 text-xs font-semibold text-slate-900 shadow-sm transition hover:brightness-105"
          >
            + New client & project
          </button>
        </div>
      </div>

      {/* KPI strip — simple */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: "Active builds", value: kpis?.active_builds ?? "—" },
          { label: "Pending approvals", value: kpis?.pending_approvals ?? "—", alert: true },
          { label: "Stalled selections", value: kpis?.stalled_selections ?? "—" },
          { label: "Ready for NOC", value: kpis?.ready_for_noc_commencement ?? "—" },
          { label: "Total projects", value: kpis?.total_projects ?? "—" },
        ].map((k) => (
          <div
            key={k.label}
            className={cn(
              "rounded-2xl border bg-white px-4 py-3 shadow-sm",
              k.alert && Number(k.value) > 0
                ? "border-amber-200 bg-amber-50/50"
                : "border-slate-200"
            )}
          >
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
              {k.label}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
              {loading ? "…" : k.value}
            </div>
          </div>
        ))}
      </div>

      {/* Advanced filters */}
      {showAdvanced && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search lot, client, address…"
            className="min-w-[200px] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
          />
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
          >
            <option value="">All stages</option>
            {STAGE_ORDER.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABELS[s]}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={load}
            className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white"
          >
            Apply
          </button>
        </div>
      )}

      {/* FOCUS view — needs attention first */}
      {view === "focus" && (
        <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Needs attention</h2>
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                {attentionList.length}
              </span>
            </div>
            {attentionList.length === 0 ? (
              <p className="mt-6 text-sm text-slate-400">
                Nothing blocked. All clear for now.
              </p>
            ) : (
              <ul className="mt-4 space-y-2">
                {attentionList.map((p) => (
                  <ProjectRow key={p.id} p={p} highlight />
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900">All active builds</h2>
            <ul className="mt-4 max-h-[28rem] space-y-2 overflow-y-auto">
              {projects.map((p) => (
                <ProjectRow key={p.id} p={p} />
              ))}
              {!loading && projects.length === 0 && (
                <p className="text-sm text-slate-400">No projects match.</p>
              )}
            </ul>
          </section>
        </div>
      )}

      {/* BOARD view */}
      {view === "board" && (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {STAGE_ORDER.slice(0, 8).map((stage) => (
            <div
              key={stage}
              className="w-64 shrink-0 rounded-2xl border border-slate-200 bg-slate-50/80"
            >
              <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2.5">
                <span className="text-xs font-semibold text-slate-700">
                  {STAGE_LABELS[stage]}
                </span>
                <span className="text-[11px] text-slate-400">
                  {(byStage[stage] || []).length}
                </span>
              </div>
              <ul className="space-y-2 p-2">
                {(byStage[stage] || []).map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/supervisor/projects/${projectSlug(p.id, p.title)}`}
                      className={cn(
                        "block rounded-xl border bg-white p-3 text-left shadow-sm transition hover:border-slate-300",
                        p.is_bottleneck ? "border-amber-300" : "border-slate-100"
                      )}
                    >
                      <div className="truncate text-sm font-medium text-slate-900">
                        {p.title}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-400">
                        {p.client_name || p.lot_number || "—"}
                      </div>
                      <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-amber-400/80"
                          style={{ width: `${p.progress_percent || 0}%` }}
                        />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {/* TABLE view */}
      {view === "table" && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Project</th>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Stage</th>
                <th className="px-4 py-3 font-medium">Progress</th>
                <th className="px-4 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {projects.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{p.title}</div>
                    <div className="text-[11px] text-slate-400">{p.site_address}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{p.client_name || "—"}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      {STAGE_LABELS[p.current_stage as keyof typeof STAGE_LABELS] ||
                        p.stage_label ||
                        p.current_stage}
                    </span>
                    {p.is_bottleneck && (
                      <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        Bottleneck
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-slate-600">
                    {p.progress_percent ?? 0}%
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/supervisor/projects/${projectSlug(p.id, p.title)}`}
                      className="text-xs font-semibold text-slate-900 underline-offset-2 hover:underline"
                    >
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create client + project modal */}
      {createOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-slate-900/40"
            onClick={() => !creating && setCreateOpen(false)}
          />
          <div className="relative z-10 w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">New client & project</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Creates a client login (if needed) and opens their build in onboarding.
                </p>
              </div>
              <button
                type="button"
                className="rounded-lg px-2 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                onClick={() => !creating && setCreateOpen(false)}
              >
                ✕
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-slate-600">
                First name
                <input
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.client_first_name}
                  onChange={(e) => setForm({ ...form, client_first_name: e.target.value })}
                />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                Last name
                <input
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.client_last_name}
                  onChange={(e) => setForm({ ...form, client_last_name: e.target.value })}
                />
              </label>
              <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
                Client email *
                <input
                  type="email"
                  required
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.client_email}
                  onChange={(e) => setForm({ ...form, client_email: e.target.value })}
                  placeholder="client@example.com"
                />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                Phone
                <input
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.client_phone}
                  onChange={(e) => setForm({ ...form, client_phone: e.target.value })}
                />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                Temp password
                <input
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.client_password}
                  onChange={(e) => setForm({ ...form, client_password: e.target.value })}
                  placeholder="Default: ChangeMe123!"
                />
              </label>
              <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
                Brand *
                <select
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.brand_id}
                  onChange={(e) => setForm({ ...form, brand_id: e.target.value })}
                >
                  {brandOptions.length === 0 && <option value="">No brands — run seed_demo</option>}
                  {brandOptions.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
                Project title
                <input
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Auto: Client name Build"
                />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                Lot number
                <input
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.lot_number}
                  onChange={(e) => setForm({ ...form, lot_number: e.target.value })}
                />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                Contract value
                <input
                  type="number"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.contract_value}
                  onChange={(e) => setForm({ ...form, contract_value: e.target.value })}
                />
              </label>
              <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
                Site address
                <input
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                  value={form.site_address}
                  onChange={(e) => setForm({ ...form, site_address: e.target.value })}
                />
              </label>
            </div>

            {createError && (
              <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{createError}</p>
            )}
            {createOk && (
              <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{createOk}</p>
            )}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={creating}
                onClick={() => setCreateOpen(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                disabled={creating}
                onClick={createClientProject}
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {creating ? "Creating…" : "Create client & project"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectRow({ p, highlight }: { p: ProjectSummary; highlight?: boolean }) {
  return (
    <Link
      href={`/supervisor/projects/${projectSlug(p.id, p.title)}`}
      className={cn(
        "flex items-center gap-3 rounded-xl border px-3 py-2.5 transition hover:border-slate-300",
        highlight
          ? "border-amber-200 bg-amber-50/40"
          : "border-slate-100 bg-slate-50/50"
      )}
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-xs font-bold text-slate-500 ring-1 ring-slate-200">
        {Math.round(p.progress_percent || 0)}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-slate-900">{p.title}</div>
        <div className="truncate text-[11px] text-slate-400">
          {STAGE_LABELS[p.current_stage as keyof typeof STAGE_LABELS] || p.current_stage}
          {p.client_name ? ` · ${p.client_name}` : ""}
        </div>
      </div>
      {p.is_bottleneck && (
        <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
          Action
        </span>
      )}
    </Link>
  );
}
