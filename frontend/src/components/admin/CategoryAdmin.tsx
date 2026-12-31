"use client";

import { descendants } from "@/lib/categoryTree";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { apiFetch, cn, peekCache, storeCache } from "@/lib/api";
import {
  PHASE_LABELS,
  PHASE_ORDER,
  normalizePhase,
  type SelectionCategory,
  type SelectionPhase,
} from "@/lib/types";
import { Badge, Button, EmptyState, Input, Modal, Select, Textarea } from "@/components/ui/primitives";

const PHASE_ICONS: Record<string, string> = { sof: "🏠", internal: "🛋️" };

const empty = {
  key: "",
  label: "",
  description: "",
  icon: "",
  phase: "sof" as SelectionPhase,
  parent: "" as number | "",
  sort_order: 0,
  is_active: true,
  project_ids: [] as number[],
};

function slugKey(label: string) {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);
}

export function CategoryAdmin() {
  const [items, setItems] = useState<SelectionCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SelectionCategory | null>(null);
  const [form, setForm] = useState(empty);
  const [keyTouched, setKeyTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phaseTab, setPhaseTab] = useState<SelectionPhase | "">("");
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [quickParent, setQuickParent] = useState<number | null>(null);
  const [quickLabel, setQuickLabel] = useState("");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  function notify(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3000);
  }

  // true after the first successful/failed load: later reloads refresh in place, no skeleton flash
  const loadedOnce = useRef(false);
  const CAT_PATH = "/api/supervisor/selection-categories/?include_inactive=1";
  const load = useCallback(async () => {
    const cached = peekCache<SelectionCategory[] | { results: SelectionCategory[] }>(CAT_PATH);
    if (cached) {
      setItems(Array.isArray(cached) ? cached : cached.results || []);
      loadedOnce.current = true;
      setLoading(false);
    }
    if (!loadedOnce.current) setLoading(true); // skeleton only on the first load
    try {
      const data = await apiFetch<SelectionCategory[] | { results: SelectionCategory[] }>(CAT_PATH);
      setItems(Array.isArray(data) ? data : data.results || []);
      storeCache(CAT_PATH, "staff", data);
    } catch {
      if (!loadedOnce.current) setItems([]);
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const tops = useMemo(() => items.filter((c) => !c.parent), [items]);
  const childrenOf = useCallback(
    (id: number) =>
      items
        .filter((c) => c.parent === id)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.label.localeCompare(b.label)),
    [items]
  );

  const byPhase = PHASE_ORDER.filter((p) => !phaseTab || p === phaseTab).map((p) => ({
    phase: p,
    list: tops
      .filter((c) => normalizePhase(c.phase || "internal") === p)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.label.localeCompare(b.label)),
  }));

  function toggleExpand(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /* ---------- modal ---------- */

  function openCreate(opts?: { phase?: SelectionPhase; parent?: number }) {
    setEditing(null);
    setKeyTouched(false);
    const parentCat = opts?.parent ? items.find((c) => c.id === opts.parent) : undefined;
    setForm({
      ...empty,
      phase: (parentCat
        ? normalizePhase(parentCat.phase)
        : opts?.phase || phaseTab || "sof") as SelectionPhase,
      parent: opts?.parent ?? "",
    });
    setError(null);
    setOpen(true);
  }

  function openEdit(c: SelectionCategory) {
    setEditing(c);
    setKeyTouched(true);
    setForm({
      key: c.key,
      label: c.label,
      description: c.description || "",
      icon: c.icon || "",
      phase: normalizePhase(c.phase || "internal") as SelectionPhase,
      parent: c.parent ?? "",
      sort_order: c.sort_order ?? 0,
      is_active: c.is_active !== false,
      project_ids: c.project_ids || [],
    });
    setError(null);
    setOpen(true);
  }

  async function save() {
    if (!form.label.trim()) {
      setError("Label is required");
      return;
    }
    const key = form.key.trim() || slugKey(form.label);
    if (!key) {
      setError("Key is required");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        key,
        label: form.label.trim(),
        description: form.description.trim(),
        icon: form.icon.trim(),
        phase: form.phase,
        parent: form.parent === "" ? null : Number(form.parent),
        sort_order: Number(form.sort_order) || 0,
        is_active: form.is_active,
        project_ids: form.project_ids,
      };
      if (editing) {
        await apiFetch(`/api/supervisor/selection-categories/${editing.id}/`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        notify("Category updated");
      } else {
        await apiFetch("/api/supervisor/selection-categories/", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        notify("Category created");
      }
      setOpen(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: number) {
    try {
      await apiFetch(`/api/supervisor/selection-categories/${id}/`, { method: "DELETE" });
      notify("Category deleted");
      setConfirmId(null);
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Delete failed");
    }
  }

  async function quickAddChild() {
    if (!quickParent || !quickLabel.trim()) return;
    const parent = items.find((c) => c.id === quickParent);
    if (!parent) return;
    try {
      await apiFetch("/api/supervisor/selection-categories/", {
        method: "POST",
        body: JSON.stringify({
          key: slugKey(quickLabel),
          label: quickLabel.trim(),
          phase: normalizePhase(parent.phase),
          parent: quickParent,
          is_active: true,
          sort_order: childrenOf(quickParent).length,
        }),
      });
      notify(`Added “${quickLabel.trim()}”`);
      setQuickLabel("");
      setQuickParent(null);
      setExpanded((prev) => new Set(prev).add(quickParent));
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not add subcategory");
    }
  }

  /* ---------- render helpers ---------- */

  function CategoryRow({
    cat,
    depth = 0,
  }: {
    cat: SelectionCategory;
    depth?: number;
  }) {
    const kids = childrenOf(cat.id);
    const isOpen = expanded.has(cat.id);
    const hasKids = kids.length > 0;

    return (
      <div className="border-b border-stone-100 last:border-0">
        <div
          className={cn(
            "flex items-center gap-2 px-3 py-2.5 hover:bg-stone-50/80",
            depth > 0 && "bg-stone-50/40"
          )}
          style={{ paddingLeft: 12 + depth * 20 }}
        >
          <button
            type="button"
            onClick={() => hasKids && toggleExpand(cat.id)}
            className={cn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded text-stone-400",
              hasKids ? "hover:bg-stone-200 hover:text-stone-700" : "opacity-30"
            )}
            aria-label={isOpen ? "Collapse" : "Expand"}
          >
            {hasKids ? (isOpen ? "▾" : "▸") : "·"}
          </button>

          <span className="text-lg leading-none">{cat.icon || "📁"}</span>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-stone-900">{cat.label}</span>
              <code className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-500">
                {cat.key}
              </code>
              {cat.is_active === false && (
                <Badge className="bg-stone-200 text-stone-600">Inactive</Badge>
              )}
              {hasKids && (
                <span className="text-[11px] text-stone-400">{kids.length} sub</span>
              )}
            </div>
            {cat.description && (
              <p className="mt-0.5 truncate text-xs text-stone-500">{cat.description}</p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setQuickParent(cat.id);
                setQuickLabel("");
                setExpanded((prev) => new Set(prev).add(cat.id));
              }}
              title="Add subcategory"
            >
              + Sub
            </Button>
            <Button size="sm" variant="ghost" onClick={() => openEdit(cat)}>
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-rose-600 hover:bg-rose-50"
              onClick={() => setConfirmId(cat.id)}
            >
              Delete
            </Button>
          </div>
        </div>

        {hasKids && isOpen && (
          <div>
            {kids.map((child) => (
              <CategoryRow key={child.id} cat={child} depth={depth + 1} />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">

      <div className="mb-4 rounded-xl border border-sky-100 bg-sky-50/80 px-4 py-3 text-sm text-sky-950">
        <p className="font-semibold">Nested categories</p>
        <p className="mt-1 text-sky-900/80">
          Create a top-level category per phase (SOF or Internal), then add subcategories underneath.
          Clients pick <strong>one product per subcategory</strong> (or per category when there are no subs).
          Max depth is two levels.
        </p>
      </div>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-stone-900">Selection Categories</h1>
          <p className="text-sm text-stone-500">
            Hierarchical tree per phase. Products attach to any level (preferably leaves).
          </p>
        </div>
        <Button onClick={() => openCreate({ phase: phaseTab || "sof" })}>+ New Category</Button>
      </div>

      {/* Phase tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setPhaseTab("")}
          className={cn(
            "rounded-full border px-3 py-1 text-sm",
            !phaseTab
              ? "border-stone-900 bg-stone-900 text-white"
              : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
          )}
        >
          All phases
        </button>
        {PHASE_ORDER.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPhaseTab(p)}
            className={cn(
              "rounded-full border px-3 py-1 text-sm",
              phaseTab === p
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
            )}
          >
            {PHASE_ICONS[p]} {PHASE_LABELS[p]}
          </button>
        ))}
      </div>

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-stone-900 px-5 py-2.5 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}

      {loading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-stone-100" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No categories yet"
          description="Create top-level categories for SOF, Internal or Windows, then add subcategories."
          action={<Button onClick={() => openCreate()}>Create first category</Button>}
        />
      ) : (
        <div className="space-y-8">
          {byPhase.map(({ phase, list }) => (
            <section key={phase}>
              <div className="mb-3 flex items-center gap-2">
                <span className="text-xl">{PHASE_ICONS[phase]}</span>
                <h2 className="text-lg font-semibold text-stone-800">{PHASE_LABELS[phase]}</h2>
                <Badge className="bg-stone-100 text-stone-600">{list.length} top-level</Badge>
              </div>

              {list.length === 0 ? (
                <div className="rounded-xl border border-dashed border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
                  No categories in this phase.{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => openCreate({ phase })}
                  >
                    Add one
                  </button>
                </div>
              ) : (
                <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
                  {list.map((cat) => (
                    <CategoryRow key={cat.id} cat={cat} />
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {/* Quick-add subcategory bar */}
      {quickParent && (
        <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-stone-200 bg-white px-4 py-3 shadow-lg">
          <div className="mx-auto flex max-w-3xl items-center gap-3">
            <span className="text-sm text-stone-600">
              Add subcategory under{" "}
              <strong>{items.find((c) => c.id === quickParent)?.label}</strong>
            </span>
            <Input
              value={quickLabel}
              onChange={(e) => setQuickLabel(e.target.value)}
              placeholder="Subcategory name"
              className="flex-1"
              onKeyDown={(e) => e.key === "Enter" && quickAddChild()}
              autoFocus
            />
            <Button onClick={quickAddChild} disabled={!quickLabel.trim()}>
              Add
            </Button>
            <Button variant="ghost" onClick={() => setQuickParent(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Create / Edit modal */}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? "Edit category" : "New category"}
      >
        <div className="space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">Label *</label>
            <Input
              value={form.label}
              onChange={(e) => {
                const label = e.target.value;
                setForm((f) => ({
                  ...f,
                  label,
                  key: keyTouched ? f.key : slugKey(label),
                }));
              }}
              placeholder="e.g. Foundations, Garage Door, Window Types"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Key</label>
              <Input
                value={form.key}
                onChange={(e) => {
                  setKeyTouched(true);
                  setForm((f) => ({ ...f, key: e.target.value }));
                }}
                placeholder="auto-generated"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Icon</label>
              <Input
                value={form.icon}
                onChange={(e) => setForm((f) => ({ ...f, icon: e.target.value }))}
                placeholder="🧱 or emoji"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Phase *</label>
              <Select
                value={form.phase}
                onChange={(e) =>
                  setForm((f) => ({ ...f, phase: e.target.value as SelectionPhase }))
                }
              >
                {PHASE_ORDER.map((p) => (
                  <option key={p} value={p}>
                    {PHASE_ICONS[p]} {PHASE_LABELS[p]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Parent</label>
              <Select
                value={form.parent === "" ? "" : String(form.parent)}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    parent: e.target.value === "" ? "" : Number(e.target.value),
                  }))
                }
              >
                <option value="">— Top level —</option>
                {items
                  .filter((c) => !c.parent)
                  .flatMap((t) => [t, ...descendants(items, t.id, `${t.label} › `)])
                  .filter(
                    (c) =>
                      normalizePhase(c.phase) === form.phase &&
                      (!editing || (c.id !== editing.id && !descendants(items, editing.id).some((d) => d.id === c.id)))
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.icon ? `${c.icon} ` : ""}
                      {c.label}
                    </option>
                  ))}
              </Select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">Description</label>
            <Textarea
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              rows={2}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Sort order</label>
              <Input
                type="number"
                value={form.sort_order}
                onChange={(e) =>
                  setForm((f) => ({ ...f, sort_order: Number(e.target.value) || 0 }))
                }
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
                />
                Active (visible to clients)
              </label>
            </div>
          </div>

          <p className="rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-500">
            Folders are shown to a client automatically for any project that has a product assigned
            inside them. Assign products to projects in the Product Catalogue.
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? "Saving…" : editing ? "Update" : "Create"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete confirm */}
      <Modal
        open={confirmId != null}
        onClose={() => setConfirmId(null)}
        title="Delete category?"
      >
        <p className="text-sm text-stone-600">
          This will permanently remove the category. Products linked to it may become uncategorised.
          Subcategories must be removed first.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmId(null)}>
            Cancel
          </Button>
          <Button
            className="bg-rose-600 text-white hover:bg-rose-700"
            onClick={() => confirmId && remove(confirmId)}
          >
            Delete
          </Button>
        </div>
      </Modal>
    </div>
  );
}
