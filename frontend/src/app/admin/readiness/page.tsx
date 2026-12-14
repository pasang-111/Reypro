"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { OfficePage, Card, Badge } from "@/components/office/OfficePage";
import { apiFetch } from "@/lib/api";

type Item = { key: string; label: string; ok: boolean; href: string; detail: string };

export default function ReadinessPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    apiFetch<any>("/api/office/readiness/")
      .then((d) => { setItems(d.items || []); setReady(!!d.ready); })
      .catch((e) => setError(String(e.message || e)));
  }, []);
  return (
    <OfficePage title="Readiness checklist" subtitle="Features stay disabled until configuration is complete. Nothing is auto-created.">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}
      <Card>
        <ul className="divide-y">
          {items.map((it) => (
            <li key={it.key} className="flex items-center gap-4 py-3">
              <Badge tone={it.ok ? "ok" : "neutral"}>{it.ok ? "Done" : "Todo"}</Badge>
              <div className="flex-1">
                <div className="font-medium">{it.label}</div>
                {it.detail && <div className="text-xs text-stone-500">{it.detail}</div>}
              </div>
              {!it.ok && <Link href={it.href} className="text-sm text-sky-700 underline">Set up</Link>}
            </li>
          ))}
          {!items.length && !error && <li className="py-8 text-center text-stone-500">Loading…</li>}
        </ul>
      </Card>
      <p className="text-sm text-stone-600">
        System ready:{" "}
        <strong className={ready ? "text-emerald-700" : "text-amber-700"}>
          {ready ? "Yes" : "No — complete the items above"}
        </strong>
      </p>
    </OfficePage>
  );
}
