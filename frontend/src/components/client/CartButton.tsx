"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch, apiFetchCached, formatMoney } from "@/lib/api";
import { SelectionGroups } from "@/components/client/SelectionGroups";
import { getActiveProjectId, pickProject, ACTIVE_PROJECT_EVENT } from "@/lib/stages";

export const CART_EVENT = "reypro:cart";

let lastCart: any = null; // survives page changes so the badge never blinks back to 0
let lastCartPid: number | null = null;
let lastCartAt = 0;

export function CartButton() {
  const [pid, setPid] = useState<number | null>(null);
  const [cart, setCart] = useState<any>(lastCart);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [noProject, setNoProject] = useState(false);
  const pidRef = useRef<number | null>(null);
  pidRef.current = pid;
  const seq = useRef(0); // a slow, older response must never overwrite a newer bag

  useEffect(() => {
    // Pin first so cart can load without waiting for the projects list
    const pinned = getActiveProjectId();
    if (pinned) setPid(pinned);

    apiFetchCached("/api/client/projects/", { ttlMs: 60_000 })
      .then((d) => {
        const chosen = pickProject(d) as any;
        setPid(chosen?.id ?? null);
        setNoProject(!chosen);
      })
      .catch(() => {});
    // follow the project the client is working in, so the bag never points at a different one
    const onProject = (e: Event) => {
      const id = (e as CustomEvent).detail?.id;
      // only reset when the client really switched project (not when the same one is re-announced)
      if (id && Number(id) !== pidRef.current) { lastCart = null; setCart(null); setPid(Number(id)); }
    };
    window.addEventListener(ACTIVE_PROJECT_EVENT, onProject);
    return () => window.removeEventListener(ACTIVE_PROJECT_EVENT, onProject);
  }, []);

  const load = useCallback(async (force = true) => {
    if (!pid) return;
    // The header remounts on every page change; reuse a cart fetched in the last 30 s instead of
    // asking the server to rebuild it on each navigation.
    if (!force && lastCart && lastCartPid === pid && Date.now() - lastCartAt < 30_000) {
      setCart(lastCart);
      return;
    }
    const mine = ++seq.current;
    try {
      const fresh = await apiFetch(`/api/client/projects/${pid}/cart/`);
      if (mine !== seq.current) return;
      lastCart = fresh;
      lastCartPid = pid;
      lastCartAt = Date.now();
      setCart(fresh);
    } catch (e: any) {
      if (mine === seq.current) setNotes([e.message || "Could not load your bag."]);
    }
  }, [pid]);

  useEffect(() => {
    load(false);
    const onCart = (e: Event) => {
      const { cart: next, delta, pending } = (e as CustomEvent).detail || {};
      if (!next && delta && lastCart && lastCartPid === pid) {
        const totals = { ...lastCart.totals, count: Math.max(0, lastCart.totals.count + delta) };
        setCart((lastCart = { ...lastCart, totals }));
      }
      // still saving: don't re-read yet, and drop any older read that would undo the new count
      if (pending) { seq.current++; return; }
      if (next) {
        seq.current++;
        setCart((lastCart = next)); // response already carries the cart
        lastCartPid = pid;
        lastCartAt = Date.now();
      } else load(true);
    };
    window.addEventListener(CART_EVENT, onCart);
    return () => window.removeEventListener(CART_EVENT, onCart);
  }, [load]);

  async function remove(id: number) {
    setBusy(true);
    setNotes([]);
    try {
      const res: any = await apiFetch(`/api/client/projects/${pid}/cart/${id}/`, { method: "DELETE" });
      // one event updates this drawer and every open picker
      window.dispatchEvent(new CustomEvent(CART_EVENT, { detail: { cart: res, source: "bag" } }));
    } catch (e: any) {
      setNotes([e.message]);
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    setBusy(true);
    setNotes([]);
    try {
      const r: any = await apiFetch(`/api/client/projects/${pid}/cart/checkout/`, { method: "POST", body: "{}" });
      setNotes([`Submitted for approval.`, ...r.errors.map((e: any) => e.detail)]);
      window.dispatchEvent(new Event(CART_EVENT));
    } catch (e: any) {
      setNotes([e.message]);
    } finally {
      setBusy(false);
    }
  }

  const count = cart?.totals.count || 0;
  const inReview: any[] = (cart?.in_review || []).map((l: any) => ({ ...l, status_text: "With the office" }));
  return (
    <>
      <button type="button" aria-label={`Cart, ${count} items`} onClick={() => { setOpen(true); setNotes([]); load(true); }}
        className="relative rounded-full p-2 hover:bg-stone-100">
        <span key={count} className="inline-block animate-bounce-in">👜</span>
        {count > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-[var(--rc-green)] px-1 text-[10px] font-bold text-white">{count}</span>}
      </button>
      {open && (
        // h-screen: the blurred header is the containing block for fixed children
        <div className="fixed left-0 top-0 z-50 flex h-screen w-screen justify-end bg-black/40" onClick={() => setOpen(false)}>
          <aside role="dialog" aria-label="Your bag" className="animate-slide-in-right flex h-full w-full max-w-md flex-col rounded-l-3xl bg-[var(--rc-bg-elevated)] text-stone-900" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between border-b p-4 font-bold">
              Your bag <button type="button" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {!count && notes.length > 0 && !cart && <p role="alert" className="mb-2 text-sm text-rose-700">{notes[0]}</p>}
              {!cart && !notes.length && !noProject && (
                <div aria-busy="true" role="status" className="space-y-3">
                  {[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-xl bg-stone-100" />)}
                  <p className="text-xs text-stone-500">Loading your bag…</p>
                </div>
              )}
              {noProject && <p className="text-sm text-stone-500">No project is linked to your account yet.</p>}
              {cart && !count && !inReview.length && <p className="text-sm text-stone-500">Your bag is waiting for something lovely. <Link className="underline" href="/client/selections">Choose products</Link></p>}
              {cart?.phases.map((p: any) => (
                <section key={p.phase} className="mb-4">
                  <h3 className="text-sm font-bold">{p.label}</h3>
                  {p.lock_reason && <p className="text-xs text-rose-700">{p.lock_reason}</p>}
                  <p className="mb-2 text-xs text-stone-500">{p.included_count} included · {p.upgrade_count} upgrades · {formatMoney(p.upgrade_total)}
                    {p.quote_count ? ` · ${p.quote_count} to be priced` : ""}</p>
                  <SelectionGroups lines={p.lines} actions={(l) => (
                    <button type="button" className="text-xs text-rose-700 underline" disabled={busy} onClick={() => remove(l.id)}>Remove</button>
                  )} />
                </section>
              ))}
              {inReview.length > 0 && (
                <section>
                  <h3 className="mb-2 text-sm font-bold">Submitted, waiting for approval</h3>
                  <SelectionGroups lines={inReview} />
                </section>
              )}
            </div>
            <div className="border-t p-4 text-sm">
              {notes.map((n) => <p key={n} role="status" className="mb-2">{n}</p>)}
              <p className="mb-2">Upgrades and colours: <b>{formatMoney(cart?.totals.grand_total || 0)}</b></p>
              <button type="button" disabled={busy || !count} onClick={submit}
                className="w-full rounded-xl bg-stone-900 py-3 font-semibold text-white disabled:opacity-40">Submit for approval</button>
              <Link href="/client/my-inclusions" onClick={() => setOpen(false)} className="mt-2 block text-center underline">My Inclusions</Link>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
