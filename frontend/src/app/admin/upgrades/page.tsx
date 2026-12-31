"use client";

import { useCallback, useEffect, useState } from "react";
import { OfficeShell } from "@/components/office/OfficeShell";
import { OfficeUpgradeRequests } from "@/components/selections/UpgradeRequests";
import { apiFetch } from "@/lib/api";

type Row = { project_id: number; project: string };

export default function UpgradeInboxPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    apiFetch<Row[]>("/api/office/upgrade-requests/").then(setRows).catch((e) => setError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  const projects = Array.from(new Map((rows || []).map((r) => [r.project_id, r.project])));
  return (
    <OfficeShell title="Upgrade requests" subtitle="Price or decline what clients asked for">
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {!rows && !error && <p className="text-sm text-stone-500">Loading…</p>}
      {rows && !projects.length && <p className="text-sm text-stone-500">No requests waiting.</p>}
      {projects.map(([id, title]) => (
        <div key={id}>
          <h2 className="mb-2 font-semibold">{title}</h2>
          <OfficeUpgradeRequests projectId={id} onDecided={load} />
        </div>
      ))}
    </OfficeShell>
  );
}
