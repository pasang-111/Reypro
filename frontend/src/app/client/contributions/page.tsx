"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, cn } from "@/lib/api";
import { pickProject, STAGE_ORDER, STAGE_LABELS } from "@/lib/stages";

type CFile = { id: number; url: string; file_type: string; caption: string };
type Contribution = {
  id: number; phase_key: string; title: string; body: string; room: string;
  files: CFile[]; created_at: string; converted_at: string | null;
};

const MAX_FILES = 10;
const MAX_MB = 10;

export default function ClientContributionsPage() {
  const [projectId, setProjectId] = useState<number | null>(null);
  const [clientName, setClientName] = useState("");
  const [items, setItems] = useState<Contribution[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [phase, setPhase] = useState<string>(STAGE_ORDER[0]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [room, setRoom] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const project = pickProject(await apiFetch<any>("/api/client/projects/"));
      if (!project) { setItems([]); setProjectId(null); return; }
      setProjectId(project.id);
      if (project.client_name) setClientName(project.client_name);
      setItems(await apiFetch<Contribution[]>(`/api/client/projects/${project.id}/contributions/`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load contributions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  function pick(list: FileList | null) {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    if (next.length > MAX_FILES) return setError(`At most ${MAX_FILES} files per contribution.`);
    const big = next.find((f) => f.size > MAX_MB * 1024 * 1024);
    if (big) return setError(`“${big.name}” is larger than ${MAX_MB} MB.`);
    setError("");
    setFiles(next);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!projectId) return;
    if (!title.trim() && !body.trim() && !files.length) return setError("Add a note, a title or at least one file.");
    setSaving(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("phase_key", phase);
      fd.append("title", title);
      fd.append("body", body);
      fd.append("room", room);
      files.forEach((f) => fd.append("files", f));
      await apiFetch(`/api/client/projects/${projectId}/contributions/`, { method: "POST", body: fd });
      setTitle(""); setBody(""); setRoom(""); setFiles([]);
      if (fileRef.current) fileRef.current.value = "";
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function withdraw(id: number) {
    if (!projectId || !confirm("Withdraw this contribution?")) return;
    try {
      await apiFetch(`/api/client/projects/${projectId}/contributions/${id}/`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not withdraw");
    }
  }

  const shown = filter ? items.filter((i) => i.phase_key === filter) : items;
  const input = "w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-stone-500 focus:outline-none";

  return (
    <ClientLuxuryShell packageTier="luxury" clientName={clientName || "Client"}>
      <h1 className="font-display text-2xl font-semibold">My Contributions</h1>
      <p className="mb-6 mt-1 max-w-2xl text-sm text-stone-600">
        Share notes, inspiration photos or documents with your build team at any stage. Contributions are
        reviewed by your coordinator and never change your project’s progress on their own.
      </p>

      {error && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}

      {!loading && !projectId ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center text-stone-600">
          You don’t have an active project yet.
        </div>
      ) : (
        <>
          <form onSubmit={submit} className="mb-8 space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-medium text-stone-600">Stage
                <select value={phase} onChange={(e) => setPhase(e.target.value)} className={cn(input, "mt-1")}>
                  {STAGE_ORDER.map((k) => <option key={k} value={k}>{STAGE_LABELS[k] ?? k}</option>)}
                </select>
              </label>
              <label className="text-xs font-medium text-stone-600">Title
                <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} className={cn(input, "mt-1")} placeholder="e.g. Kitchen island idea" />
              </label>
              <label className="text-xs font-medium text-stone-600">Room / area (optional)
                <input value={room} onChange={(e) => setRoom(e.target.value)} maxLength={120} className={cn(input, "mt-1")} placeholder="e.g. Master ensuite" />
              </label>
            </div>
            <label className="block text-xs font-medium text-stone-600">Note
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} className={cn(input, "mt-1")} placeholder="Tell us what you’d like us to know…" />
            </label>
            <div>
              <input ref={fileRef} type="file" multiple onChange={(e) => pick(e.target.files)}
                accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv" className="block text-sm text-stone-600" />
              {files.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-2 text-xs">
                  {files.map((f, i) => (
                    <li key={i} className="flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1">
                      {f.name}
                      <button type="button" aria-label={`Remove ${f.name}`} className="text-stone-500 hover:text-rose-600"
                        onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-xs text-stone-500">Up to {MAX_FILES} files, {MAX_MB} MB each (images, PDF, Word, Excel, text).</p>
            </div>
            <button disabled={saving} className="rounded-xl bg-stone-900 px-5 py-2 text-sm font-medium text-white disabled:opacity-50">
              {saving ? "Sending…" : "Share with my team"}
            </button>
          </form>

          <div className="mb-3 flex items-center gap-3">
            <h2 className="text-lg font-semibold">Shared so far</h2>
            <select value={filter} onChange={(e) => setFilter(e.target.value)} className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs">
              <option value="">All stages</option>
              {STAGE_ORDER.map((k) => <option key={k} value={k}>{STAGE_LABELS[k] ?? k}</option>)}
            </select>
          </div>

          {loading ? <p className="text-sm text-stone-500">Loading…</p> : shown.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-stone-300 p-8 text-center text-sm text-stone-500">Nothing shared yet.</p>
          ) : (
            <ul className="space-y-3">
              {shown.map((c) => (
                <li key={c.id} className="rounded-2xl border border-stone-200 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className="mr-2 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">Client contribution</span>
                      <span className="text-xs text-stone-500">{STAGE_LABELS[c.phase_key as keyof typeof STAGE_LABELS] ?? c.phase_key}{c.room ? ` · ${c.room}` : ""} · {new Date(c.created_at).toLocaleDateString()}</span>
                      {c.title && <h3 className="mt-1 font-semibold">{c.title}</h3>}
                    </div>
                    {c.converted_at ? (
                      <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs text-emerald-800">Added to project record</span>
                    ) : (
                      <button onClick={() => withdraw(c.id)} className="text-xs text-stone-500 hover:text-rose-600">Withdraw</button>
                    )}
                  </div>
                  {c.body && <p className="mt-2 whitespace-pre-wrap text-sm text-stone-700">{c.body}</p>}
                  {c.files.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {c.files.map((f) => f.file_type === "image" ? (
                        <a key={f.id} href={f.url} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={f.url} alt={f.caption || c.title || "Uploaded photo"} className="h-24 w-24 rounded-lg object-cover" />
                        </a>
                      ) : (
                        <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="rounded-lg border border-stone-200 px-3 py-2 text-xs hover:bg-stone-50">
                          📎 {decodeURIComponent(f.url.split("/").pop() || "file")}
                        </a>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </ClientLuxuryShell>
  );
}
