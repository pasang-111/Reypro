"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { STAGE_ORDER, STAGE_LABELS } from "@/lib/stages";

type CFile = { id: number; url: string; file_type: string };
type Row = {
  id: number; project: number; project_title: string; phase_key: string; title: string; body: string;
  room: string; author: string; files: CFile[]; is_admin_hidden: boolean; is_archived: boolean;
  converted_at: string | null; internal_note: string; created_at: string;
};

const STATES = [
  ["", "Active"], ["visible", "Visible to client"], ["hidden", "Hidden"], ["converted", "Converted"], ["archived", "Archived"],
] as const;

export default function AdminContributionsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState("");
  const [phase, setPhase] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState<Record<number, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const qs = new URLSearchParams();
      if (state) qs.set("state", state);
      if (phase) qs.set("phase", phase);
      const data = await apiFetch<Row[]>(`/api/office/contributions/?${qs}`);
      setRows(data);
      setNotes(Object.fromEntries(data.map((r) => [r.id, r.internal_note || ""])));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [state, phase]);

  useEffect(() => { load(); }, [load]);

  async function patch(id: number, body: Record<string, unknown>) {
    try {
      await apiFetch(`/api/office/contributions/${id}/`, { method: "PATCH", body: JSON.stringify(body) });
      await load();
    } catch (e) { setErr(e instanceof Error ? e.message : "Update failed"); }
  }

  async function convert(id: number) {
    if (!confirm("Adopt this contribution’s files into the official project documents?")) return;
    try {
      await apiFetch(`/api/office/contributions/${id}/convert/`, { method: "POST" });
      await load();
    } catch (e) { setErr(e instanceof Error ? e.message : "Convert failed"); }
  }

  const btn = "rounded-lg border border-stone-300 bg-white px-3 py-1 text-xs hover:bg-stone-50";

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Client contributions</h1>
          <p className="text-sm text-stone-600">Notes, photos and documents clients add to their project. They never advance workflow.</p>
        </div>
        <div className="flex gap-2">
          <select value={state} onChange={(e) => setState(e.target.value)} className="rounded-lg border bg-white px-2 py-1 text-sm">
            {STATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select value={phase} onChange={(e) => setPhase(e.target.value)} className="rounded-lg border bg-white px-2 py-1 text-sm">
            <option value="">All stages</option>
            {STAGE_ORDER.map((k) => <option key={k} value={k}>{STAGE_LABELS[k] ?? k}</option>)}
          </select>
        </div>
      </div>

      {err && <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
      {loading ? <p className="text-sm text-stone-500">Loading…</p> : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed p-10 text-center text-sm text-stone-500">No contributions match.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="rounded-xl border bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs text-stone-500">
                    {r.project_title} · {STAGE_LABELS[r.phase_key as keyof typeof STAGE_LABELS] ?? r.phase_key}{r.room ? ` · ${r.room}` : ""} · {r.author} · {new Date(r.created_at).toLocaleString()}
                  </div>
                  <h3 className="font-semibold">{r.title || "(untitled)"}</h3>
                </div>
                <div className="flex flex-wrap gap-1 text-[11px]">
                  {r.is_admin_hidden && <span className="rounded-full bg-stone-200 px-2 py-0.5">Hidden</span>}
                  {r.converted_at && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800">Converted</span>}
                  {r.is_archived && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-rose-800">Archived</span>}
                </div>
              </div>
              {r.body && <p className="mt-2 whitespace-pre-wrap text-sm">{r.body}</p>}
              {r.files.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {r.files.map((f) => f.file_type === "image" ? (
                    <a key={f.id} href={f.url} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={f.url} alt="" className="h-20 w-20 rounded object-cover" />
                    </a>
                  ) : (
                    <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className={btn}>📎 {decodeURIComponent(f.url.split("/").pop() || "file")}</a>
                  ))}
                </div>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })}
                  placeholder="Internal note (staff only)" className="min-w-[14rem] flex-1 rounded-lg border px-2 py-1 text-xs" />
                <button className={btn} onClick={() => patch(r.id, { internal_note: notes[r.id] ?? "" })}>Save note</button>
                <button className={btn} onClick={() => patch(r.id, { is_admin_hidden: !r.is_admin_hidden })}>{r.is_admin_hidden ? "Show to client" : "Hide from client"}</button>
                {!r.converted_at && r.files.length > 0 && <button className={btn} onClick={() => convert(r.id)}>Convert to document</button>}
                <button className={btn} onClick={() => patch(r.id, { is_archived: !r.is_archived })}>{r.is_archived ? "Restore" : "Archive"}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
