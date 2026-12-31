"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, formatMoney } from "@/lib/api";

type Option = { group_key: string; group_name: string; phase: string; locked_reason: string };
type Pick = { group_key: string; colour_name: string; lump_sum: number };

/** The colours that apply to this phase, shown above its products. */
export function PhaseColourBar({ projectId, phase }: { projectId: number; phase: string }) {
  const [data, setData] = useState<{ colours: Option[]; confirmed: Pick[] } | null>(null);
  useEffect(() => {
    apiFetch<{ colours: Option[]; confirmed: Pick[] }>(`/api/client/projects/${projectId}/colours/`)
      .then(setData)
      .catch(() => setData(null)); // the server still enforces colours on submit
  }, [projectId]);

  const groups = new Map((data?.colours || []).filter((c) => c.phase === phase).map((c) => [c.group_key, c]));
  if (!groups.size) return null;
  return (
    <div className="mb-5 flex flex-wrap gap-2">
      {Array.from(groups.values()).map((g) => {
        const pick = data!.confirmed.find((c) => c.group_key === g.group_key);
        return (
          <Link key={g.group_key} href="/client/colours"
            className={`rounded-full border px-4 py-2 text-sm ${pick ? "border-stone-200 bg-white text-stone-800" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
            <b>{g.group_name}:</b>{" "}
            {pick
              ? `${pick.colour_name} · ${pick.lump_sum > 0 ? `${formatMoney(pick.lump_sum)} once` : "no colour charge"}`
              : g.locked_reason || "choose your colour first"}
          </Link>
        );
      })}
    </div>
  );
}
