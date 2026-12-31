"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { ClientLuxuryShell } from "@/components/client/ClientLuxuryShell";
import { apiFetch, formatMoney, cn, mediaUrl, apiFetchCached, peekCache, storeCache } from "@/lib/api";
import { pickProject, getActiveProjectId } from "@/lib/stages";

type State = "included" | "upgrade" | "unavailable";
type ColourOption = {
  id: number;
  name: string;
  swatch?: string;
  price?: number;
  lump_sum?: number;
  status?: State;
  group_id?: number;
  group_key?: string;
  group_name?: string;
  phase?: string;
  locked_reason?: string;
};
type Confirmed = { group_key: string; group_name: string; finish_id: number; colour_name: string; lump_sum: number };
type Preview = {
  colour: { id: number; name: string; group: string; state: State };
  lump_sum: number;
  lump_sum_shared: boolean;
  products: {
    id: number;
    name: string;
    sku: string;
    state: State;
    model_price: number | null;
    image?: string | null;
  }[];
  totals: { included: number; upgrade: number; unavailable: number };
};
type Variation = { colour_total?: number; model_total?: number; total_incl_gst?: number };

export default function ColourStudioPage() {
  const router = useRouter();
  const [colours, setColours] = useState<ColourOption[]>([]);
  const [confirmed, setConfirmed] = useState<Confirmed[]>([]);
  const [picked, setPicked] = useState<Record<string, number>>({}); // group_key -> finish id (unconfirmed pick)
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [packageTier, setPackageTier] = useState<"essential" | "luxury" | "premium">("luxury");
  const [clientName, setClientName] = useState("Client");
  const [siteAddress, setSiteAddress] = useState("");
  const [projectId, setProjectId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [variation, setVariation] = useState<Variation | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [showConfirm, setShowConfirm] = useState<ColourOption | null>(null);
  const [changing, setChanging] = useState<Record<string, boolean>>({});

  const loadedOnce = useRef(false);
  const load = useCallback(async () => {
    setError("");
    try {
      const apply = (data: any) => {
        setColours((data?.colours || []).map((c: any) => ({
          ...c,
          price: Number(c.price ?? c.lump_sum ?? 0) || 0,
          status: (c.status || c.state || "included") as State,
        })));
        setConfirmed(data?.confirmed || []);
        if (data?.package) setPackageTier(data.package);
        if (data?.variation) setVariation(data.variation);
      };
      const colourPath = (id: number) => `/api/client/projects/${id}/colours/`;
      const pinned = getActiveProjectId();
      // First visit this session: paint the last known colours at once, then refresh
      if (pinned && !loadedOnce.current) {
        const cached = peekCache<any>(colourPath(pinned), "client");
        if (cached) {
          setProjectId(pinned);
          apply(cached);
          setLoading(false);
        }
      }
      // Ask for colours alongside the project list instead of after it
      const early = pinned ? apiFetch<any>(colourPath(pinned)) : null;
      early?.catch(() => {}); // a stale pinned id is handled below
      const projects = await apiFetchCached<any>("/api/client/projects/", { ttlMs: 60_000 });
      const project: any = pickProject(projects);
      if (!project) { setColours([]); return; }
      setProjectId(project.id);
      if (project.client_name) setClientName(project.client_name);
      if (project.site_address) setSiteAddress(project.site_address);
      const data = await (early && project.id === pinned ? early : apiFetch<any>(colourPath(project.id)));
      storeCache(colourPath(project.id), "client", data);
      apply(data);
      loadedOnce.current = true;
    } catch (e: any) {
      setError(e?.message || "Could not load colour options");
      setColours([]);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Group colours by product group (Tapware, Door hardware, ...): one finish per group.
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; name: string; options: ColourOption[] }>();
    colours.forEach((c) => {
      const key = c.group_key || String(c.group_id || "general");
      if (!m.has(key)) m.set(key, { key, name: c.group_name || "Colours", options: [] });
      m.get(key)!.options.push(c);
    });
    return Array.from(m.values());
  }, [colours]);

  const confirmedFor = (key: string) => confirmed.find((c) => c.group_key === key);

  async function pick(groupKey: string, c: ColourOption) {
    if (c.status === "unavailable") return;
    setPicked((p) => ({ ...p, [groupKey]: c.id }));
    if (!projectId) return;
    if (c.status === "included") await confirm(c); // no charge, so no dialog
    setPreviewBusy(true);
    try {
      setPreview(await apiFetch<Preview>(`/api/client/projects/${projectId}/colours/${c.id}/preview/`));
    } catch (e: any) {
      setPreview(null);
      setError(e?.message || "Could not load product preview");
    } finally {
      setPreviewBusy(false);
    }
  }

  async function confirm(c: ColourOption) {
    if (!projectId) return;
    setSaving(true);
    setError("");
    try {
      const res = await apiFetch<any>(`/api/client/projects/${projectId}/colours/select/`, {
        method: "POST",
        body: JSON.stringify({ colour_finish_id: c.id }),
      });
      if (res?.variation) setVariation(res.variation);
      setShowConfirm(null);
      setChanging((x) => ({ ...x, [c.group_key || ""]: false }));
      await load();
      window.dispatchEvent(new Event("reypro:cart"));
    } catch (e: any) {
      setError(e?.message || "Could not confirm colour");
    } finally {
      setSaving(false);
    }
  }

  const allConfirmed = groups.length > 0 && groups.every((g) => confirmedFor(g.key));

  return (
    <ClientLuxuryShell packageTier={packageTier} clientName={clientName} siteAddress={siteAddress}>
      <div className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-[var(--rc-gold)]">Step 1 of 2</p>
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">Colour Studio</h1>
        <p className="mt-2 max-w-2xl text-sm text-stone-500">
          Pick one finish for each product group (e.g. Tapware). It applies across your whole home. Colour
          upgrades are a one-time lump sum on your {packageTier} package — individual model upgrades are
          charged separately and never repeat the colour charge.
        </p>
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
          <button onClick={load} className="ml-3 font-semibold underline">Retry</button>
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {[1, 2, 3, 4, 5].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-stone-100" />)}
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-2xl border bg-white p-8 text-center shadow-sm">
          <p className="text-stone-600">No colour groups are available for your package yet.</p>
          <button type="button" onClick={() => router.push("/client/marketplace")}
            className="mt-4 rounded-xl border border-stone-200 px-4 py-2 text-sm font-semibold">Continue to products</button>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
          <div className="space-y-8">
            {groups.map((g) => {
              const conf = confirmedFor(g.key);
              const locked = !!conf && !changing[g.key];
              const choiceId = locked ? conf!.finish_id : picked[g.key];
              const choice = g.options.find((o) => o.id === choiceId) || null;
              return (
                <section key={g.key} className="rounded-2xl border bg-white p-5 shadow-sm">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-semibold text-stone-900">{g.name}</h2>
                      <p className="text-xs font-semibold text-stone-500">
                        {g.options[0]?.phase === "sof" ? "Exterior (SOF)" : "Interior (Internal)"}
                        {g.options[0]?.locked_reason ? ` · 🔒 ${g.options[0].locked_reason}` : ""}
                      </p>
                      {conf && (
                        <p className="mt-0.5 text-xs text-stone-500">
                          Confirmed: <b>{conf.colour_name}</b>
                          {conf.lump_sum > 0 ? ` · ${formatMoney(conf.lump_sum)}` : " · included"}
                        </p>
                      )}
                    </div>
                    {conf && (
                      <button type="button" onClick={() => setChanging((x) => ({ ...x, [g.key]: !x[g.key] }))}
                        className="text-xs font-semibold text-stone-600 underline">
                        {changing[g.key] ? "Cancel change" : "Change colour"}
                      </button>
                    )}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {g.options.map((c) => {
                      const selected = choiceId === c.id;
                      const isUnavailable = c.status === "unavailable";
                      return (
                        <button
                          key={c.id}
                          type="button"
                          disabled={locked || isUnavailable || saving || !!c.locked_reason}
                          onClick={() => pick(g.key, c)}
                          className={cn(
                            "relative flex flex-col overflow-hidden rounded-xl border text-left transition",
                            selected ? "border-[var(--rc-gold)] ring-2 ring-[var(--rc-gold)]/30" : "border-stone-200 hover:border-stone-300",
                            (locked || isUnavailable) && "opacity-60",
                          )}
                        >
                          <div
                            className="h-16 w-full"
                            style={{ background: c.swatch || "#e7e5e4" }}
                          />
                          <div className="flex flex-1 flex-col gap-1 p-3">
                            <span className="text-sm font-semibold text-stone-900">{c.name}</span>
                            <div className="mt-auto flex items-center justify-between gap-2">
                              <span className={cn(
                                "text-xs font-semibold",
                                isUnavailable ? "text-stone-400" : (c.price || 0) > 0 ? "text-orange-600" : "text-emerald-700",
                              )}>
                                {isUnavailable ? "Not available" : (c.price || 0) > 0 ? `+${formatMoney(c.price || 0)}` : "Included"}
                              </span>
                              {selected && !isUnavailable && (
                                <span className="rounded-full bg-[var(--rc-gold)]/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-stone-800">
                                  Selected
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {!locked && choice && choice.status !== "unavailable" && (!conf || conf.finish_id !== choice.id) && (
                    <button type="button" disabled={saving} onClick={() => setShowConfirm(choice)}
                      className="mt-4 rounded-xl bg-gradient-to-b from-[#d4b03a] to-[var(--rc-gold)] px-5 py-2.5 text-sm font-semibold text-stone-900 shadow disabled:opacity-50">
                      {choice.status === "upgrade" ? `Confirm Colour Upgrade – ${formatMoney(choice.price || 0)}` : "Confirm Colour"}
                    </button>
                  )}
                </section>
              );
            })}

            <div className="flex flex-wrap items-center gap-3 border-t pt-6">
              {variation && (
                <span className="text-sm text-stone-500">
                  Colour total {formatMoney(variation.colour_total || 0)} · Model upgrades {formatMoney(variation.model_total || 0)}
                </span>
              )}
              <button type="button" onClick={() => router.push("/client/marketplace")}
                className="ml-auto rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-semibold text-white">
                {allConfirmed ? "Continue Product Selection" : "Skip to products"}
              </button>
            </div>
          </div>

          {/* What this colour means for each product on the client's package */}
          <aside className="h-fit rounded-2xl border bg-white p-4 shadow-sm lg:sticky lg:top-4">
            <h3 className="text-sm font-semibold">Products in this colour</h3>
            {previewBusy ? (
              <div className="mt-3 h-24 animate-pulse rounded-xl bg-stone-100" />
            ) : !preview ? (
              <p className="mt-2 text-xs text-stone-500">Select a colour to see which products are included, which need a model upgrade, and which are not available.</p>
            ) : (
              <>
                <div className="mt-2 text-xs text-stone-600">
                  <b>{preview.colour.name}</b> · {preview.lump_sum_shared ? "colour charge already covered by a matching group"
                    : preview.lump_sum > 0 ? `one-time ${formatMoney(preview.lump_sum)} incl. GST` : "no colour charge"}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-700">{preview.totals.included} included</span>
                  <span className="rounded bg-orange-100 px-1.5 py-0.5 text-orange-700">{preview.totals.upgrade} upgrade</span>
                  <span className="rounded bg-stone-200 px-1.5 py-0.5 text-stone-600">{preview.totals.unavailable} n/a</span>
                </div>
                <ul className="mt-3 max-h-[28rem] space-y-2 overflow-y-auto text-sm">
                  {preview.products.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2">
                      {p.image && <img src={mediaUrl(p.image, 160)} loading="lazy" decoding="async" alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />}
                      <span className={cn("truncate", p.state === "unavailable" && "text-stone-400 line-through")}>{p.name}</span>
                      <span className={cn("shrink-0 text-xs font-semibold",
                        p.state === "unavailable" ? "text-stone-400" : (p.model_price || 0) > 0 ? "text-orange-600" : "text-emerald-700")}>
                        {p.state === "unavailable" ? "Not available" : (p.model_price || 0) > 0 ? `+${formatMoney(p.model_price || 0)}` : "Included"}
                      </span>
                    </li>
                  ))}
                  {!preview.products.length && <li className="text-xs text-stone-500">No products are linked to this colour group yet.</li>}
                </ul>
              </>
            )}
          </aside>
        </div>
      )}

      {showConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-semibold">Confirm {showConfirm.group_name} colour</h3>
            <p className="mt-3 text-sm text-stone-600">
              You have selected <b>{showConfirm.name}</b> for your home.{" "}
              {showConfirm.status === "upgrade"
                ? <>Your {packageTier} package requires a one-time lump-sum variation of <b>{formatMoney(showConfirm.price || 0)}</b> for applicable standard {showConfirm.group_name?.toLowerCase()} throughout your home. </>
                : <>This finish is included in your {packageTier} package — no colour charge. </>}
              Additional charges may apply to upgraded models. Final approval and signature occur later.
            </p>
            <div className="mt-5 flex gap-3">
              <button type="button" disabled={saving} onClick={() => confirm(showConfirm)}
                className="rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {saving ? "Confirming…" : showConfirm.status === "upgrade" ? `Confirm Colour Upgrade – ${formatMoney(showConfirm.price || 0)}` : "Confirm Colour"}
              </button>
              <button type="button" onClick={() => setShowConfirm(null)}
                className="rounded-xl border px-4 py-2 text-sm font-semibold">Choose Another Colour</button>
            </div>
          </div>
        </div>
      )}
    </ClientLuxuryShell>
  );
}
