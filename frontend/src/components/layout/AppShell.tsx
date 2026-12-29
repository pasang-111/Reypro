"use client";

import { PageGuide } from "@/components/shared/PageGuide";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";
import { cn, apiFetch, apiFetchCached } from "@/lib/api";
import { clearAccessToken, getAuthUser } from "@/lib/auth-storage";
import type { Brand, UserMe } from "@/lib/types";
import { normalizeRole, isStaff, homeFor, type Role } from "@/lib/roles";

type NavItem = { href: string; label: string; icon: string; roles?: Role[] };

const NAV: NavItem[] = [
  // Office / Admin
  { href: "/admin/dashboard", label: "Dashboard", icon: "📊", roles: ["admin", "office", "coordinator"] },
  { href: "/admin/readiness", label: "Readiness", icon: "📋", roles: ["admin", "office"] },
  { href: "/admin/projects", label: "Projects", icon: "🏗️", roles: ["admin", "supervisor", "coordinator", "office"] },
  { href: "/admin/clients", label: "Clients", icon: "👥", roles: ["admin", "office", "supervisor", "coordinator"] },
  { href: "/admin/contracts", label: "Contracts", icon: "📝", roles: ["admin", "office"] },
  { href: "/admin/packages", label: "Packages", icon: "📦", roles: ["admin", "office"] },
  { href: "/admin/matrix", label: "Price matrix", icon: "▦", roles: ["admin", "office", "coordinator"] },
  { href: "/admin/products", label: "Catalogue", icon: "🛒", roles: ["admin", "coordinator", "office"] },
  { href: "/admin/categories", label: "Categories", icon: "📂", roles: ["admin", "coordinator", "office"] },
  { href: "/admin/colours", label: "Colours", icon: "🎨", roles: ["admin", "coordinator", "office"] },
  { href: "/admin/workflows", label: "Workflows", icon: "🔄", roles: ["admin", "office"] },
  { href: "/admin/approvals", label: "Approvals", icon: "✅", roles: ["admin", "office", "supervisor", "coordinator"] },
  { href: "/admin/pricing", label: "Pricing", icon: "🧮", roles: ["admin", "office"] },
  { href: "/admin/invoices", label: "Invoices", icon: "💳", roles: ["admin", "office"] },
  { href: "/admin/deadlines", label: "Deadlines", icon: "📅", roles: ["admin", "office"] },
  { href: "/admin/brands", label: "Brands", icon: "🏷️", roles: ["admin"] },
  { href: "/admin/users", label: "Users", icon: "👤", roles: ["admin"] },
  { href: "/admin/contributions", label: "Contributions", icon: "📎", roles: ["admin", "office", "supervisor", "coordinator"] },
  { href: "/admin/audit", label: "Audit log", icon: "📜", roles: ["admin", "office"] },
  { href: "/admin/legacy", label: "Legacy migrate", icon: "🧰", roles: ["admin"] },
  { href: "/admin/settings", label: "Settings", icon: "⚙️", roles: ["admin", "office"] },
  // Client
  { href: "/client", label: "My Build", icon: "🏠", roles: ["client"] },
  { href: "/client/progress", label: "My Progress", icon: "📈", roles: ["client"] },
  { href: "/client/selections", label: "My Selections", icon: "✨", roles: ["client"] },
  { href: "/client/payments", label: "Payments", icon: "💰", roles: ["client"] },
];

function roleOf(user: UserMe | null): Role {
  return normalizeRole(user?.profile?.role || user?.role);
}

export function AppShell({
  children,
  title,
  subtitle,
  actions,
  forcedRole,
}: {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  forcedRole?: Role;
}) {
  const pathname = usePathname();
  const router = useRouter();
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
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    apiFetchCached<UserMe>("/api/auth/me/", { ttlMs: 5 * 60_000 })
      .then((u) => {
        setUser(u);
        const b = u.brands || u.profile?.brands || [];
        setBrands(b);
        if (b.length && activeBrandId == null) setActiveBrandId(b[0].id);
      })
      .catch(() => {
        /* unauthenticated pages handle themselves */
      });
  }, []);

  useEffect(() => {
    const brand = brands.find((b) => b.id === activeBrandId);
    if (!brand) return;
    const root = document.documentElement;
    if (brand.primary_color) root.style.setProperty("--brand-primary", brand.primary_color);
    if (brand.secondary_color) root.style.setProperty("--brand-secondary", brand.secondary_color);
    if (brand.accent_color) root.style.setProperty("--brand-accent", brand.accent_color);
  }, [activeBrandId, brands]);

  const role = normalizeRole(forcedRole || roleOf(user));
  const visibleNav = NAV.filter((n) => {
    if (!n.roles) return true;
    return n.roles.map(normalizeRole).includes(role);
  });

  function logout() {
    // Only clear staff session — client tab stays logged in
    clearAccessToken("staff");
    router.push("/login");
  }

  const activeBrand = brands.find((b) => b.id === activeBrandId);

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform lg:static lg:translate-x-0",
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex h-14 items-center gap-2 border-b border-slate-100 px-4">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold text-white"
            style={{ background: "var(--brand-primary, #0F172A)" }}
          >
            R
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">Reypro</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              {activeBrand?.name || "Multi-brand CRM"}
            </div>
          </div>
        </div>

        {brands.length > 1 && (
          <div className="border-b border-slate-100 p-3">
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Active brand
            </label>
            <select
              value={activeBrandId ?? ""}
              onChange={(e) => setActiveBrandId(Number(e.target.value) || null)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
          {visibleNav.map((item) => {
            const active = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setSidebarOpen(false)}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition",
                  active
                    ? "bg-[var(--brand-primary,#0F172A)] text-white"
                    : "text-slate-600 hover:bg-slate-100"
                )}
              >
                <span className="text-base leading-none">{item.icon}</span>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-100 p-3">
          <div className="mb-2 truncate text-xs text-slate-500">
            {user?.email || "Not signed in"}
            {role && (
              <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium uppercase">
                {role.replace(/_/g, " ")}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-left text-sm text-slate-600 hover:bg-slate-50"
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur">
          <button
            type="button"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open menu"
          >
            ☰
          </button>
          <div className="min-w-0 flex-1">
            {title && <h1 className="truncate text-base font-semibold">{title}</h1>}
            {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
          </div>
          {actions}
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8"><PageGuide />{children}</main>
      </div>
    </div>
  );
}
