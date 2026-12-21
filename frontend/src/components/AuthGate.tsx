"use client";

import { usePathname } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";
import { clearAccessToken, hasLiveSession, roleForPath } from "@/lib/auth-storage";

const PUBLIC_PATHS = ["/", "/login", "/register", "/forgot-password", "/reset-password", "/setup"];

/**
 * Keeps portal pages behind sign-in and ends the session when it expires.
 * This controls what is shown; the API enforces what each user may access.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/";
  const [mounted, setMounted] = useState(false);
  const isPublic = PUBLIC_PATHS.includes(pathname);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (isPublic) return;
    const check = () => {
      const role = roleForPath(pathname);
      if (hasLiveSession(role)) return;
      clearAccessToken(role);
      const next = encodeURIComponent(pathname + window.location.search);
      // Full page load so no signed-in data stays in memory
      window.location.replace(`/login?next=${next}`);
    };
    check();
    const timer = window.setInterval(check, 15_000);
    window.addEventListener("focus", check);
    window.addEventListener("storage", check); // signed out in another tab
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("storage", check);
    };
  }, [pathname, isPublic]);

  if (isPublic) return <>{children}</>;

  // After login the token is already in localStorage — show the portal immediately.
  // Only blank when we truly have no session (or we are still on the server render).
  const live =
    typeof window !== "undefined" && hasLiveSession(roleForPath(pathname));
  if (live) return <>{children}</>;

  // A themed blank (not `null`) so a full page load never flashes white while the session is checked.
  if (!mounted) {
    return <div className="min-h-screen bg-[var(--rc-bg)]" aria-busy="true" />;
  }
  return <div className="min-h-screen bg-[var(--rc-bg)]" aria-busy="true" />;
}
