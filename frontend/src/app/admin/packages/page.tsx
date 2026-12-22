"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { OfficePage, Card, Badge, EmptyHint } from "@/components/office/OfficePage";
import { apiFetch, apiFetchAll } from "@/lib/api";

type Pkg = { id: number; code: string; name: string; description: string; theme_color: string; sort_order: number; is_active: boolean };

export default function PackagesPage() {
  const [rows, setRows] = useState<Pkg[]>([]);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState("#6B7280");

  function load() {
    apiFetchAll<any>("/api/office/packages/")
      .then((d) => setRows(Array.isArray(d) ? d : d.results || []))
      .catch((e) => setError(String(e.message || e)));
  }
  useEffect(() => { load(); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiFetch("/api/office/packages/", {
        method: "POST",
        body: JSON.stringify({ code, name, theme_color: color, is_active: true }),
      });
      setCode(""); setName("");
      load();
    } catch (err: any) {
      setError(err?.message || String(err));
    }
  }

  return (
    <OfficePage
      title="Inclusion packages"
      subtitle="Admin-created only. Theme colour is for banners — availability badges stay green / orange / grey."
      actions={<Link href="/admin/matrix" className="text-sm text-sky-700 underline">Price matrix</Link>}
    >
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}
      <Card title="Add package">
        <form onSubmit={create} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <label className="text-sm">Code
            <input className="mt-1 w-full border rounded-lg px-3 py-2" value={code} onChange={(e) => setCode(e.target.value)} required placeholder="essential" />
          </label>
          <label className="text-sm">Name
            <input className="mt-1 w-full border rounded-lg px-3 py-2" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Essential" />
          </label>
          <label className="text-sm">Theme
            <input type="color" className="mt-1 w-full h-10 border rounded-lg" value={color} onChange={(e) => setColor(e.target.value)} />
          </label>
          <button type="submit" className="bg-stone-900 text-white rounded-lg py-2.5 font-medium">Add package</button>
        </form>
      </Card>
      <Card title="Your packages">
        {!rows.length ? (
          <EmptyHint>No packages yet. Create the packages your business actually sells — nothing is pre-loaded.</EmptyHint>
        ) : (
          <ul className="divide-y">
            {rows.map((p) => (
              <li key={p.id} className="flex items-center gap-4 py-3">
                <span className="h-9 w-9 rounded-full border shadow-inner" style={{ background: p.theme_color }} />
                <div className="flex-1 min-w-0">
                  <div className="font-medium">{p.name}</div>
                  <div className="text-xs text-stone-500 font-mono">{p.code}</div>
                </div>
                <Badge tone={p.is_active ? "ok" : "neutral"}>{p.is_active ? "Active" : "Inactive"}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </OfficePage>
  );
}
