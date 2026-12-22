/**
 * Dual-session auth: a client session and a staff session live side by side.
 *
 *   /client/*                       -> "client" slot
 *   /admin, /office, /supervisor... -> "staff" slot
 *
 * Each slot has its own access token, refresh token and user payload, so
 * logging in as admin never logs out the client (and vice versa).
 * Logging out, or a failed refresh, only clears the slot it belongs to.
 */

export type AuthRole = "client" | "staff";

const KEYS: Record<AuthRole, { access: string; refresh: string; user: string }> = {
  client: {
    access: "reypro_access_client",
    refresh: "reypro_refresh_client",
    user: "reypro_user_client",
  },
  staff: {
    access: "reypro_access_staff",
    refresh: "reypro_refresh_staff",
    user: "reypro_user_staff",
  },
};

// Kept as exports so older imports keep compiling.
export const CLIENT_TOKEN_KEY = KEYS.client.access;
export const STAFF_TOKEN_KEY = KEYS.staff.access;
export const CLIENT_USER_KEY = KEYS.client.user;
export const STAFF_USER_KEY = KEYS.staff.user;

/** Old single-slot keys. They mixed the two sessions, so they are deleted, never read. */
const LEGACY_KEYS = ["reypro_access", "reypro_user", "reypro_refresh"];

const CLIENT_ROLES = ["CLIENT", "HOMEOWNER", "HOMEOWNER_CLIENT"];

function hasWindow() {
  return typeof window !== "undefined";
}

function purgeLegacy() {
  if (!hasWindow()) return;
  for (const k of LEGACY_KEYS) localStorage.removeItem(k);
}

export function isClientPath(pathname?: string): boolean {
  if (!pathname && !hasWindow()) return false;
  const path = pathname ?? window.location.pathname;
  return path === "/client" || path.startsWith("/client/");
}

export function roleForPath(pathname?: string): AuthRole {
  return isClientPath(pathname) ? "client" : "staff";
}

/** Which slot a user belongs in, from the role the API returns. */
export function slotForUser(user: any): AuthRole {
  const raw = String(user?.role || user?.profile?.role || "").toUpperCase();
  return CLIENT_ROLES.includes(raw) ? "client" : "staff";
}

export function getAccessToken(role?: AuthRole): string | null {
  if (!hasWindow()) return null;
  purgeLegacy();
  return localStorage.getItem(KEYS[role ?? roleForPath()].access);
}

export function setAccessToken(token: string, role?: AuthRole): void {
  if (!hasWindow()) return;
  localStorage.setItem(KEYS[role ?? roleForPath()].access, token);
}

export function getRefreshToken(role?: AuthRole): string | null {
  if (!hasWindow()) return null;
  return localStorage.getItem(KEYS[role ?? roleForPath()].refresh) || null;
}

export function setRefreshToken(token: string | null | undefined, role?: AuthRole): void {
  if (!hasWindow()) return;
  const key = KEYS[role ?? roleForPath()].refresh;
  if (token) localStorage.setItem(key, token);
  else localStorage.removeItem(key);
}

export function setAuthUser(user: unknown, role?: AuthRole): void {
  if (!hasWindow()) return;
  localStorage.setItem(KEYS[role ?? roleForPath()].user, JSON.stringify(user ?? null));
}

export function getAuthUser<T = any>(role?: AuthRole): T | null {
  if (!hasWindow()) return null;
  const raw = localStorage.getItem(KEYS[role ?? roleForPath()].user);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Save a login/register response into the right slot (picked from the user's
 * role) without touching the other slot. Returns the slot used.
 */
export function storeSession(data: { access: string; refresh?: string; user?: any }): AuthRole {
  const slot = slotForUser(data.user);
  purgeLegacy();
  setAccessToken(data.access, slot);
  setRefreshToken(data.refresh, slot);
  setAuthUser(data.user, slot);
  return slot;
}

/** Log out one slot (default: the current page's). "all" clears both. */
export function clearAccessToken(scope?: AuthRole | "all"): void {
  if (!hasWindow()) return;
  const s = scope ?? roleForPath();
  const slots: AuthRole[] = s === "all" ? ["client", "staff"] : [s];
  // the remembered project belongs to whoever was signed in, so it never leaks to the next login
  if (slots.includes("client")) localStorage.removeItem("rp:active-project");
  for (const r of slots) {
    localStorage.removeItem(KEYS[r].access);
    localStorage.removeItem(KEYS[r].refresh);
    localStorage.removeItem(KEYS[r].user);
    // saved API responses go with the session
    try {
      Object.keys(sessionStorage)
        .filter((k) => k.startsWith(`rp:swr:${r}:`))
        .forEach((k) => sessionStorage.removeItem(k));
    } catch {
      /* storage unavailable */
    }
  }
  purgeLegacy();
}

export function authHeader(role?: AuthRole): HeadersInit {
  const token = getAccessToken(role);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function hasSession(role?: AuthRole): boolean {
  return !!getAccessToken(role);
}

/** Must match REFRESH_TOKEN_LIFETIME in the backend settings. */
export const SESSION_SECONDS = 4 * 60 * 60;

/** True while this slot holds a login made less than 4 hours ago. */
export function hasLiveSession(role?: AuthRole): boolean {
  const token = getRefreshToken(role);
  if (!token || !getAccessToken(role)) return false;
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "=")));
    return exp * 1000 > Date.now();
  } catch {
    return false;
  }
}
