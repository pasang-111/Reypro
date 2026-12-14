"use client";
import { useEffect, useState } from "react";
import { getAccessToken } from "@/lib/auth-storage";
const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
function h(): HeadersInit {
  const t = typeof window !== "undefined" ? getAccessToken("staff") : null;
  return t ? { Authorization: `Bearer ${t}` } : {};
}
export default function AuditPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch(`${API}/api/office/audit/`, { headers: h() })
      .then(async (r) => { if (!r.ok) throw new Error(await r.text()); return r.json(); })
      .then(setRows)
      .catch((e) => setErr(String(e.message || e)));
  }, []);
  return (
    <main className="max-w-5xl mx-auto p-6 space-y-4">
      <h1 className="text-2xl font-semibold">Audit log</h1>
      {err && <div className="text-sm text-red-700 bg-red-50 border rounded px-3 py-2">{err}</div>}
      <div className="bg-white border rounded-xl overflow-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-stone-50 text-left"><tr>
            <th className="px-3 py-2">When</th><th className="px-3 py-2">Action</th>
            <th className="px-3 py-2">Entity</th><th className="px-3 py-2">Actor</th>
          </tr></thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className="border-t">
                <td className="px-3 py-2 whitespace-nowrap text-xs">{a.created_at}</td>
                <td className="px-3 py-2">{a.action}</td>
                <td className="px-3 py-2 text-xs">{a.entity_type}:{a.entity_id}</td>
                <td className="px-3 py-2 text-xs">{a.actor || "—"}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={4} className="px-3 py-8 text-center text-stone-500">No audit entries yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </main>
  );
}
