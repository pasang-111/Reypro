"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { apiFetch, cn, peekCache, storeCache, apiFetchAll } from "@/lib/api";
import { Badge, Button, EmptyState, Input, Modal, Select } from "@/components/ui/primitives";

type UserRow = {
  id: number;
  email: string;
  first_name?: string;
  last_name?: string;
  role?: string;
  profile?: { role: string; is_client?: boolean };
  is_active?: boolean;
  is_staff?: boolean;
  date_joined?: string;
  phone?: string;
};

/** Staff-only roles — clients are managed under Clients admin */
const STAFF_ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: "admin", label: "Admin" },
  { value: "office", label: "Office" },
  { value: "supervisor", label: "Supervisor" },
  { value: "coordinator", label: "Coordinator" },
];

function roleOf(u: UserRow): string {
  return String(u.profile?.role || u.role || "staff");
}

function roleTone(role: string): "emerald" | "sky" | "amber" | "rose" | "slate" | "gold" {
  const r = role.toLowerCase();
  if (r.includes("admin")) return "gold";
  if (r.includes("supervisor")) return "sky";
  if (r.includes("coord")) return "amber";
  if (r.includes("office")) return "slate";
  return "slate";
}

function displayName(u: UserRow) {
  const n = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
  return n || u.email.split("@")[0];
}

function initials(u: UserRow) {
  const a = (u.first_name || "")[0] || "";
  const b = (u.last_name || "")[0] || "";
  return (a + b).toUpperCase() || (u.email[0] || "?").toUpperCase();
}

