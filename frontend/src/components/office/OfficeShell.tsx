"use client";

import { PageGuide } from "@/components/shared/PageGuide";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";
import { apiFetch, apiFetchCached, cn } from "@/lib/api";
import { clearAccessToken, getAuthUser } from "@/lib/auth-storage";
import { NotificationBar } from "@/components/shared/NotificationBar";
import type { UserMe, Brand } from "@/lib/types";

type NavItem = { href: string; label: string; icon: string; section?: string };

const NAV: NavItem[] = [
  // M1 readiness & overview
  { href: "/admin", label: "Dashboard", icon: "◈", section: "Overview" },
  { href: "/admin/readiness", label: "System Readiness", icon: "●", section: "Overview" },
  { href: "/admin/project", label: "Projects", icon: "⌂", section: "Overview" },
  { href: "/admin/clients", label: "Clients", icon: "👤", section: "Overview" },
  { href: "/admin/approvals", label: "Selection Approvals", icon: "✓", section: "Overview" },
  // Marketplace & catalogue (M2/M4)
  { href: "/supervisor/selections", label: "Selection Studio", icon: "◇", section: "Marketplace" },
  { href: "/admin/products", label: "Product Catalogue", icon: "▣", section: "Marketplace" },
  { href: "/admin/categories", label: "Categories", icon: "☰", section: "Marketplace" },
  { href: "/admin/packages", label: "Inclusion Packages", icon: "◆", section: "Marketplace" },
  { href: "/admin/matrix", label: "Price Matrix", icon: "▦", section: "Marketplace" },
  { href: "/admin/colours", label: "Colour & Finish", icon: "◐", section: "Marketplace" },
  // Contracts & workflow (M3/M6/M7/M9)
  { href: "/admin/contracts", label: "Contracts", icon: "▤", section: "Contracts" },
  { href: "/admin/workflows", label: "Workflow Builder", icon: "⇄", section: "Contracts" },
  // Finance & ops (M10/M11)
  { href: "/admin/pricing", label: "Pricing", icon: "#", section: "Finance" },
  { href: "/admin/invoices", label: "Invoices & Payments", icon: "$", section: "Finance" },
  { href: "/admin/deadlines", label: "Deadlines & Claims", icon: "◷", section: "Finance" },
  { href: "/admin/suppliers", label: "Suppliers", icon: "◎", section: "Procurement" },
  // Integrity & settings (M1/M11)
  { href: "/admin/integrity", label: "Selection Integrity", icon: "◎", section: "Integrity" },
  { href: "/admin/contributions", label: "Client Contributions", icon: "✎", section: "Integrity" },
  { href: "/admin/audit", label: "Audit Log", icon: "☰", section: "Integrity" },
  { href: "/admin/legacy", label: "Legacy Assistant", icon: "↺", section: "Integrity" },
  { href: "/admin/settings", label: "System Settings", icon: "⚙", section: "Settings" },
  { href: "/admin/users", label: "Users & Roles", icon: "☺", section: "Settings" },
  { href: "/admin/brands", label: "Brands / Companies", icon: "⬡", section: "Settings" },
];

function isActive(pathname: string, href: string) {
  if (href === "/admin") return pathname === "/admin" || pathname === "/office";
  if (href === "/admin/clients") {
    return pathname === "/admin/clients" || pathname.startsWith("/admin/clients/");
  }
  if (href === "/admin/brands") {
    return pathname === "/admin/brands" || pathname.startsWith("/admin/brands/");
  }
  if (href === "/admin/project") {
    return (
      pathname === "/admin/project" ||
      pathname.startsWith("/admin/project/") ||
      pathname === "/admin/projects" ||
      pathname.startsWith("/admin/projects/")
    );
  }
  return pathname === href || pathname.startsWith(href + "/");
}

