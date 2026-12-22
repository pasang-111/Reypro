"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, formatMoney, cn, peekCache, storeCache, apiFetchAll } from "@/lib/api";
import type { ProjectSummary } from "@/lib/types";
import { Badge, Button, EmptyState, Input, Modal, Select, Textarea } from "@/components/ui/primitives";

type BrandOpt = { id: number; name: string; slug: string };
type ClientOpt = {
  id: number;
  email: string;
  first_name?: string;
  last_name?: string;
};

type ProjectForm = {
  title: string;
  brand_id: string;
  client: string;
  lot_number: string;
  site_address: string;
  contract_value: string;
  notes: string;
  is_active: boolean;
};

const emptyForm: ProjectForm = {
  title: "",
  brand_id: "",
  client: "",
  lot_number: "",
  site_address: "",
  contract_value: "",
  notes: "",
  is_active: true,
};

function clientLabel(c: ClientOpt) {
  const n = [c.first_name, c.last_name].filter(Boolean).join(" ").trim();
  return n ? `${n} (${c.email})` : c.email;
}

/** Inclusion: /admin/projects/workspace/[id] or Contracts → Assign inclusion package */
export default function AdminProjectsPage() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [brands, setBrands] = useState<BrandOpt[]>([]);
  const [clients, setClients] = useState<ClientOpt[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectSummary | null>(null);
  const [form, setForm] = useState<ProjectForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ProjectSummary | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 2500);
  };

  // true after the first successful/failed load: later reloads refresh in place, no skeleton flash
  const loadedOnce = useRef(false);
  const PROJ_PATH = "/api/supervisor/projects/";
  const BRAND_PATH = "/api/supervisor/brands/";
  const CLIENT_PATH = "/api/supervisor/clients/?is_active=true";

  const load = useCallback(async () => {
    // Instant paint from cache
    const cP = peekCache<ProjectSummary[] | { results: ProjectSummary[] }>(PROJ_PATH);
    const cB = peekCache<BrandOpt[] | { results: BrandOpt[] }>(BRAND_PATH);
    const cC = peekCache<ClientOpt[] | { results: ClientOpt[] }>(CLIENT_PATH);
    if (cP) {
      setProjects(Array.isArray(cP) ? cP : (cP as any).results || []);
      loadedOnce.current = true;
      setLoading(false);
    }
    if (cB) setBrands(Array.isArray(cB) ? cB : (cB as any).results || []);
    if (cC) setClients(Array.isArray(cC) ? cC : (cC as any).results || []);

    if (!loadedOnce.current) setLoading(true); // skeleton only on the first load
    try {
      const [pData, bData, cData] = await Promise.all([
        apiFetchAll<ProjectSummary[] | { results: ProjectSummary[] }>(PROJ_PATH).catch(() => []),
        apiFetch<BrandOpt[] | { results: BrandOpt[] }>(BRAND_PATH).catch(() => []),
        apiFetchAll<ClientOpt[] | { results: ClientOpt[] }>(CLIENT_PATH).catch(() => []),
      ]);
      setProjects(Array.isArray(pData) ? pData : (pData as any).results || []);
      setBrands(Array.isArray(bData) ? bData : (bData as any).results || []);
      setClients(Array.isArray(cData) ? cData : (cData as any).results || []);
      storeCache(PROJ_PATH, "staff", pData);
      storeCache(BRAND_PATH, "staff", bData);
      storeCache(CLIENT_PATH, "staff", cData);
    } catch {
      if (!loadedOnce.current) setProjects([]);
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    if (!search.trim()) return projects;
    const q = search.toLowerCase();
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        (p.lot_number || "").toLowerCase().includes(q) ||
        (p.client_name || "").toLowerCase().includes(q) ||
        (p.site_address || "").toLowerCase().includes(q)
    );
  }, [projects, search]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setError(null);
    setOpen(true);
  }

  function openEdit(p: ProjectSummary) {
    setEditing(p);
    setForm({
      title: p.title || "",
      brand_id: String((p as any).brand_id || (p as any).brand || ""),
      client: String((p as any).client || (p as any).client_id || ""),
      lot_number: p.lot_number || "",
      site_address: p.site_address || "",
      contract_value: p.contract_value != null ? String(p.contract_value) : "",
      notes: (p as any).notes || "",
      is_active: p.is_active !== false,
    });
    setError(null);
    setOpen(true);
  }

  async function save() {
    if (!form.title.trim()) {
      setError("Title is required");
      return;
    }
    if (!editing && !form.client) {
      setError("Select an existing client. Create the client under Clients first.");
      return;
    }
    if (!editing && !form.brand_id) {
      setError("Brand is required");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        title: form.title.trim(),
        lot_number: form.lot_number.trim(),
        site_address: form.site_address.trim(),
        notes: form.notes.trim(),
        is_active: form.is_active,
      };
      if (form.brand_id) body.brand_id = Number(form.brand_id);
      if (form.client) body.client = Number(form.client);
      if (form.contract_value !== "") body.contract_value = form.contract_value;

      if (editing) {
        await apiFetch(`/api/supervisor/projects/${editing.id}/`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        showToast("Project updated");
      } else {
        await apiFetch("/api/supervisor/projects/", {
          method: "POST",
          body: JSON.stringify(body),
        });
        showToast("Project created");
      }
      setOpen(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function deactivate(p: ProjectSummary) {
    setSaving(true);
    try {
      await apiFetch(`/api/supervisor/projects/${p.id}/`, { method: "DELETE" });
      showToast("Project deleted");
      setConfirmDelete(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <OfficeShell title="All Projects" subtitle="Create, edit and assign builds to existing clients">
      {toast && (
        <div className="fixed right-4 top-20 z-50 animate-fade-up rounded-xl border border-[var(--rc-border)] bg-white px-4 py-2.5 text-sm font-bold shadow-lg">
          {toast}
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          placeholder="Search title, lot, client, address…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-sm"
        />
        <Button className="ml-auto" onClick={openCreate}>
          + New project
        </Button>
        <Link href="/supervisor/dashboard">
          <Button variant="outline">Command Center</Button>
        </Link>
      </div>

      <p className="mb-4 text-sm font-medium text-[var(--rc-muted)]">
        Clients are created under <Link href="/admin/clients" className="font-bold text-[var(--rc-green)] underline">Clients</Link>.
        When creating a project, assign an existing client — no combined “client + project” form.
        {" "}
        To unlock client pricing, use <strong>Assign inclusion</strong> on a row (or{" "}
        <Link href="/admin/contracts" className="font-bold text-[var(--rc-green)] underline">Contracts</Link>
        ).
      </p>

      {loading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-slate-100" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No projects"
          description="Create a client first, then add a project and assign them."
          action={<Button onClick={openCreate}>New project</Button>}
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border-2 border-[var(--rc-border)] bg-white shadow-[0_3px_0_0_#e2e8f0]">
          <table className="w-full text-left text-sm">
            <thead className="border-b-2 border-[var(--rc-border)] bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Project</th>
                <th className="px-4 py-3 font-semibold">Client</th>
                <th className="px-4 py-3 font-semibold">Stage</th>
                <th className="px-4 py-3 font-semibold">Progress</th>
                <th className="px-4 py-3 font-semibold">Contract</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900">{p.title}</div>
                    <div className="text-xs text-slate-400">
                      {[p.lot_number && `Lot ${p.lot_number}`, p.site_address]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{p.client_name || "—"}</td>
                  <td className="px-4 py-3">
                    <Badge tone={p.is_bottleneck ? "rose" : "sky"}>
                      {p.stage_label || p.current_stage?.replace(/_/g, " ")}
                    </Badge>
                    {p.is_active === false && (
                      <span className="ml-2 text-[10px] font-bold uppercase text-rose-500">
                        Inactive
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-[var(--rc-green)]"
                          style={{ width: `${p.progress_percent || 0}%` }}
                        />
                      </div>
                      <span className="text-xs text-slate-500">{p.progress_percent || 0}%</span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {p.contract_value != null ? formatMoney(p.contract_value) : "—"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        className="text-xs font-bold text-[var(--rc-blue)] hover:underline"
                      >
                        Edit
                      </button>
                      <Link
                        href={`/admin/projects/workspace/${p.id}`}
                        className="text-xs font-bold text-emerald-700 hover:underline"
                      >
                        Assign inclusion
                      </Link>
                      <Link
                        href={`/supervisor/projects/${p.id}`}
                        className="text-xs font-bold text-slate-700 hover:underline"
                      >
                        Open
                      </Link>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(p)}
                        className="text-xs font-bold text-rose-500 hover:underline"
                      >
                        Deactivate
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={open}
        onClose={() => !saving && setOpen(false)}
        title={editing ? "Edit project" : "New project"}
      >
        <div className="space-y-3">
          {error && (
            <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
              {error}
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Title *</label>
            <Input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. 42 Sandstone Ridge"
            />
          </div>
          {!editing && (
            <>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">
                  Client *{" "}
                  <span className="font-medium text-slate-400">
                    (must exist — create under Clients first)
                  </span>
                </label>
                <Select
                  value={form.client}
                  onChange={(e) => setForm({ ...form, client: e.target.value })}
                >
                  <option value="">Select client…</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {clientLabel(c)}
                    </option>
                  ))}
                </Select>
                {clients.length === 0 && (
                  <p className="mt-1 text-xs text-amber-700">
                    No clients yet.{" "}
                    <Link href="/admin/clients" className="font-bold underline">
                      Add a client
                    </Link>{" "}
                    first.
                  </p>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">Brand *</label>
                <Select
                  value={form.brand_id}
                  onChange={(e) => setForm({ ...form, brand_id: e.target.value })}
                >
                  <option value="">Select brand…</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </div>
            </>
          )}
          {editing && (
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Reassign client</label>
              <Select
                value={form.client}
                onChange={(e) => setForm({ ...form, client: e.target.value })}
              >
                <option value="">Keep current</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {clientLabel(c)}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Lot number</label>
              <Input
                value={form.lot_number}
                onChange={(e) => setForm({ ...form, lot_number: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Contract value</label>
              <Input
                type="number"
                value={form.contract_value}
                onChange={(e) => setForm({ ...form, contract_value: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Site address</label>
            <Input
              value={form.site_address}
              onChange={(e) => setForm({ ...form, site_address: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Notes</label>
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={2}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} loading={saving}>
              {editing ? "Save changes" : "Create project"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!confirmDelete}
        onClose={() => !saving && setConfirmDelete(null)}
        title="Delete project?"
      >
        <p className="text-sm text-slate-600">
          <strong>{confirmDelete?.title}</strong> will be permanently deleted, including its stages, selections, documents and logs. This cannot be undone.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmDelete(null)} disabled={saving}>
            Cancel
          </Button>
          <Button
            onClick={() => confirmDelete && deactivate(confirmDelete)}
            loading={saving}
            className="!bg-rose-500"
          >
            Delete
          </Button>
        </div>
      </Modal>
    </OfficeShell>
  );
}
