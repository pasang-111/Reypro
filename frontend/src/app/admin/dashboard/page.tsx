"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { OfficePage, Card, Badge } from "@/components/office/OfficePage";
import { apiFetch } from "@/lib/api";

export default function DashboardPage() {
  const [cards, setCards] = useState<any[]>([]);
  const [empty, setEmpty] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    apiFetch<any>("/api/office/dashboard/")
      .then((d) => { setCards(d.cards || []); setEmpty(!!d.empty); })
      .catch((e) => setErr(String(e.message || e)));
  }, []);
  return (
    <OfficePage title="Dashboard" subtitle="Live counts from your data — zeros mean nothing is configured yet.">
      {err && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{err}</div>}
      {empty && (
        <Card>
          <p className="text-sm text-stone-600">
            Fresh install. Start with{" "}
            <Link className="text-sky-700 underline" href="/admin/readiness">Readiness</Link>
            , then packages → matrix → workflow → first project & contract.
          </p>
        </Card>
      )}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((c) => (
          <Link key={c.key} href={c.href} className="rounded-xl border bg-white p-5 shadow-sm hover:border-stone-400 transition">
            <div className="text-3xl font-semibold tabular-nums tracking-tight">{c.value}</div>
            <div className="mt-1 text-sm text-stone-600">{c.label}</div>
          </Link>
        ))}
      </div>
    </OfficePage>
  );
}
