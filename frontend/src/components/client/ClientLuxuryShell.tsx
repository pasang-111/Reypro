"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useState } from "react";
import { cn } from "@/lib/api";
import { clearAccessToken } from "@/lib/auth-storage";
import { PACKAGE_BADGE, type PackageTier } from "@/lib/reycorp-types";
import { CartButton } from "@/components/client/CartButton";
import { NotificationBar } from "@/components/shared/NotificationBar";

/** Marketplace removed from nav — selections flow opens the shop automatically */
const NAV = [
  { href: "/client", label: "My Build", icon: "🏠" },
  { href: "/client/progress", label: "My Progress", icon: "📈" },
  { href: "/client/projects", label: "Progress", icon: "🗺️" },
  { href: "/client/colours", label: "Colour Studio", icon: "🎨" },
  { href: "/client/selections", label: "My Selections", icon: "✅" },
  { href: "/client/my-inclusions", label: "My Inclusions", icon: "📋" },
  { href: "/client/contributions", label: "My Contributions", icon: "📎" },
  { href: "/client/payments", label: "Invoices", icon: "💳" },
];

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
  const [menu, setMenu] = useState(false);
  const pkg = packageTier ? PACKAGE_BADGE[packageTier as PackageTier] : null;

  return (
    <div className="min-h-screen bg-[var(--rc-bg)] text-[var(--rc-text)]">
      {/* Top bar — bright, playful */}
      <header className="sticky top-0 z-40 border-b-2 border-[var(--rc-border)] bg-white/95 shadow-sm backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6">
          <button
            type="button"
            className="rounded-xl p-2 text-[var(--rc-muted)] transition hover:bg-[var(--rc-surface-3)] hover:text-[var(--rc-text)] md:hidden"
            onClick={() => setMenu(!menu)}
            aria-label="Menu"
          >
            <span className="text-xl">{menu ? "✕" : "☰"}</span>
          </button>

          <Link href="/client" className="flex items-center gap-2.5 group">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--rc-green)] text-lg font-black text-white shadow-[0_3px_0_0_var(--rc-green-dark)] transition group-hover:scale-105">
              R
            </div>
            <div className="hidden sm:block">
              <div className="text-base font-extrabold tracking-tight text-[var(--rc-ink)]">
                ReyPro
              </div>
              <div className="text-[11px] font-semibold text-[var(--rc-green)]">
                Build your dream home
              </div>
            </div>
          </Link>

          <nav className="ml-3 hidden items-center gap-1 md:flex">
            {NAV.map((n) => {
              const active =
                pathname === n.href ||
                (n.href !== "/client" && pathname.startsWith(n.href));
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={cn(
                    "rounded-2xl px-3.5 py-2 text-[13px] font-bold transition-all duration-200",
                    active
                      ? "bg-[var(--rc-green)] text-white shadow-[0_3px_0_0_var(--rc-green-dark)]"
                      : "text-[var(--rc-muted)] hover:bg-[var(--rc-surface-3)] hover:text-[var(--rc-text)]"
                  )}
                >
                  <span className="mr-1.5 opacity-90">{n.icon}</span>
                  {n.label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2.5">
            <NotificationBar apiPath="/api/client/notifications/" variant="light" />
            <CartButton />
            <span
              className={cn(
                "rounded-full px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider",
                pkg?.className || "bg-[var(--rc-yellow-soft)] text-amber-800"
              )}
            >
              {pkg?.label}
            </span>
            <button
              type="button"
              onClick={() => {
                clearAccessToken("client");
                router.push("/login");
              }}
              className="hidden rounded-2xl border-2 border-[var(--rc-border)] px-3 py-1.5 text-xs font-bold text-[var(--rc-muted)] transition hover:border-[var(--rc-border-strong)] hover:bg-[var(--rc-surface-3)] hover:text-[var(--rc-text)] sm:block"
            >
              Sign out
            </button>
          </div>
        </div>

        {menu && (
          <div className="border-t-2 border-[var(--rc-border)] bg-white px-4 py-3 md:hidden animate-fade-up">
            {NAV.map((n) => {
              const active =
                pathname === n.href ||
                (n.href !== "/client" && pathname.startsWith(n.href));
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  onClick={() => setMenu(false)}
                  className={cn(
                    "mb-1 flex items-center gap-2.5 rounded-2xl px-3 py-3 text-sm font-bold transition",
                    active
                      ? "bg-[var(--rc-green)] text-white"
                      : "text-[var(--rc-muted)] hover:bg-[var(--rc-surface-3)] hover:text-[var(--rc-text)]"
                  )}
                >
                  <span className="text-lg">{n.icon}</span> {n.label}
                </Link>
              );
            })}
          </div>
        )}
      </header>

      {(clientName || siteAddress) && (
        <div className="border-b-2 border-[var(--rc-border)] bg-white">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm sm:px-6">
            {clientName && (
              <span className="font-bold text-[var(--rc-text)]">{clientName}</span>
            )}
            {siteAddress && (
              <span className="text-[var(--rc-muted)]">{siteAddress}</span>
            )}
          </div>
        </div>
      )}

      <main
        key={pathname}
        className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 animate-fade-up"
      >
        {title && (
          <div className="mb-8">
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-[var(--rc-ink)]">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-2 max-w-2xl text-sm font-medium text-[var(--rc-muted)]">
                {subtitle}
              </p>
            )}
          </div>
        )}
        {children}
      </main>

      <footer className="border-t-2 border-[var(--rc-border)] bg-white py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 text-center sm:flex-row sm:text-left sm:px-6">
          <div>
            <div className="text-sm font-extrabold text-[var(--rc-ink)]">ReyPro</div>
            <div className="text-xs font-semibold text-[var(--rc-green)]">
              Your home, one step at a time
            </div>
          </div>
          <p className="text-xs font-medium text-[var(--rc-muted-2)]">
            © {new Date().getFullYear()} ReyCorp group · Client portal
          </p>
        </div>
      </footer>
    </div>
  );
}