"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, formatMoney, unwrap, peekCache, storeCache, apiFetchAll } from "@/lib/api";
import { Button, Modal } from "@/components/ui/primitives";

type Avail = "included" | "upgrade" | "unavailable";
const PACKAGES = ["essential", "luxury", "premium"] as const;
type Pkg = (typeof PACKAGES)[number];

type Finish = {
  id: number;
  group: number;
  name: string;
  slug: string;
  swatch: string;
  essential_availability: Avail;
  essential_lump_sum: string;
  luxury_availability: Avail;
  luxury_lump_sum: string;
  premium_availability: Avail;
  premium_lump_sum: string;
  is_active: boolean;
  sort_order: number;
};

type Group = {
  id: number;
  key: string;
  name: string;
  description: string;
  categories: number[];
  mandatory_consistency: boolean;
  allow_mixing: boolean;
  is_active: boolean;
  sort_order: number;
  finishes: Finish[];
};

type Category = {
  id: number;
  /** API field — SelectionCategory uses `label`, not `name` */
  label: string;
  name?: string;
  parent?: number | null;
  phase?: string;
  is_active?: boolean;
  sort_order?: number;
};

const inputCls = "mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-500 focus:outline-none";

const emptyGroup = (): Partial<Group> => ({
  name: "", description: "", categories: [], mandatory_consistency: true,
  allow_mixing: false, is_active: true, sort_order: 0,
});

const emptyFinish = (group: number): Partial<Finish> => ({
  group, name: "", swatch: "#888888",
  essential_availability: "upgrade", essential_lump_sum: "0",
  luxury_availability: "upgrade", luxury_lump_sum: "0",
  premium_availability: "included", premium_lump_sum: "0",
  is_active: true, sort_order: 0,
});

function priceCell(f: Finish, p: Pkg) {
  const a = f[`${p}_availability`];
  if (a === "included") return <span className="text-emerald-700">Included</span>;
  if (a === "unavailable") return <span className="text-stone-400">Unavailable</span>;
  return <span className="text-amber-700">+{formatMoney(f[`${p}_lump_sum`])}</span>;
}

