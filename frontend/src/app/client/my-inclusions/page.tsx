"use client";

import { useEffect, useState } from "react";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, apiFetchCached, formatMoney, mediaUrl } from "@/lib/api";
import { getActiveProjectId, pickProject } from "@/lib/stages";

export default function MyInclusionsPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      const pinned = getActiveProjectId();
      const projectsP = apiFetchCached<any>("/api/client/projects/", { ttlMs: 60_000 });
      const earlyP = pinned
        ? apiFetch(`/api/client/projects/${pinned}/inclusions/`).catch(() => null)
        : Promise.resolve(null);

      const [projects, early] = await Promise.all([projectsP, earlyP]);
      const p: any = pickProject(projects);
      if (!p) throw new Error("No project is linked to your account yet.");

      if (pinned && pinned === p.id && early) {
        setData(early);
        return;
      }
      setData(await apiFetch(`/api/client/projects/${p.id}/inclusions/`));
    })().catch((e) => setError(e.message));
  }, []);

  return (
    <ClientLuxuryShell title="My Inclusions" packageTier={data?.package?.code}
      subtitle={data ? `${data.package?.name || "No package yet"}. ${data.summary.approved_count} approved, ${data.summary.in_review_count} in review.` : undefined}>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Loading…</p>}
      {data && !data.phases.length && <p>Nothing has been submitted yet. Your choices appear here once you submit them.</p>}
      {data?.phases.map((ph: any) => (
        <section key={ph.phase} className="mb-8">
          <h2 className="mb-3 text-xl font-bold">{ph.label}</h2>
          <ul className="divide-y rounded-2xl border bg-white">
            {[...ph.approved.map((l: any) => [l, "Approved"]), ...ph.in_review.map((l: any) => [l, "In review"])].map(([l, status]: any) => (
              <li key={l.id} className="flex items-center gap-3 p-3 text-sm">
                {(l.display_image_url || l.image_url) && <img src={mediaUrl(l.display_image_url || l.image_url, 160)} loading="lazy" decoding="async" alt="" className="h-14 w-14 rounded-lg object-cover" />}
                <div className="flex-1">
                  <div className="font-semibold">{l.name}</div>
                  <div className="text-stone-500">{[l.colour, `Qty ${Number(l.quantity)}`, l.state === "upgrade" ? `Upgrade ${formatMoney(l.line_total)}` : "Included"].filter(Boolean).join(", ")}</div>
                </div>
                <span className={status === "Approved" ? "text-emerald-700" : "text-amber-700"}>{status}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </ClientLuxuryShell>
  );
}