export function UsersAdmin() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [form, setForm] = useState({
    email: "",
    first_name: "",
    last_name: "",
    role: "supervisor",
    password: "",
    phone: "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<UserRow | null>(null);

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 2500);
  };

  // true after the first successful/failed load: later reloads refresh in place, no skeleton flash
  const loadedOnce = useRef(false);
  const load = useCallback(async () => {
    if (!loadedOnce.current) setLoading(true); // skeleton only on the first load
    const U_PATH = "/api/supervisor/users/";
    const cached = peekCache(U_PATH);
    if (cached) {
      setUsers(Array.isArray(cached) ? cached : (cached as any).results || []);
      loadedOnce.current = true;
      setLoading(false);
    }
    try {
      const data = await apiFetchAll<UserRow[] | { results: UserRow[] }>(
        "/api/supervisor/users/"
      );
      setUsers(Array.isArray(data) ? data : data?.results || []);
      storeCache(U_PATH, "staff", data);
    } catch {
      if (!loadedOnce.current) setUsers([]);
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const rolesPresent = useMemo(() => {
    const s = new Set(users.map((u) => roleOf(u).toLowerCase()));
    return Array.from(s).sort();
  }, [users]);

  const filtered = useMemo(() => {
    return users.filter((u) => {
      if (roleFilter !== "all" && roleOf(u).toLowerCase() !== roleFilter.toLowerCase())
        return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        u.email.toLowerCase().includes(q) ||
        `${u.first_name || ""} ${u.last_name || ""}`.toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter]);

  const stats = useMemo(() => {
    const by: Record<string, number> = {};
    for (const u of users) {
      const r = roleOf(u).toLowerCase();
      by[r] = (by[r] || 0) + 1;
    }
    return by;
  }, [users]);

  function openCreate() {
    setEditing(null);
    setForm({
      email: "",
      first_name: "",
      last_name: "",
      role: "supervisor",
      password: "",
      phone: "",
    });
    setError(null);
    setOpen(true);
  }

  function openEdit(u: UserRow) {
    setEditing(u);
    setForm({
      email: u.email,
      first_name: u.first_name || "",
      last_name: u.last_name || "",
      role: roleOf(u).toLowerCase(),
      password: "",
      phone: u.phone || "",
    });
    setError(null);
    setOpen(true);
  }

  async function saveUser() {
    if (!form.email.trim()) {
      setError("Email is required");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        email: form.email.trim(),
        first_name: form.first_name,
        last_name: form.last_name,
        role: form.role,
        phone: form.phone,
      };
      if (form.password) body.password = form.password;

      if (editing) {
        await apiFetch(`/api/supervisor/users/${editing.id}/`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        showToast("Staff updated");
      } else {
        body.password = form.password; // blank: the server generates one and emails it
        await apiFetch("/api/supervisor/users/", {
          method: "POST",
          body: JSON.stringify(body),
        });
        showToast("Staff created");
      }
      setOpen(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function deactivate(u: UserRow) {
    setSaving(true);
    try {
      await apiFetch(`/api/supervisor/users/${u.id}/`, { method: "DELETE" });
      showToast("Staff deactivated");
      setConfirmDelete(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed right-4 top-20 z-50 animate-fade-up rounded-xl border border-[var(--rc-border)] bg-white px-4 py-2.5 text-sm font-bold shadow-lg">
          {toast}
        </div>
      )}

      <p className="rounded-2xl border-2 border-[var(--rc-border)] bg-white px-4 py-3 text-sm font-medium text-[var(--rc-muted)]">
        This screen manages <strong className="text-[var(--rc-ink)]">staff only</strong> (admin,
        office, supervisor, coordinator). Create clients under{" "}
        <a href="/admin/clients" className="font-bold text-[var(--rc-green)] underline">
          Clients
        </a>
        . <code className="text-xs">createsuperuser</code> accounts are staff/admin, not clients.
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border-2 border-[var(--rc-border)] bg-white px-5 py-4 shadow-[0_3px_0_0_#e2e8f0]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--rc-muted-2)]">
            Staff accounts
          </div>
          <div className="mt-1 font-display text-3xl font-extrabold text-[var(--rc-green)]">
            {users.length}
          </div>
        </div>
        {Object.entries(stats)
          .slice(0, 3)
          .map(([role, count]) => (
            <div
              key={role}
              className="rounded-2xl border-2 border-[var(--rc-border)] bg-white px-5 py-4 shadow-[0_3px_0_0_#e2e8f0]"
            >
              <div className="truncate text-[11px] font-bold uppercase tracking-wider text-[var(--rc-muted-2)]">
                {role.replace(/_/g, " ")}
              </div>
              <div className="mt-1 font-display text-3xl font-extrabold text-[var(--rc-ink)]">
                {count}
              </div>
            </div>
          ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input
          placeholder="Search name or email…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <Select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="max-w-[180px]"
        >
          <option value="all">All roles</option>
          {rolesPresent.map((r) => (
            <option key={r} value={r}>
              {r.replace(/_/g, " ")}
            </option>
          ))}
        </Select>
        <Button className="ml-auto" onClick={openCreate}>
          + New staff
        </Button>
      </div>

      {loading ? (
        <div className="h-48 animate-pulse rounded-2xl bg-[var(--rc-surface-3)]" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No staff users"
          description="Add supervisors, office or admin accounts here. Clients go under Clients."
          action={<Button onClick={openCreate}>Add staff</Button>}
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border-2 border-[var(--rc-border)] bg-white shadow-[0_3px_0_0_#e2e8f0]">
          <table className="w-full text-left text-sm">
            <thead className="border-b-2 border-[var(--rc-border)] bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">User</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((u, i) => {
                const role = roleOf(u);
                return (
                  <tr
                    key={u.id}
                    className="animate-fade-up transition hover:bg-slate-50/80"
                    style={{ animationDelay: `${Math.min(i, 15) * 25}ms` }}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--rc-green-soft)] text-xs font-extrabold text-[var(--rc-green-dark)]">
                          {initials(u)}
                        </div>
                        <div>
                          <div className="font-bold text-[var(--rc-ink)]">{displayName(u)}</div>
                          <div className="text-[11px] text-[var(--rc-muted-2)]">#{u.id}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={roleTone(role) as any}>{role.replace(/_/g, " ")}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      {u.is_active === false ? (
                        <span className="text-xs font-bold text-rose-500">Inactive</span>
                      ) : (
                        <span className="text-xs font-bold text-emerald-600">Active</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[var(--rc-muted)]">{u.email}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEdit(u)}
                        className="mr-2 text-xs font-bold text-[var(--rc-blue)] hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(u)}
                        className="text-xs font-bold text-rose-500 hover:underline"
                      >
                        Deactivate
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={open}
        onClose={() => !saving && setOpen(false)}
        title={editing ? "Edit staff" : "New staff"}
      >
        <div className="space-y-3">
          {error && (
            <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
              {error}
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Email *</label>
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              disabled={!!editing}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">First name</label>
              <Input
                value={form.first_name}
                onChange={(e) => setForm({ ...form, first_name: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Last name</label>
              <Input
                value={form.last_name}
                onChange={(e) => setForm({ ...form, last_name: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Staff role</label>
            <Select
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
            >
              {STAFF_ROLE_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Phone</label>
            <Input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">
              {editing ? "New password (optional)" : "Temp password"}
            </label>
            <Input
              type="password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="Blank: auto-generated and emailed"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={saveUser} loading={saving}>
              {editing ? "Save" : "Create staff"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!confirmDelete}
        onClose={() => !saving && setConfirmDelete(null)}
        title="Deactivate staff?"
      >
        <p className="text-sm text-slate-600">
          <strong>{confirmDelete?.email}</strong> will be deactivated.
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
            Deactivate
          </Button>
        </div>
      </Modal>
    </div>
  );
}
