"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { API_BASE, getApiBase, primeCached, storeCache } from "@/lib/api";
import { storeSession, type AuthRole } from "@/lib/auth-storage";
import { setActiveProjectId } from "@/lib/stages";

const API = API_BASE;
const STAFF_ROLES = ["OFFICE", "ADMIN", "SUPER_ADMIN"];

/**
 * After login the landing page has an empty SWR cache, so it would wait on the network.
 * Warm the critical endpoints (bounded wait) so /client and /admin can paint immediately.
 */
async function warmLandingCache(slot: AuthRole, access: string) {
  const base = getApiBase();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${access}`,
    "Content-Type": "application/json",
  };
  if (/\.devtunnels\.ms|\.ngrok/i.test(base)) {
    headers["X-Tunnel-Skip-AntiPhishing-Page"] = "true";
  }

  const get = async (path: string) => {
    const res = await fetch(`${base}${path}`, { headers });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  };

  const jobs: Promise<void>[] = [];

  if (slot === "client") {
    // ONE request fills list + detail caches the home page reads
    jobs.push(
      (async () => {
        try {
          const boot = await get("/api/client/bootstrap/");
          const list = boot?.projects || [];
          storeCache("/api/client/projects/", "client", list);
          if (boot?.project?.id) {
            setActiveProjectId(boot.project.id);
            storeCache(`/api/client/projects/${boot.project.id}/`, "client", boot.project);
            // light path alias so later ?light=1 screens can reuse
            storeCache(`/api/client/projects/${boot.project.id}/?light=1`, "client", boot.project);
          } else if (list[0]?.id) {
            setActiveProjectId(list[0].id);
          }
        } catch {
          // Fallback if bootstrap not deployed yet
          const list = await get("/api/client/projects/");
          storeCache("/api/client/projects/", "client", list);
          const rows = Array.isArray(list) ? list : list?.results || [];
          const first = rows[0];
          if (first?.id) {
            setActiveProjectId(first.id);
            try {
              const detail = await get(`/api/client/projects/${first.id}/?light=1`);
              storeCache(`/api/client/projects/${first.id}/`, "client", detail);
            } catch { /* home will retry */ }
          }
        }
      })()
    );
  } else {
    // Staff: KPIs (now cheap + cached server-side) + recent projects in parallel
    jobs.push(
      (async () => {
        const kpis = await get("/api/supervisor/projects/kpis/");
        storeCache("/api/supervisor/projects/kpis/", "staff", kpis);
      })()
    );
    jobs.push(
      (async () => {
        const recent = await get("/api/supervisor/projects/?ordering=-updated_at&page_size=8");
        storeCache("/api/supervisor/projects/?ordering=-updated_at&page_size=8", "staff", recent);
      })()
    );
  }

  // Don't hold the spinner more than 1.5s — navigate with whatever warmed.
  await Promise.race([
    Promise.allSettled(jobs),
    new Promise((r) => setTimeout(r, 1500)),
  ]);
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Download the code for every possible landing page while the person is typing their password,
  // so the move after sign-in does not have to wait for JavaScript chunks (production builds only).
  useEffect(() => {
    for (const href of ["/admin", "/client", "/supervisor/dashboard"]) {
      try {
        router.prefetch(href);
      } catch {
        /* prefetch is best-effort */
      }
    }
  }, [router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError("");
    setLoading(true);
    let navigating = false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25_000);
    try {
      const res = await fetch(`${API}/api/auth/login/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.detail || "Login failed");
        return;
      }

      // Saves into the client OR staff slot only; the other session stays logged in.
      const slot = storeSession(data);
      // /api/auth/me/ returns exactly this payload: hand it to the shell so it paints the name,
      // role and brands immediately instead of asking the server again.
      if (data.user) primeCached("/api/auth/me/", data.user, slot);

      // Warm landing-page data so the first paint is not a skeleton wall.
      if (data.access) {
        try {
          await warmLandingCache(slot, data.access);
        } catch {
          /* landing pages will fetch themselves */
        }
      }

      const roleRaw = String(data.user?.role || data.user?.profile?.role || "").toUpperCase();
      const isClient = slot === "client";
      // Return to the page that sent us here, if it belongs to this user's portal
      const next = new URLSearchParams(window.location.search).get("next") || "";
      const nextIsClient = next === "/client" || next.startsWith("/client/");
      let target: string;
      if (next.startsWith("/") && !next.startsWith("//") && nextIsClient === isClient) {
        target = next;
      } else if (isClient) {
        target = "/client";
      } else if (STAFF_ROLES.includes(roleRaw)) {
        target = "/admin"; // straight to the dashboard (no /office redirect hop)
      } else {
        target = "/supervisor/dashboard";
      }
      // Keep the button on "Signing in…" until the next screen takes over.
      navigating = true;
      router.push(target);
    } catch (err: any) {
      setError(
        err?.name === "AbortError"
          ? "The server is taking too long to respond. Please try again."
          : "Network error — is the API running?"
      );
    } finally {
      clearTimeout(timer);
      if (!navigating) setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[var(--rc-bg)] px-4">
      {/* Ambient background */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-32 -top-32 h-[28rem] w-[28rem] rounded-full bg-[var(--rc-gold)]/10 blur-[100px] animate-float" />
        <div className="absolute -bottom-24 -right-24 h-96 w-96 rounded-full bg-[var(--rc-gold)]/6 blur-[90px]" />
        <div className="absolute left-1/2 top-1/3 h-72 w-72 -translate-x-1/2 rounded-full bg-white/[0.02] blur-3xl" />
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.5) 1px, transparent 1px)",
            backgroundSize: "64px 64px",
          }}
        />
      </div>

      <div className="relative w-full max-w-[420px] animate-scale-in">
        {/* Card */}
        <div className="overflow-hidden rounded-3xl border border-white/10 bg-[var(--rc-surface)] shadow-rc-lg">
          {/* Gold-accent header band */}
          <div className="rc-gold-band relative px-8 pb-8 pt-10 text-center text-white">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--rc-gold)] text-xl font-bold text-[var(--rc-charcoal)] shadow-rc-gold animate-pulse-gold">
              R
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">ReyPro</h1>
            <p className="mt-1.5 font-display text-sm italic text-[var(--rc-gold)]">
              Your Home. Your Style. Your Choice.
            </p>
          </div>

          <div className="px-8 py-8">
            <p className="mb-6 text-center text-sm text-[var(--rc-muted)]">
              Sign in to your portal
            </p>

            <form onSubmit={onSubmit} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--rc-muted)]">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="rc-input"
                  autoComplete="email"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--rc-muted)]">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="rc-input"
                  autoComplete="current-password"
                />
              </div>

              {error && (
                <div className="animate-fade-up rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-sm text-rose-300">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="rc-btn group relative mt-2 flex w-full items-center justify-center overflow-hidden rounded-xl bg-[var(--rc-gold)] px-4 py-3.5 text-sm font-semibold text-[var(--rc-charcoal)] shadow-rc-gold transition-all duration-300 hover:-translate-y-0.5 hover:brightness-110 hover:shadow-[0_12px_32px_rgba(201,162,39,0.4)] active:translate-y-0 active:scale-[0.98] disabled:opacity-60 disabled:hover:translate-y-0"
              >
                <span className="relative z-10">
                  {loading ? "Signing in…" : "Sign in"}
                </span>
                <span className="rc-btn-shine absolute inset-0" />
              </button>
            </form>

            <div className="mt-6 flex items-center justify-between text-sm">
              <Link
                href="/forgot-password"
                className="text-[var(--rc-muted)] transition hover:text-[var(--rc-gold)]"
              >
                Forgot password?
              </Link>
              <Link
                href="/register"
                className="font-medium text-[var(--rc-text)] transition hover:text-[var(--rc-gold)]"
              >
                Create account
              </Link>
            </div>
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-[var(--rc-muted-2)] animate-fade-in">
          Multi-company selection portal · ReyCorp group
        </p>
      </div>
    </div>
  );
}
