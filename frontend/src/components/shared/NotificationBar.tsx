"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, cn } from "@/lib/api";

type N = {
  id: number;
  title: string;
  body: string;
  kind: string;
  link: string;
  is_read: boolean;
  created_at: string;
  project_id?: number | null;
};

/** Where a notification opens when the server did not give it a link. */
function resolveLink(n: N, apiPath: string): string {
  if (n.link) return n.link;
  const isClient = apiPath.includes("/api/client/");
  if (isClient) return "/client/selections";
  return "/admin/approvals";
}

const notifCache: Record<string, { items: any[]; unread: number; t: number }> = {};

export function NotificationBar({
  apiPath = "/api/supervisor/notifications/",
  variant = "dark",
}: {
  apiPath?: string;
  /** "dark" = bell on a dark header (staff). "light" = bell on a white header (client). */
  variant?: "dark" | "light";
}) {
  const [open, setOpen] = useState(false);
  // Module-level cache: the shell remounts on every navigation, so start from the last
  // known list instead of an empty bell + a fresh request on every click.
  const cached = notifCache[apiPath];
  const [items, setItems] = useState<N[]>(cached?.items ?? []);
  const [unread, setUnread] = useState(cached?.unread ?? 0);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ unread: number; results: N[] }>(apiPath);
      const next = { items: data.results || [], unread: data.unread || 0, t: Date.now() };
      notifCache[apiPath] = next;
      setItems(next.items);
      setUnread(next.unread);
    } catch {
      /* endpoint may not be reachable — keep showing what we had */
    }
  }, [apiPath]);

  useEffect(() => {
    const c = notifCache[apiPath];
    if (!c || Date.now() - c.t > 30_000) load(); // fresh enough? skip the request
    // poll every 60s, and only while the tab is visible
    const t = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) load();
    }, 60_000);
    return () => clearInterval(t);
  }, [load, apiPath]);

  async function markAll() {
    try {
      await apiFetch(apiPath, { method: "POST", body: "{}" });
      setUnread(0);
      setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } catch {
      /* ignore */
    }
  }

  async function markOne(n: N) {
    setOpen(false);
    if (n.is_read) return;
    setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
    setUnread((u) => Math.max(0, u - 1));
    try {
      await apiFetch(apiPath, { method: "POST", body: JSON.stringify({ ids: [n.id] }) });
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) load();
        }}
        className={cn(
          "relative rounded-full p-2 transition",
          variant === "dark"
            ? "text-stone-300 hover:bg-white/10 hover:text-white"
            : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
        )}
        aria-label="Notifications"
      >
        <span className="text-base">🔔</span>
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-stone-200 bg-white text-stone-900 shadow-xl">
            <div className="flex items-center justify-between border-b border-stone-100 px-4 py-3">
              <span className="text-sm font-semibold">Notifications</span>
              {unread > 0 && (
                <button
                  type="button"
                  onClick={markAll}
                  className="text-xs font-medium text-amber-700 hover:underline"
                >
                  Mark all read
                </button>
              )}
            </div>
            <ul className="max-h-80 overflow-y-auto">
              {items.length === 0 && (
                <li className="px-4 py-8 text-center text-sm text-stone-400">
                  No notifications yet
                </li>
              )}
              {items.map((n) => (
                <li key={n.id}>
                  <Link
                    href={resolveLink(n, apiPath)}
                    onClick={() => markOne(n)}
                    className={cn(
                      "block px-4 py-3 text-sm transition hover:bg-stone-50",
                      !n.is_read && "bg-amber-50/70"
                    )}
                  >
                    <div className="font-medium text-stone-900">{n.title}</div>
                    {n.body && (
                      <div className="mt-0.5 line-clamp-2 text-xs text-stone-500">{n.body}</div>
                    )}
                    <div className="mt-1 text-[10px] text-stone-400">
                      {n.created_at ? new Date(n.created_at).toLocaleString() : ""}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