export function OfficeShell({
  children,
  title,
  subtitle,
  actions,
}: {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Paint instantly from the user saved at login; the cached /me call below only refreshes it.
  const [user, setUser] = useState<UserMe | null>(() => getAuthUser<UserMe>("staff"));
  const [brands, setBrands] = useState<Brand[]>(() => {
    const u = getAuthUser<UserMe>("staff");
    return ((u?.brands || u?.profile?.brands || []) as Brand[]);
  });
  const [activeBrandId, setActiveBrandId] = useState<number | null>(() => {
    const u = getAuthUser<UserMe>("staff");
    const b = ((u?.brands || u?.profile?.brands || []) as Brand[]);
    return b.length ? b[0].id : null;
  });

  useEffect(() => {
    apiFetchCached<UserMe>("/api/auth/me/", { ttlMs: 5 * 60_000 })
      .then((u) => {
        setUser(u);
        const b = (u.brands || u.profile?.brands || []) as Brand[];
        setBrands(b);
        if (b.length && activeBrandId == null) setActiveBrandId(b[0].id);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const brand = brands.find((b) => b.id === activeBrandId);
    if (!brand) return;
    const root = document.documentElement;
    if (brand.primary_color) root.style.setProperty("--brand-primary", brand.primary_color);
    if (brand.secondary_color) root.style.setProperty("--brand-secondary", brand.secondary_color);
    if (brand.accent_color) root.style.setProperty("--brand-accent", brand.accent_color);
  }, [activeBrandId, brands]);

  const sections = Array.from(new Set(NAV.map((n) => n.section).filter(Boolean))) as string[];
  const displayName =
    [user?.first_name, user?.last_name].filter(Boolean).join(" ") ||
    user?.email ||
    "Staff";
  const roleLabel = (user?.profile?.role || user?.role || "staff").toString().replace(/_/g, " ");

  return (
    <div className="flex min-h-screen bg-[var(--rc-bg)] text-[var(--rc-text)]">
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[16.5rem] flex-col bg-[var(--rc-surface)] text-stone-200 shadow-rc-lg border-r border-white/8 transition-transform duration-300 lg:static lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex h-16 items-center gap-3 border-b border-white/10 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--rc-gold)] to-amber-700 text-sm font-bold text-[var(--rc-charcoal)] shadow-sm">
            R
          </div>
          <div className="min-w-0">
            <div className="truncate font-display text-sm font-semibold tracking-tight text-white">
              ReyPro
            </div>
            <div className="truncate text-[10px] uppercase tracking-widest text-stone-500">
              Office / Admin
            </div>
          </div>
        </div>

        {brands.length > 0 && (
          <div className="border-b border-white/10 px-3 py-3">
            <label className="mb-1 block px-1 text-[10px] font-semibold uppercase tracking-widest text-stone-500">
              Company
            </label>
            <select
              value={activeBrandId ?? ""}
              onChange={(e) => setActiveBrandId(Number(e.target.value) || null)}
              className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-stone-200 outline-none focus:border-[var(--rc-gold)]/50"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id} className="bg-stone-900 text-white">
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {sections.map((section) => (
            <div key={section} className="mb-4">
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-500">
                {section}
              </div>
              {NAV.filter((n) => n.section === section).map((item) => {
                const active = isActive(pathname, item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setOpen(false)}
                    className={cn(
                      "mb-0.5 flex items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-[13px] font-medium transition-all",
                      active
                        ? "bg-[var(--rc-gold)]/15 text-[var(--rc-gold)] shadow-inner"
                        : "text-stone-400 hover:bg-white/5 hover:text-white"
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-6 w-6 items-center justify-center rounded-lg text-xs",
                        active ? "bg-[var(--rc-gold)]/20" : "bg-white/5"
                      )}
                    >
                      {item.icon}
                    </span>
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 p-3">
          <div className="mb-2 flex items-center gap-2.5 rounded-xl px-2.5 py-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-stone-600 to-stone-800 text-xs font-bold text-white">
              {(displayName || "S").charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-white">{displayName}</div>
              <div className="truncate text-[10px] capitalize text-stone-500">{roleLabel}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              clearAccessToken("staff");
              router.push("/login");
            }}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-stone-400 transition hover:bg-white/5 hover:text-white"
          >
            <span className="opacity-60">↩</span> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-white/8 bg-[var(--rc-surface)]/80 px-4 shadow-rc-sm backdrop-blur-xl sm:px-6">
          <button
            type="button"
            className="rounded-xl p-2 text-[var(--rc-muted)] transition hover:bg-white/5 hover:text-[var(--rc-text)] lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
          >
            ☰
          </button>
          <div className="min-w-0 flex-1">
            {title && (
              <h1 className="truncate font-display text-lg font-semibold tracking-tight text-[var(--rc-text)]">
                {title}
              </h1>
            )}
            {subtitle && (
              <p className="truncate text-xs text-[var(--rc-muted)]">{subtitle}</p>
            )}
          </div>
          <NotificationBar apiPath="/api/supervisor/notifications/" />
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8 animate-fade-up"><PageGuide />{children}</main>
      </div>
    </div>
  );
}
