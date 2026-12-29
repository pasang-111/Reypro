"use client";

import { PageGuide } from "@/components/shared/PageGuide";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useEffect, useRef, useState } from "react";
import { cn, peekCache, swrFetch } from "@/lib/api";
import { getActiveProjectId } from "@/lib/stages";
import { clearAccessToken } from "@/lib/auth-storage";
import { PACKAGE_BADGE, type PackageTier } from "@/lib/reycorp-types";
import { CartButton } from "@/components/client/CartButton";
import { NotificationBar } from "@/components/shared/NotificationBar";

type NavItem = { href: string; label: string; icon: string };

/** Everyday pages — always visible on desktop. */
const PRIMARY: NavItem[] = [
  { href: "/client", label: "My Build", icon: "🏠" },
  { href: "/client/progress", label: "Progress", icon: "📈" },
  { href: "/client/selections", label: "Selections", icon: "✅" },
  { href: "/client/colours", label: "Colours", icon: "🎨" },
  { href: "/client/variations", label: "Approve & Sign", icon: "✍️" },
  { href: "/client/payments", label: "Invoices", icon: "💳" },
];

/** Less frequent pages — tucked under "More" so the bar stays calm. */
const MORE: NavItem[] = [
  { href: "/client/my-inclusions", label: "My Inclusions", icon: "📋" },
  { href: "/client/contributions", label: "My Contributions", icon: "📎" },
  { href: "/client/projects", label: "All Projects", icon: "🗺️" },
];

const ALL = [...PRIMARY, ...MORE];

function isActive(pathname: string, href: string) {
  return pathname === href || (href !== "/client" && pathname.startsWith(href));
}

