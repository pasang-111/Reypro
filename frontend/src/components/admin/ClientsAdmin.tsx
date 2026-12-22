"use client";

/**
 * Clients admin — list / create / edit / deactivate client accounts.
 * Detail view lives at /admin/clients/[slug].
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { apiFetch, cn, peekCache, storeCache, apiFetchAll } from "@/lib/api";
import { Badge, Button, EmptyState, Input, Modal } from "@/components/ui/primitives";

type ClientRow = {
  id: number;
  email: string;
  first_name?: string;
  last_name?: string;
  phone?: string;
  notes?: string;
  is_active?: boolean;
  brand_names?: string[];
  brand_ids?: number[];
  project_count?: number;
  date_joined?: string;
  last_login?: string | null;
};

type BrandOption = { id: number; name: string; slug?: string };

function displayName(c: ClientRow) {
  const n = [c.first_name, c.last_name].filter(Boolean).join(" ").trim();
  return n || c.email.split("@")[0];
}

function initials(c: ClientRow) {
  const a = (c.first_name || "")[0] || "";
  const b = (c.last_name || "")[0] || "";
  return (a + b).toUpperCase() || (c.email[0] || "?").toUpperCase();
}

function clientSlug(c: ClientRow) {
  const name = displayName(c)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return name ? `${c.id}-${name}` : String(c.id);
}

const emptyForm = () => ({
  email: "",
  first_name: "",
  last_name: "",
  phone: "",
  notes: "",
  password: "",
  is_active: true,
  brand_ids: [] as number[],
});

export function ClientsAdmin() {
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [brands, setBrands] = useState<BrandOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ClientRow | null>(null);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ClientRow | null>(null);

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 2500);
  };

  // true after the first successful/failed load: later reloads refresh in place, no skeleton flash
  const loadedOnce = useRef(false);
  const load = useCallback(async () => {
    if (!loadedOnce.current) setLoading(true); // skeleton only on the first load
    const C_PATH = "/api/supervisor/clients/";
    const B_PATH = "/api/supervisor/brands/";
    const cC = peekCache(C_PATH);
    const cB = peekCache(B_PATH);
    if (cC) {
      setClients(Array.isArray(cC) ? cC : (cC as any).results || []);
      loadedOnce.current = true;
      setLoading(false);
    }
    if (cB) setBrands(Array.isArray(cB) ? cB : (cB as any).results || []);
    try {
      const [clientData, brandData] = await Promise.all([
        apiFetchAll<ClientRow[] | { results: ClientRow[] }>("/api/supervisor/clients/"),
        apiFetch<BrandOption[] | { results: BrandOption[] }>("/api/supervisor/brands/").catch(
          () => []
        ),
      ]);
      setClients(Array.isArray(clientData) ? clientData : clientData?.results || []);
      const blist = Array.isArray(brandData) ? brandData : (brandData as { results?: BrandOption[] })?.results || [];
      setBrands(blist);
      storeCache(C_PATH, "staff", clientData);
      storeCache(B_PATH, "staff", brandData);
    } catch {
      if (!loadedOnce.current) setClients([]);
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    return clients.filter((c) => {
      if (statusFilter === "active" && c.is_active === false) return false;
      if (statusFilter === "inactive" && c.is_active !== false) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        c.email.toLowerCase().includes(q) ||
        `${c.first_name || ""} ${c.last_name || ""}`.toLowerCase().includes(q) ||
        (c.phone || "").toLowerCase().includes(q) ||
        (c.brand_names || []).some((b) => b.toLowerCase().includes(q))
      );
    });
  }, [clients, search, statusFilter]);

  const stats = useMemo(() => {
    const active = clients.filter((c) => c.is_active !== false).length;
    const withProjects = clients.filter((c) => (c.project_count || 0) > 0).length;
    return { total: clients.length, active, withProjects };
  }, [clients]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm());
    setError(null);
    setOpen(true);
  }

  function openEdit(c: ClientRow) {
    setEditing(c);
    setForm({
      email: c.email,
      first_name: c.first_name || "",
      last_name: c.last_name || "",
      phone: c.phone || "",
      notes: c.notes || "",
      password: "",
      is_active: c.is_active !== false,
      brand_ids: c.brand_ids || [],
    });
    setError(null);
    setOpen(true);
  }

  async function saveClient() {
    if (!form.email.trim()) {
      setError("Email is required");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        email: form.email.trim().toLowerCase(),
        first_name: form.first_name,
        last_name: form.last_name,
        phone: form.phone,
        notes: form.notes,
        is_active: form.is_active,
        brand_ids: form.brand_ids,
      };
      if (form.password) body.password = form.password;

      if (editing) {
        await apiFetch(`/api/supervisor/clients/${editing.id}/`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        showToast("Client updated");
      } else {
        body.password = form.password; // blank: the server generates one and emails it
        await apiFetch("/api/supervisor/clients/", {
          method: "POST",
          body: JSON.stringify(body),
        });
        showToast("Client created");
      }
      setOpen(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function removeClient(c: ClientRow, soft: boolean) {
    setSaving(true);
    setError(null);
    try {
      const qs = soft ? "?soft=true" : "";
      await apiFetch(`/api/supervisor/clients/${c.id}/${qs}`, { method: "DELETE" });
      showToast(soft ? "Client deactivated" : "Client deleted");
      setConfirmDelete(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setSaving(false);
    }
  }

  function toggleBrand(id: number) {
    setForm((f) => ({
      ...f,
      brand_ids: f.brand_ids.includes(id)
        ? f.brand_ids.filter((x) => x !== id)
        : [...f.brand_ids, id],
    }));
  }

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed right-4 top-20 z-50 animate-fade-up rounded-xl border border-[var(--rc-border)] bg-white px-4 py-2.5 text-sm font-bold shadow-lg">
          {toast}
        </div>
      )}

      <p className="rounded-2xl border-2 border-[var(--rc-border)] bg-white px-4 py-3 text-sm font-medium text-[var(--rc-muted)]">
        Client accounts for the selection portal. Assign brands, open their project detail, or
        manage staff under{" "}
        <Link href="/admin/users" className="font-bold text-[var(--rc-green)] underline">
          Users
        </Link>
        .
      </p>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border-2 border-[var(--rc-border)] bg-white px-5 py-4 shadow-[0_3px_0_0_#e2e8f0]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--rc-muted-2)]">
            Clients
          </div>
          <div className="mt-1 font-display text-3xl font-extrabold text-[var(--rc-green)]">
            {stats.total}
          </div>
        </div>
        <div className="rounded-2xl border-2 border-[var(--rc-border)] bg-white px-5 py-4 shadow-[0_3px_0_0_#e2e8f0]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--rc-muted-2)]">
            Active
          </div>
          <div className="mt-1 font-display text-3xl font-extrabold text-[var(--rc-ink)]">
            {stats.active}
          </div>
        </div>
        <div className="rounded-2xl border-2 border-[var(--rc-border)] bg-white px-5 py-4 shadow-[0_3px_0_0_#e2e8f0]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--rc-muted-2)]">
            With projects
          </div>
          <div className="mt-1 font-display text-3xl font-extrabold text-[var(--rc-ink)]">
            {stats.withProjects}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input
          placeholder="Search name, email, phone, brand…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="rounded-xl border-2 border-[var(--rc-border)] bg-white px-3 py-2 text-sm font-medium"
        >
          <option value="all">All status</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </select>
        <Button className="ml-auto" onClick={openCreate}>
          + New client
        </Button>
      </div>

      {loading ? (
        <div className="h-48 animate-pulse rounded-2xl bg-[var(--rc-surface-3)]" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No clients"
          description="Create a client account, then assign them to a project."
          action={<Button onClick={openCreate}>Add client</Button>}
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border-2 border-[var(--rc-border)] bg-white shadow-[0_3px_0_0_#e2e8f0]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--rc-border)] bg-[var(--rc-surface-2)] text-[11px] font-bold uppercase tracking-wider text-[var(--rc-muted-2)]">
              <tr>
                <th className="px-4 py-3">Client</th>
                <th className="hidden px-4 py-3 sm:table-cell">Phone</th>
                <th className="hidden px-4 py-3 md:table-cell">Brands</th>
                <th className="px-4 py-3">Projects</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr
                  key={c.id}
                  className="border-b border-[var(--rc-border)] last:border-0 hover:bg-[var(--rc-surface-2)]/60"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--rc-green)]/15 text-sm font-bold text-[var(--rc-green)]">
                        {initials(c)}
                      </div>
                      <div className="min-w-0">
                        <Link
                          href={`/admin/clients/${clientSlug(c)}`}
                          className="font-semibold text-[var(--rc-ink)] hover:underline"
                        >
                          {displayName(c)}
                        </Link>
                        <div className="truncate text-xs text-[var(--rc-muted)]">{c.email}</div>
                      </div>
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 text-[var(--rc-muted)] sm:table-cell">
                    {c.phone || "—"}
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {(c.brand_names || []).length === 0 ? (
                        <span className="text-xs text-[var(--rc-muted)]">—</span>
                      ) : (
                        (c.brand_names || []).map((b) => (
                          <Badge key={b} className="bg-stone-100 text-stone-700">
                            {b}
                          </Badge>
                        ))
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-semibold tabular-nums">
                    {c.project_count ?? 0}
                  </td>
                  <td className="px-4 py-3">
                    <Badge
                      className={
                        c.is_active === false
                          ? "bg-rose-50 text-rose-700"
                          : "bg-emerald-50 text-emerald-800"
                      }
                    >
                      {c.is_active === false ? "Inactive" : "Active"}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Link href={`/admin/clients/${clientSlug(c)}`}>
                        <Button variant="ghost" className="text-xs">
                          Open
                        </Button>
                      </Link>
                      <Button variant="ghost" className="text-xs" onClick={() => openEdit(c)}>
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        className="text-xs text-rose-600"
                        onClick={() => setConfirmDelete(c)}
                      >
                        {c.is_active === false ? "Delete" : "Deactivate"}
                      </Button>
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
        title={editing ? "Edit client" : "New client"}
      >
        <div className="space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {error}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-semibold">First name</span>
              <Input
                value={form.first_name}
                onChange={(e) => setForm((f) => ({ ...f, first_name: e.target.value }))}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-semibold">Last name</span>
              <Input
                value={form.last_name}
                onChange={(e) => setForm((f) => ({ ...f, last_name: e.target.value }))}
              />
            </label>
          </div>
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">Email *</span>
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              disabled={!!editing}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">Phone</span>
            <Input
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">
              Password {editing ? "(leave blank to keep)" : ""}
            </span>
            <Input
              type="password"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
              placeholder={editing ? "••••••••" : "Blank: auto-generated and emailed"}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">Notes</span>
            <textarea
              className="min-h-[72px] w-full rounded-xl border-2 border-[var(--rc-border)] px-3 py-2 text-sm"
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </label>
          {brands.length > 0 && (
            <div>
              <div className="mb-2 text-sm font-semibold">Brands</div>
              <div className="flex flex-wrap gap-2">
                {brands.map((b) => {
                  const on = form.brand_ids.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => toggleBrand(b.id)}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-semibold transition",
                        on
                          ? "border-stone-900 bg-stone-900 text-white"
                          : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
                      )}
                    >
                      {b.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {editing && (
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
              />
              Active account
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={saveClient} disabled={saving}>
              {saving ? "Saving…" : editing ? "Save changes" : "Create client"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!confirmDelete}
        onClose={() => !saving && setConfirmDelete(null)}
        title="Remove client?"
      >
        {confirmDelete && (
          <div className="space-y-4">
            <p className="text-sm text-[var(--rc-muted)]">
              <strong className="text-[var(--rc-ink)]">{displayName(confirmDelete)}</strong> (
              {confirmDelete.email})
              {(confirmDelete.project_count || 0) > 0
                ? ` has ${confirmDelete.project_count} project(s). Prefer soft-deactivate so history is kept.`
                : " can be deactivated or permanently deleted."}
            </p>
            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {error}
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmDelete(null)} disabled={saving}>
                Cancel
              </Button>
              <Button
                variant="ghost"
                className="text-amber-700"
                disabled={saving}
                onClick={() => removeClient(confirmDelete, true)}
              >
                Deactivate
              </Button>
              <Button
                className="bg-rose-600 text-white hover:bg-rose-700"
                disabled={saving}
                onClick={() => removeClient(confirmDelete, false)}
              >
                Delete permanently
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default ClientsAdmin;
