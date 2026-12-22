/**
 * ReyPro API client
 *
 * ALL hosts come from environment variables — never hardcode tunnels or 127.0.0.1 in app code.
 *
 * Frontend (Next.js) — set in frontend/.env.local then restart `npm run dev`:
 *   NEXT_PUBLIC_API_URL=http://127.0.0.1:8000          # required: Django API origin (no trailing slash)
 *   NEXT_PUBLIC_MEDIA_URL=http://127.0.0.1:8000         # optional: defaults to NEXT_PUBLIC_API_URL
 *
 * Backend (Django) — set in backend/.env:
 *   CORS_ALLOWED_ORIGINS=http://localhost:3000
 *   CSRF_TRUSTED_ORIGINS=http://localhost:3000
 *   ALLOWED_HOSTS=localhost,127.0.0.1
 *   PUBLIC_API_URL=http://127.0.0.1:8000               # optional absolute media base in serializers
 */
import {
  getAccessToken,
  getAuthUser,
  setAccessToken,
  getRefreshToken,
  setRefreshToken,
  clearAccessToken,
  roleForPath,
  type AuthRole,
} from "@/lib/auth-storage";

function stripSlash(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/**
 * Django API origin. Driven only by NEXT_PUBLIC_API_URL.
 * Change the env file to move between local / tunnel / staging / production.
 */
export function getApiBase(): string {
  const env = stripSlash(process.env.NEXT_PUBLIC_API_URL || "");
  if (env) return env;
  // Soft fallback so the app still boots if .env was forgotten — log once.
  if (typeof window !== "undefined" && !(window as any).__reypro_api_env_warned) {
    (window as any).__reypro_api_env_warned = true;
    console.error(
      "[ReyPro] NEXT_PUBLIC_API_URL is not set. Create frontend/.env.local with e.g.\n" +
        "  NEXT_PUBLIC_API_URL=http://127.0.0.1:8000\n" +
        "then restart the Next.js dev server."
    );
  }
  return "http://127.0.0.1:8000";
}

/**
 * Origin used for /media/* paths. Defaults to API origin.
 * Set NEXT_PUBLIC_MEDIA_URL only if media is on a CDN or different host.
 */
export function getMediaBase(): string {
  const env = stripSlash(process.env.NEXT_PUBLIC_MEDIA_URL || "");
  return env || getApiBase();
}

/**
 * Snapshot of API base (Next inlines NEXT_PUBLIC_* at build/start).
 * Prefer getApiBase() in new code. Existing `const API = API_BASE` keeps working
 * as long as NEXT_PUBLIC_API_URL is set before `npm run dev` / `next build`.
 */
export const API_BASE: string = stripSlash(process.env.NEXT_PUBLIC_API_URL || "") || "http://127.0.0.1:8000";

function needsTunnelHeader(base: string): boolean {
  return /\.devtunnels\.ms/i.test(base) || /\.ngrok/i.test(base);
}

export function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

export function formatMoney(n: number | string | null | undefined, currency = "AUD") {
  const v = typeof n === "string" ? parseFloat(n) : Number(n || 0);
  if (Number.isNaN(v)) return "—";
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(v);
}

/** One in-flight refresh per slot, so parallel 401s don't race each other. */
const refreshing: Partial<Record<AuthRole, Promise<string | null>>> = {};

async function refreshAccess(role: AuthRole): Promise<string | null> {
  if (refreshing[role]) return refreshing[role]!;
  const refresh = getRefreshToken(role);
  if (!refresh) return null;

  refreshing[role] = (async () => {
    try {
      const res = await fetch(`${getApiBase()}/api/auth/refresh/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(needsTunnelHeader(getApiBase()) ? { "X-Tunnel-Skip-AntiPhishing-Page": "true" } : {}),
        },
        body: JSON.stringify({ refresh }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data.access) return null;
      setAccessToken(data.access, role);
      if (data.refresh) setRefreshToken(data.refresh, role); // rotated
      return data.access as string;
    } catch {
      return null;
    } finally {
      delete refreshing[role];
    }
  })();
  return refreshing[role]!;
}

export type ApiOptions = RequestInit & {
  /** Force a slot. Default: picked from the current URL (/client/* = client). */
  role?: AuthRole;
};

/**
 * PERFORMANCE: identical GETs that are already in flight share ONE network request
 * (several components asking for the same endpoint on mount used to each fire their own).
 */
const inflight = new Map<string, Promise<any>>();

export async function apiFetch<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  if (method !== "GET" || options.body || options.signal) {
    inflight.clear(); // a GET started before this write must not be reused after it
    return apiFetchRaw<T>(path, options).finally(() => inflight.clear());
  }
  const role: AuthRole = options.role ?? roleForPath();
  const key = `${role}:${getAccessToken(role) || ""}:${path}`;
  const hit = inflight.get(key);
  if (hit) return hit as Promise<T>;
  const p = apiFetchRaw<T>(path, options).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/**
 * Every row of a paginated list. The API returns 25 by default, which silently hid older records
 * from search boxes and dropdowns. Pages after the first are requested together.
 */
export async function apiFetchAll<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const url = `${path}${path.includes("?") ? "&" : "?"}page_size=200`;
  const first = await apiFetch<any>(url, options);
  if (Array.isArray(first) || !Array.isArray(first?.results)) return first as T;
  const size = first.results.length;
  if (!first.next || !size) return first.results as T;
  const rest = await Promise.all(
    Array.from({ length: Math.ceil(first.count / size) - 1 }, (_, i) =>
      apiFetch<any>(`${url}&page=${i + 2}`, options)
    )
  );
  return first.results.concat(...rest.map((r) => r.results)) as T;
}

/**
 * Short-lived client cache for data that rarely changes but is requested on EVERY page
 * (current user, brands, ...). The shells remount on each navigation; without this each
 * click re-downloaded them before the page could start loading its own data.
 * Keyed by user id so two users on one browser never share entries.
 */
/** Cache owner = the signed-in user, NOT the token, so a token refresh keeps the cache. */
function cacheOwner(role: AuthRole): string {
  return String(getAuthUser<{ id?: number }>(role)?.id ?? (getAccessToken(role) || "").slice(-16));
}

const apiCache = new Map<string, { t: number; data: any }>();

export async function apiFetchCached<T = any>(
  path: string,
  opts: { ttlMs?: number; role?: AuthRole } = {}
): Promise<T> {
  const role: AuthRole = opts.role ?? roleForPath();
  const key = `${role}:${cacheOwner(role)}:${path}`;
  const hit = apiCache.get(key);
  if (hit && Date.now() - hit.t < (opts.ttlMs ?? 60_000)) return hit.data as T;
  const data = await apiFetch<T>(path, { role });
  apiCache.set(key, { t: Date.now(), data });
  return data;
}

/**
 * Seed the short-lived cache with data we already have (e.g. the user returned by /login),
 * so the first screen after login does not ask the server for it again.
 * Call AFTER the session has been stored (the cache key includes the user id).
 */
export function primeCached(path: string, data: any, role: AuthRole) {
  const key = `${role}:${cacheOwner(role)}:${path}`;
  apiCache.set(key, { t: Date.now(), data });
}

/**
 * STALE-WHILE-REVALIDATE: remembers the last response per endpoint (memory + sessionStorage, so it
 * survives navigation AND a browser refresh). Screens paint the remembered data instantly and
 * refresh it in the background, so revisiting a page shows real content instead of skeletons.
 * Keyed by user id so different users never see each other's data; cleared on sign-out.
 */
const swrMem = new Map<string, any>();
const SWR_PREFIX = "rp:swr:";
const swrKey = (path: string, role: AuthRole) => `${role}:${cacheOwner(role)}:${path}`;

export function peekCache<T = any>(path: string, role?: AuthRole): T | undefined {
  const k = swrKey(path, role ?? roleForPath());
  if (swrMem.has(k)) return swrMem.get(k) as T;
  try {
    if (typeof sessionStorage !== "undefined") {
      const raw = sessionStorage.getItem(SWR_PREFIX + k);
      if (raw) {
        const v = JSON.parse(raw);
        swrMem.set(k, v);
        return v as T;
      }
    }
  } catch {
    /* storage unavailable */
  }
  return undefined;
}

export function storeCache(path: string, role: AuthRole, data: any) {
  const k = swrKey(path, role);
  swrMem.set(k, data);
  try {
    if (typeof sessionStorage !== "undefined") {
      const str = JSON.stringify(data);
      if (str.length < 400_000) sessionStorage.setItem(SWR_PREFIX + k, str);
    }
  } catch {
    /* quota exceeded - memory copy still works */
  }
}

/**
 * Calls onData with the remembered response immediately (if any), then again with fresh data.
 * Resolves after the fresh data arrived; rejects only if the network request fails.
 */
export async function swrFetch<T = any>(
  path: string,
  onData: (data: T) => void,
  opts: { role?: AuthRole; all?: boolean } = {}
): Promise<void> {
  const role: AuthRole = opts.role ?? roleForPath();
  const cached = peekCache<T>(path, role);
  if (cached !== undefined) onData(cached);
  const fresh = await (opts.all ? apiFetchAll<T> : apiFetch<T>)(path, { role });
  storeCache(path, role, fresh);
  onData(fresh);
}

/** Drop cached entries (all, or those whose path starts with `prefix`) after a write. */
export function invalidateApiCache(prefix?: string) {
  if (!prefix) {
    swrMem.clear();
    try {
      Object.keys(sessionStorage).filter((k) => k.startsWith(SWR_PREFIX)).forEach((k) => sessionStorage.removeItem(k));
    } catch {
      /* ignore */
    }
    return apiCache.clear();
  }
  Array.from(apiCache.keys()).forEach((k) => {
    if (k.split(":").slice(2).join(":").startsWith(prefix)) apiCache.delete(k);
  });
}

async function apiFetchRaw<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const { role: forcedRole, ...init } = options;
  // Decide the slot once, at request time. If the user navigates while the
  // request is in flight, a 401 still only affects the slot that sent it.
  const role: AuthRole = forcedRole ?? roleForPath();

  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  const url = path.startsWith("http") ? path : `${getApiBase()}${path}`;

  const send = (token: string | null) => {
    const headers: Record<string, string> = { ...((init.headers as Record<string, string>) || {}) };
    if (!isForm && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    if (token) headers["Authorization"] = `Bearer ${token}`;
    if (needsTunnelHeader(getApiBase())) headers["X-Tunnel-Skip-AntiPhishing-Page"] = "true";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    return fetch(url, { ...init, headers, signal: init.signal ?? ctrl.signal })
      .catch((e) => {
        if (e?.name === "AbortError") throw new Error(`API did not respond (${url})`);
        throw new Error(`Cannot reach API at ${getApiBase()} — is the backend running and the tunnel port public?`);
      })
      .finally(() => clearTimeout(timer));
  };

  let token = getAccessToken(role);
  let res = await send(token);

  if (res.status === 401 && token) {
    const fresh = await refreshAccess(role);
    if (fresh) {
      res = await send(fresh);
    }
    if (res.status === 401) {
      // Only this slot is logged out; the other portal's session is untouched.
      clearAccessToken(role);
    }
  }

  if (res.status === 401) {
    goToLogin(role);
    throw new Error("Unauthorized");
  }

  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || body.error || formatFieldErrors(body) || JSON.stringify(body);
    } catch {
      /* ignore */
    }
    throw new Error(detail || `HTTP ${res.status}`);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const PUBLIC_PATHS = ["/", "/login", "/register", "/forgot-password", "/reset-password"];
let redirecting = false;

/**
 * No valid session for this portal: send the user to /login once, remembering
 * where they were. Only the page's own portal matters, so a staff page with no
 * staff session goes to login even if a client is logged in (and vice versa).
 */
function goToLogin(role: AuthRole) {
  if (typeof window === "undefined" || redirecting) return;
  const here = window.location.pathname;
  if (PUBLIC_PATHS.includes(here)) return;
  if (role !== roleForPath(here)) return; // request was for the other portal
  redirecting = true;
  const next = encodeURIComponent(here + window.location.search);
  window.location.replace(`/login?next=${next}`);
}

/** {"image_url": ["msg"]} -> "image_url: msg" */
function formatFieldErrors(body: any): string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "";
  return Object.entries(body)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" ") : String(v)}`)
    .join(" · ");
}


/** Unwrap DRF list responses that may be {results: []} or a bare array */
export function unwrap<T = any>(data: any): T[] {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.results)) return data.results;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}

/** Widths the backend thumbnail endpoint (/thumb/<w>/...) will produce. */
export type ThumbWidth = 160 | 320 | 480 | 800 | 1200;

/**
 * Absolute media URL — uses NEXT_PUBLIC_MEDIA_URL or NEXT_PUBLIC_API_URL.
 * Pass a width for lists/grids: the server returns a small cached WebP instead of the multi‑MB original.
 */
export function mediaUrl(path?: string | null, width?: ThumbWidth): string {
  const full = mediaUrlFull(path);
  if (!width || !full) return full;
  const base = getMediaBase();
  const prefix = `${base}/media/`;
  return full.startsWith(prefix) ? `${base}/thumb/${width}/${full.slice(prefix.length)}` : full;
}

function mediaUrlFull(path?: string | null): string {
  if (path == null) return "";
  let p = String(path).trim();
  if (!p) return "";
  if (p.startsWith("data:") || p.startsWith("blob:")) return p;
  if (p.startsWith("//")) {
    const proto = typeof window !== "undefined" ? window.location.protocol : "https:";
    p = proto + p;
  }
  const mediaBase = getMediaBase();
  if (/^https?:\/\//i.test(p)) {
    try {
      const u = new URL(p);
      // Always pin our own /media/ files to the configured media/API host
      if (u.pathname.startsWith("/media/")) {
        return `${mediaBase}${u.pathname}${u.search}`;
      }
    } catch {
      /* keep */
    }
    return p;
  }
  if (!p.startsWith("/")) p = `/${p}`;
  return `${mediaBase}${p}`;
}

/** Multipart upload helper (FormData). Does not set JSON Content-Type. */
export async function apiUpload<T = any>(
  path: string,
  formData: FormData,
  method: string = "POST",
  role?: AuthRole
): Promise<T> {
  return apiFetch<T>(path, { method, body: formData, role });
}

/**
 * Authenticated binary fetch (PDFs, images, any file). Returns a Blob + filename.
 * Use this instead of putting an <a href>/<iframe src> straight at the API: those cannot send
 * the Bearer token, and Django's X-Frame-Options would block embedding anyway. A blob: URL has
 * neither problem, so PDFs render inline for both admin and client.
 */
export async function apiBlob(
  path: string,
  options: { role?: AuthRole; method?: string; body?: BodyInit | null } = {}
): Promise<{ blob: Blob; filename: string; headers: Headers }> {
  const role: AuthRole = options.role ?? roleForPath();
  const url = path.startsWith("http") ? path : `${getApiBase()}${path}`;

  const send = (token: string | null) => {
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    if (needsTunnelHeader(getApiBase())) headers["X-Tunnel-Skip-AntiPhishing-Page"] = "true";
    return fetch(url, { method: options.method || "GET", body: options.body ?? null, headers }).catch(() => {
      throw new Error(`Cannot reach API at ${getApiBase()} — is the backend running?`);
    });
  };

  let res = await send(getAccessToken(role));
  if (res.status === 401) {
    const fresh = await refreshAccess(role);
    if (fresh) res = await send(fresh);
  }
  if (res.status === 401) throw new Error("Your session has expired — please sign in again.");
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.clone().json();
      detail = body.detail || body.error || detail;
    } catch {
      /* not JSON */
    }
    throw new Error(detail);
  }
  const cd = res.headers.get("Content-Disposition") || "";
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  const filename = m ? decodeURIComponent(m[1]) : "";
  return { blob: await res.blob(), filename, headers: res.headers };
}

/** Trigger a browser download for a Blob. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || "download";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
