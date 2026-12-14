"use client";
import { useEffect, useState } from "react";
import { getAccessToken } from "@/lib/auth-storage";
const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
function h(): HeadersInit {
  const t = typeof window !== "undefined" ? getAccessToken("staff") : null;
  return t ? { Authorization: `Bearer ${t}`, "Content-Type": "application/json" } : { "Content-Type": "application/json" };
}
export default function DeadlinesPage() {
  const [templates, setTemplates] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  function load() {
    fetch(`${API}/api/office/deadline-templates/`, { headers: h() })
      .then((r) => r.json())
      .then((d) => setTemplates(d.templates || []));
  }
  useEffect(() => { load(); }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const next = [...templates, { name, lead_time_days: 14, selection_group: "", milestone: "" }];
    const r = await fetch(`${API}/api/office/deadline-templates/`, {
      method: "PUT", headers: h(), body: JSON.stringify({ templates: next }),
    });
    if (!r.ok) { setErr(await r.text()); return; }
    setName("");
    load();
  }
  return (
    <main className="max-w-2xl mx-auto p-6 space-y-4">
      <h1 className="text-2xl font-semibold">Deadline templates</h1>
      <p className="text-sm text-stone-600">Admin-defined only. No default schedule ships with the app.</p>
      {err && <div className="text-sm text-red-700">{err}</div>}
      <form onSubmit={save} className="flex gap-2">
        <input className="flex-1 border rounded px-3 py-2" value={name} onChange={(e) => setName(e.target.value)} placeholder="Template name" required />
        <button className="bg-stone-900 text-white rounded-lg px-4 py-2 text-sm">Add</button>
      </form>
      <ul className="bg-white border rounded-xl divide-y">
        {templates.map((t, i) => (
          <li key={i} className="px-4 py-3 text-sm">{t.name}</li>
        ))}
        {!templates.length && <li className="px-4 py-8 text-center text-stone-500">No deadline templates yet.</li>}
      </ul>
    </main>
  );
}
