"use client";

/**
 * Assign a product to specific projects.
 * A product is offered to a client ONLY for projects ticked here.
 * Nothing ticked = not assigned = hidden from every client.
 */

import { useEffect, useMemo, useState } from "react";
import { apiFetch, cn, apiFetchAll } from "@/lib/api";

type P = { id: number; title: string; client_name?: string; lot_number?: string };

let cache: P[] | null = null;

export function ProjectScopePicker({
  value,
  onChange,
  label = "Assigned to projects",
}: {
  value: number[];
  onChange: (ids: number[]) => void;
  label?: string;
}) {
  const [projects, setProjects] = useState<P[]>(cache || []);
  const [loading, setLoading] = useState(!cache);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (cache) return;
    let cancelled = false;
    apiFetchAll<P[] | { results: P[] }>("/api/supervisor/projects/")
      .then((d) => {
        const list = Array.isArray(d) ? d : d.results || [];
        cache = list;
        if (!cancelled) setProjects(list);
      })
      .catch(() => {})
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return projects.filter(
      (p) =>
        !t ||
        p.title?.toLowerCase().includes(t) ||
        p.client_name?.toLowerCase().includes(t) ||
        String(p.lot_number || "").toLowerCase().includes(t)
    );
  }, [projects, q]);

  const set = new Set(value);
  function toggle(id: number) {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(Array.from(next));
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label className="block text-xs font-medium text-stone-600">{label}</label>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-[10px] font-semibold",
            value.length ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-800"
          )}
        >
          {value.length
            ? `Assigned to ${value.length} project${value.length === 1 ? "" : "s"}`
            : "Not assigned · hidden from clients"}
        </span>
      </div>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search projects…"
        className="mb-2 w-full rounded-lg border border-stone-200 px-3 py-1.5 text-sm outline-none focus:border-stone-400"
      />
      <div className="max-h-40 overflow-y-auto rounded-xl border border-stone-200 bg-white">
        {loading ? (
          <p className="px-3 py-3 text-xs text-stone-400">Loading projects…</p>
        ) : shown.length === 0 ? (
          <p className="px-3 py-3 text-xs text-stone-400">No projects found.</p>
        ) : (
          shown.map((p) => (
            <label
              key={p.id}
              className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-stone-50"
            >
              <input type="checkbox" checked={set.has(p.id)} onChange={() => toggle(p.id)} />
              <span className="min-w-0 flex-1 truncate">
                {p.title}
                {p.client_name ? (
                  <span className="text-stone-400"> · {p.client_name}</span>
                ) : null}
              </span>
              <span className="text-[10px] text-stone-400">#{p.id}</span>
            </label>
          ))
        )}
      </div>
      <p className="mt-1 text-[11px] text-stone-400">
        Clients only see this product in projects you tick here. If none are ticked, no client can
        select it.
      </p>
      <div className="mt-1 flex gap-3">
        <button
          type="button"
          onClick={() => onChange(shown.map((p) => p.id))}
          className="text-[11px] text-stone-500 underline"
        >
          Select all{q.trim() ? " shown" : ""}
        </button>
        {value.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[11px] text-stone-500 underline"
          >
            Clear all
          </button>
        )}
      </div>
    </div>
  );
}