/** Close a dropdown when clicking outside it or pressing Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

export function ClientLuxuryShell({
  children,
  packageTier,
  clientName,
  siteAddress,
  title,
  subtitle,
}: {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  packageTier?: PackageTier | "";
  clientName?: string;
  siteAddress?: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [menu, setMenu] = useState(false); // mobile drawer
  const [moreOpen, setMoreOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const pkg = packageTier ? PACKAGE_BADGE[packageTier as PackageTier] : null;
  const moreRef = useDismiss(moreOpen, () => setMoreOpen(false));
  const userRef = useDismiss(userOpen, () => setUserOpen(false));
  const moreActive = MORE.some((n) => isActive(pathname, n.href));
  const initial = (clientName || "Me").trim().charAt(0).toUpperCase();

  function signOut() {
    clearAccessToken("client");
    router.push("/login");
  }

  // Close menus on navigation
  // From the home page only, load the two marketplaces one after the other once the page has settled.
  // Doing it on every page made two heavy downloads compete with the page the client asked for.
  useEffect(() => {
    if (window.location.pathname !== "/client") return;
    let stopped = false;
    const timer = window.setTimeout(async () => {
      const pinned = getActiveProjectId();
      for (const phase of ["sof", "internal"]) {
        const base = `/api/client/marketplace-bootstrap/?phase=${phase}`;
        const path = pinned ? `${base}&project=${pinned}` : base;
        if (stopped) return;
        if (!peekCache(path, "client")) await swrFetch(path, () => {}, { role: "client" }).catch(() => {});
      }
    }, 3000);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
    setMenu(false);
    setMoreOpen(false);
    setUserOpen(false);
  }, [pathname]);

  return (
    <div className="min-h-screen bg-[var(--rc-bg)] text-[var(--rc-text)]">
      <header className="sticky top-0 z-40 border-b border-[var(--rc-border)] bg-white/95 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
          {/* Mobile menu button */}
          <button
            type="button"
            className="-ml-1 rounded-lg p-2 text-[var(--rc-muted)] transition hover:bg-[var(--rc-surface-3)] hover:text-[var(--rc-text)] lg:hidden"
            onClick={() => setMenu((v) => !v)}
            aria-label={menu ? "Close menu" : "Open menu"}
            aria-expanded={menu}
          >
            <span className="block text-xl leading-none">{menu ? "✕" : "☰"}</span>
          </button>

          {/* Brand */}
          <Link href="/client" className="group flex shrink-0 items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--rc-green)] text-base font-black text-white transition group-hover:scale-105">
              R
            </div>
            <span className="hidden text-base font-extrabold tracking-tight text-[var(--rc-ink)] sm:block">
              ReyPro
            </span>
          </Link>

          {/* Desktop navigation */}
          <nav className="ml-2 hidden h-full items-stretch gap-1 lg:flex" aria-label="Main">
            {PRIMARY.map((n) => {
              const active = isActive(pathname, n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex items-center px-3 text-sm font-semibold transition-colors",
                    active
                      ? "text-[var(--rc-green)]"
                      : "text-[var(--rc-muted)] hover:text-[var(--rc-text)]"
                  )}
                >
                  {n.label}
                  <span
                    className={cn(
                      "absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-[var(--rc-green)] transition-opacity",
                      active ? "opacity-100" : "opacity-0"
                    )}
                  />
                </Link>
              );
            })}

            {/* More */}
            <div className="relative flex items-stretch" ref={moreRef}>
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                className={cn(
                  "relative flex items-center gap-1 px-3 text-sm font-semibold transition-colors",
                  moreActive || moreOpen
                    ? "text-[var(--rc-green)]"
                    : "text-[var(--rc-muted)] hover:text-[var(--rc-text)]"
                )}
              >
                More
                <span className={cn("text-[10px] transition-transform", moreOpen && "rotate-180")}>▾</span>
                <span
                  className={cn(
                    "absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-[var(--rc-green)] transition-opacity",
                    moreActive ? "opacity-100" : "opacity-0"
                  )}
                />
              </button>
              {moreOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-full z-50 mt-1 w-56 overflow-hidden rounded-xl border border-[var(--rc-border)] bg-white py-1.5 shadow-lg animate-fade-up"
                >
                  {MORE.map((n) => (
                    <Link
                      key={n.href}
                      href={n.href}
                      role="menuitem"
                      className={cn(
                        "flex items-center gap-2.5 px-4 py-2.5 text-sm font-medium transition",
                        isActive(pathname, n.href)
                          ? "bg-[var(--rc-surface-3)] text-[var(--rc-green)]"
                          : "text-[var(--rc-text)] hover:bg-[var(--rc-surface-3)]"
                      )}
                    >
                      <span className="w-5 text-center">{n.icon}</span>
                      {n.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </nav>

          {/* Right cluster: bell · cart · account */}
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <NotificationBar apiPath="/api/client/notifications/" variant="light" />
            <CartButton />

            <div className="relative" ref={userRef}>
              <button
                type="button"
                onClick={() => setUserOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={userOpen}
                aria-label="Account menu"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--rc-surface-3)] text-sm font-bold text-[var(--rc-ink)] ring-1 ring-[var(--rc-border)] transition hover:ring-[var(--rc-green)]"
              >
                {initial}
              </button>
              {userOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-xl border border-[var(--rc-border)] bg-white shadow-lg animate-fade-up"
                >
                  <div className="border-b border-[var(--rc-border)] px-4 py-3">
                    <div className="truncate text-sm font-bold text-[var(--rc-ink)]">
                      {clientName || "My account"}
                    </div>
                    {siteAddress && (
                      <div className="mt-0.5 truncate text-xs text-[var(--rc-muted)]">{siteAddress}</div>
                    )}
                    {pkg && (
                      <span
                        className={cn(
                          "mt-2 inline-block rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider",
                          pkg.className
                        )}
                      >
                        {pkg.label}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={signOut}
                    className="block w-full px-4 py-2.5 text-left text-sm font-medium text-[var(--rc-text)] transition hover:bg-[var(--rc-surface-3)]"
                  >
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mobile / tablet drawer */}
        {menu && (
          <div className="max-h-[calc(100vh-4rem)] overflow-y-auto border-t border-[var(--rc-border)] bg-white px-4 py-3 lg:hidden animate-fade-up">
            {ALL.map((n, i) => (
              <div key={n.href}>
                {i === PRIMARY.length && (
                  <div className="mb-1 mt-3 px-3 text-[11px] font-bold uppercase tracking-wider text-[var(--rc-muted-2)]">
                    More
                  </div>
                )}
                <Link
                  href={n.href}
                  className={cn(
                    "flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold transition",
                    isActive(pathname, n.href)
                      ? "bg-[var(--rc-green)] text-white"
                      : "text-[var(--rc-text)] hover:bg-[var(--rc-surface-3)]"
                  )}
                >
                  <span className="w-5 text-center text-base">{n.icon}</span>
                  {n.label}
                </Link>
              </div>
            ))}
            <button
              type="button"
              onClick={signOut}
              className="mt-3 w-full rounded-xl border border-[var(--rc-border)] px-3 py-3 text-left text-sm font-semibold text-[var(--rc-muted)] transition hover:bg-[var(--rc-surface-3)]"
            >
              Sign out
            </button>
          </div>
        )}
      </header>

      {(clientName || siteAddress) && (
        <div className="hidden border-b border-[var(--rc-border)] bg-white sm:block">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm sm:px-6">
            {clientName && <span className="font-bold text-[var(--rc-text)]">{clientName}</span>}
            {siteAddress && <span className="text-[var(--rc-muted)]">{siteAddress}</span>}
          </div>
        </div>
      )}

      <main key={pathname} className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 animate-fade-up">
        {title && (
          <div className="mb-8">
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-[var(--rc-ink)]">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-2 max-w-2xl text-sm font-medium text-[var(--rc-muted)]">{subtitle}</p>
            )}
          </div>
        )}
        <PageGuide />
        {children}
      </main>

      <footer className="border-t border-[var(--rc-border)] bg-white py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 text-center sm:flex-row sm:text-left sm:px-6">
          <div>
            <div className="text-sm font-extrabold text-[var(--rc-ink)]">ReyPro</div>
            <div className="text-xs font-semibold text-[var(--rc-green)]">Your home, one step at a time</div>
          </div>
          <p className="text-xs font-medium text-[var(--rc-muted-2)]">
            © {new Date().getFullYear()} ReyCorp group · Client portal
          </p>
        </div>
      </footer>
    </div>
  );
}