export default function ColoursAdminPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showInactive, setShowInactive] = useState(false);

  const [groupForm, setGroupForm] = useState<Partial<Group> | null>(null);
  const [finishForm, setFinishForm] = useState<Partial<Finish> | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ kind: "group" | "finish"; id: number; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  // true after the first successful/failed load: later reloads refresh in place, no skeleton flash
  const loadedOnce = useRef(false);
  const load = useCallback(async () => {
    if (!loadedOnce.current) setLoading(true); // skeleton only on the first load
    const PATH = "/api/office/colour-groups/";
    const cached = peekCache(PATH);
    if (cached) {
      setGroups(unwrap<Group>(cached));
      loadedOnce.current = true;
      setLoading(false);
    }
    try {
      const data = await apiFetchAll(PATH);
      setGroups(unwrap<Group>(data));
      storeCache(PATH, "staff", data);
      setError("");
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // SelectionCategory API returns `label` (not name). Normalise so the dialog always lists them.
    (async () => {
      const endpoints = [
        "/api/supervisor/selection-categories/?include_inactive=1",
        "/api/office/selection-categories/?include_inactive=1",
      ];
      for (const url of endpoints) {
        try {
          const d = await apiFetch(url);
          const rows = unwrap<any>(d).map((c: any) => ({
            id: Number(c.id),
            label: String(c.label || c.name || c.key || `Category #${c.id}`),
            name: String(c.label || c.name || ""),
            parent: c.parent ?? null,
            phase: c.phase || "",
            is_active: c.is_active !== false,
            sort_order: c.sort_order ?? 0,
          }));
          if (rows.length) {
            setCategories(rows);
            return;
          }
          // empty but successful — still set so UI can say "none found"
          setCategories(rows);
          return;
        } catch {
          /* try next endpoint */
        }
      }
      setCategories([]);
    })();
  }, [load]);

  const visibleGroups = useMemo(
    () => groups.filter((g) => showInactive || g.is_active),
    [groups, showInactive]
  );

  function closeForms() {
    setGroupForm(null);
    setFinishForm(null);
    setConfirmDelete(null);
    setFormError("");
  }

  async function saveGroup() {
    if (!groupForm) return;
    setSaving(true);
    setFormError("");
    const { finishes, ...body } = groupForm as Group;
    try {
      await apiFetch(groupForm.id ? `/api/office/colour-groups/${groupForm.id}/` : "/api/office/colour-groups/", {
        method: groupForm.id ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      closeForms();
      load();
    } catch (e: any) {
      setFormError(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  async function saveFinish() {
    if (!finishForm) return;
    setSaving(true);
    setFormError("");
    try {
      await apiFetch(finishForm.id ? `/api/office/colour-finishes/${finishForm.id}/` : "/api/office/colour-finishes/", {
        method: finishForm.id ? "PATCH" : "POST",
        body: JSON.stringify(finishForm),
      });
      closeForms();
      load();
    } catch (e: any) {
      setFormError(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  async function doDelete() {
    if (!confirmDelete) return;
    setSaving(true);
    setFormError("");
    try {
      const path = confirmDelete.kind === "group" ? "colour-groups" : "colour-finishes";
      await apiFetch(`/api/office/${path}/${confirmDelete.id}/`, { method: "DELETE" });
      closeForms();
      load();
    } catch (e: any) {
      setFormError(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(kind: "group" | "finish", id: number, is_active: boolean) {
    try {
      const path = kind === "group" ? "colour-groups" : "colour-finishes";
      await apiFetch(`/api/office/${path}/${id}/`, { method: "PATCH", body: JSON.stringify({ is_active }) });
      load();
    } catch (e: any) {
      setError(e?.message || String(e));
    }
  }

  const g = groupForm;
  const f = finishForm;

  return (
    <OfficeShell
      title="Colour & Finish Management"
      subtitle="Lump-sum pricing · mandatory consistency · product groups · package availability"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-stone-600">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          Show inactive
        </label>
        <Button onClick={() => setGroupForm(emptyGroup())}>+ Add colour group</Button>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>
      )}

      {loading ? (
        <div className="py-12 text-center text-sm text-stone-500">Loading colour groups…</div>
      ) : !visibleGroups.length ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-6 py-12 text-center text-sm text-stone-600">
          No colour groups yet. Create a group (e.g. Tapware, Door hardware), then add its finishes and package pricing.
        </div>
      ) : (
        <div className="space-y-6">
          {visibleGroups.map((grp) => {
            const finishes = grp.finishes.filter((x) => showInactive || x.is_active);
            return (
              <section key={grp.id} className={`overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm ${grp.is_active ? "" : "opacity-60"}`}>
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold">{grp.name}</h2>
                      <span className="font-mono text-xs text-stone-400">{grp.key}</span>
                      {grp.mandatory_consistency ? (
                        <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-semibold text-white">Mandatory consistency</span>
                      ) : (
                        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] text-stone-600">Mixing allowed</span>
                      )}
                      {!grp.is_active && <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[10px] text-stone-600">Inactive</span>}
                    </div>
                    {grp.description && <p className="mt-1 text-xs text-stone-500">{grp.description}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setFinishForm(emptyFinish(grp.id))}>+ Finish</Button>
                    <Button size="sm" variant="ghost" onClick={() => setGroupForm({ ...grp })}>Edit</Button>
                    <Button size="sm" variant="ghost" onClick={() => toggleActive("group", grp.id, !grp.is_active)}>
                      {grp.is_active ? "Deactivate" : "Activate"}
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => setConfirmDelete({ kind: "group", id: grp.id, name: grp.name })}>Delete</Button>
                  </div>
                </header>

                {!finishes.length ? (
                  <p className="px-4 py-6 text-sm text-stone-500">No finishes in this group yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-stone-50 text-xs text-stone-500">
                        <tr>
                          <th className="px-4 py-2 font-semibold">Finish</th>
                          <th className="px-4 py-2 font-semibold">Essential</th>
                          <th className="px-4 py-2 font-semibold">Luxury</th>
                          <th className="px-4 py-2 font-semibold">Premium</th>
                          <th className="px-4 py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {finishes.map((fin) => (
                          <tr key={fin.id} className={fin.is_active ? "" : "opacity-50"}>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <span className="h-6 w-6 shrink-0 rounded-full border border-stone-200 shadow-inner" style={{ background: fin.swatch || "transparent" }} />
                                <span className="font-medium">{fin.name}</span>
                                {!fin.is_active && <span className="text-xs text-stone-400">(inactive)</span>}
                              </div>
                            </td>
                            {PACKAGES.map((p) => (
                              <td key={p} className="px-4 py-3 whitespace-nowrap">{priceCell(fin, p)}</td>
                            ))}
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <button className="mr-3 text-xs text-sky-700 hover:underline" onClick={() => setFinishForm({ ...fin })}>Edit</button>
                              <button className="mr-3 text-xs text-stone-600 hover:underline" onClick={() => toggleActive("finish", fin.id, !fin.is_active)}>
                                {fin.is_active ? "Deactivate" : "Activate"}
                              </button>
                              <button className="text-xs text-red-700 hover:underline" onClick={() => setConfirmDelete({ kind: "finish", id: fin.id, name: fin.name })}>Delete</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      <p className="mt-4 text-xs text-stone-500">
        Lump sum is charged once per project colour group, never per product. Only “Upgrade” availability carries a charge.
      </p>

      {/* Group create / edit */}
      <Modal
        open={!!g}
        onClose={closeForms}
        title={g?.id ? "Edit colour group" : "New colour group"}
        wide
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={closeForms}>Cancel</Button>
            <Button loading={saving} onClick={saveGroup} disabled={!g?.name?.trim()}>Save</Button>
          </div>
        }
      >
        {g && (
          <div className="space-y-4">
            {formError && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{formError}</div>}
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-sm">Name
                <input className={inputCls} value={g.name || ""} onChange={(e) => setGroupForm({ ...g, name: e.target.value })} placeholder="Tapware" autoFocus />
              </label>
              <label className="text-sm">Key <span className="text-xs text-stone-400">(auto from name if blank; fixed once saved)</span>
                <input className={`${inputCls} font-mono`} value={g.key || ""} disabled={!!g.id} onChange={(e) => setGroupForm({ ...g, key: e.target.value })} placeholder="tapware" />
              </label>
            </div>
            <label className="block text-sm">Description
              <textarea className={inputCls} rows={2} value={g.description || ""} onChange={(e) => setGroupForm({ ...g, description: e.target.value })} />
            </label>
            <div className="flex flex-wrap gap-6 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={!!g.mandatory_consistency} onChange={(e) => setGroupForm({ ...g, mandatory_consistency: e.target.checked })} />
                Mandatory consistency (one finish across the group)
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={!!g.allow_mixing} onChange={(e) => setGroupForm({ ...g, allow_mixing: e.target.checked })} />
                Office may authorise mixing
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={!!g.is_active} onChange={(e) => setGroupForm({ ...g, is_active: e.target.checked })} />
                Active
              </label>
            </div>
            <label className="block text-sm">Sort order
              <input type="number" min={0} className={`${inputCls} max-w-[8rem]`} value={g.sort_order ?? 0} onChange={(e) => setGroupForm({ ...g, sort_order: Number(e.target.value) || 0 })} />
            </label>
            <div>
              <div className="text-sm font-medium text-stone-800">Applies to selection categories</div>
              <p className="mt-0.5 text-xs text-stone-500">
                Tick the categories this colour group covers. Subcategories are indented under their parent.
              </p>
              {!categories.length ? (
                <p className="mt-2 rounded-lg border border-dashed border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-500">
                  No categories found. Create them under <strong>Categories</strong> first, then reopen this dialog.
                </p>
              ) : (
                <div className="mt-2 grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-stone-200 p-2 sm:grid-cols-2">
                  {[...categories]
                    .sort((a, b) => {
                      // Parents first, then children under parent order
                      const ap = a.parent ? 1 : 0;
                      const bp = b.parent ? 1 : 0;
                      if (ap !== bp) return ap - bp;
                      return (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.label.localeCompare(b.label);
                    })
                    .map((c) => {
                      const on = (g.categories || []).includes(c.id);
                      const parent = c.parent ? categories.find((p) => p.id === c.parent) : null;
                      const title = parent ? `${parent.label} → ${c.label}` : c.label;
                      return (
                        <label
                          key={c.id}
                          className={`flex items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-stone-50 ${c.parent ? "ml-3" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setGroupForm({
                                ...g,
                                categories: on
                                  ? (g.categories || []).filter((x) => x !== c.id)
                                  : [...(g.categories || []), c.id],
                              })
                            }
                          />
                          <span
                            className={c.is_active === false ? "text-stone-400" : "text-stone-800"}
                            title={title}
                          >
                            {c.parent ? `↳ ${c.label}` : c.label}
                            {c.phase ? (
                              <span className="ml-1 text-[10px] uppercase tracking-wide text-stone-400">
                                {c.phase}
                              </span>
                            ) : null}
                            {c.is_active === false ? (
                              <span className="ml-1 text-[10px] text-stone-400">(inactive)</span>
                            ) : null}
                          </span>
                        </label>
                      );
                    })}
                </div>
              )}
              {(g.categories || []).length > 0 && (
                <p className="mt-1 text-xs text-stone-500">
                  {(g.categories || []).length} categor{(g.categories || []).length === 1 ? "y" : "ies"} selected
                </p>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Finish create / edit */}
      <Modal
        open={!!f}
        onClose={closeForms}
        title={f?.id ? "Edit finish" : "New finish"}
        wide
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={closeForms}>Cancel</Button>
            <Button loading={saving} onClick={saveFinish} disabled={!f?.name?.trim()}>Save</Button>
          </div>
        }
      >
        {f && (
          <div className="space-y-4">
            {formError && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{formError}</div>}
            <div className="grid gap-3 md:grid-cols-[1fr_auto_auto]">
              <label className="text-sm">Name
                <input className={inputCls} value={f.name || ""} onChange={(e) => setFinishForm({ ...f, name: e.target.value })} placeholder="Brushed Gold" autoFocus />
              </label>
              <label className="text-sm">Swatch
                <div className="mt-1 flex items-center gap-2">
                  <input type="color" className="h-10 w-12 rounded-lg border border-stone-300" value={/^#[0-9a-fA-F]{6}$/.test(f.swatch || "") ? f.swatch : "#888888"} onChange={(e) => setFinishForm({ ...f, swatch: e.target.value })} />
                  <input className="w-24 rounded-lg border border-stone-300 px-2 py-2 font-mono text-sm" value={f.swatch || ""} onChange={(e) => setFinishForm({ ...f, swatch: e.target.value })} />
                </div>
              </label>
              <label className="text-sm">Group
                <select className={inputCls} value={f.group} onChange={(e) => setFinishForm({ ...f, group: Number(e.target.value) })}>
                  {groups.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
            </div>

            <div className="overflow-x-auto rounded-xl border border-stone-200">
              <table className="w-full text-sm">
                <thead className="bg-stone-50 text-xs text-stone-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Package</th>
                    <th className="px-3 py-2 text-left font-semibold">Availability</th>
                    <th className="px-3 py-2 text-left font-semibold">Lump sum (inc. GST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {PACKAGES.map((p) => {
                    const avail = f[`${p}_availability`] as Avail;
                    return (
                      <tr key={p}>
                        <td className="px-3 py-2 capitalize">{p}</td>
                        <td className="px-3 py-2">
                          <select className="rounded-lg border border-stone-300 px-2 py-1.5" value={avail} onChange={(e) => setFinishForm({ ...f, [`${p}_availability`]: e.target.value as Avail })}>
                            <option value="included">Included</option>
                            <option value="upgrade">Upgrade</option>
                            <option value="unavailable">Unavailable</option>
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number" min={0} step="0.01"
                            disabled={avail !== "upgrade"}
                            className="w-32 rounded-lg border border-stone-300 px-2 py-1.5 disabled:bg-stone-100 disabled:text-stone-400"
                            value={avail === "upgrade" ? f[`${p}_lump_sum`] ?? "0" : "0"}
                            onChange={(e) => setFinishForm({ ...f, [`${p}_lump_sum`]: e.target.value })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-6 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={!!f.is_active} onChange={(e) => setFinishForm({ ...f, is_active: e.target.checked })} />
                Active
              </label>
              <label className="flex items-center gap-2">Sort order
                <input type="number" min={0} className="w-20 rounded-lg border border-stone-300 px-2 py-1.5" value={f.sort_order ?? 0} onChange={(e) => setFinishForm({ ...f, sort_order: Number(e.target.value) || 0 })} />
              </label>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete confirmation */}
      <Modal
        open={!!confirmDelete}
        onClose={closeForms}
        title={confirmDelete?.kind === "group" ? "Delete colour group?" : "Delete finish?"}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={closeForms}>Cancel</Button>
            <Button variant="danger" loading={saving} onClick={doDelete}>Delete</Button>
          </div>
        }
      >
        {confirmDelete && (
          <div className="space-y-3 text-sm">
            {formError && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">{formError}</div>}
            <p>
              Permanently delete <strong>{confirmDelete.name}</strong>
              {confirmDelete.kind === "group" ? " and all its finishes" : ""}? This can’t be undone.
            </p>
            <p className="text-stone-500">
              If any project, selection or product variant already uses it, the delete will be refused. Deactivate it instead to hide it from new selections.
            </p>
          </div>
        )}
      </Modal>
    </OfficeShell>
  );
}
