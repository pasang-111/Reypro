"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/**
 * One-time owner bootstrap. Only usable while the backend reports zero users.
 * Requires SETUP_TOKEN from the server env.
 */
export default function SetupPage() {
  const router = useRouter();
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`${API}/api/auth/setup/status/`)
      .then((r) => r.json())
      .then((d) => setNeedsSetup(!!d.needs_setup))
      .catch(() => setNeedsSetup(false));
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/auth/setup/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          email,
          password,
          first_name: firstName,
          last_name: lastName,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Setup failed");
        setBusy(false);
        return;
      }
      if (data.access) {
        try {
          localStorage.setItem("access", data.access);
          localStorage.setItem("refresh", data.refresh);
        } catch {}
      }
      router.replace(data.redirect || "/admin/readiness");
    } catch {
      setError("Network error");
      setBusy(false);
    }
  }

  if (needsSetup === null) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-stone-50">
        <p className="text-stone-500">Checking setup status…</p>
      </main>
    );
  }

  if (!needsSetup) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-stone-50 p-6">
        <div className="max-w-md w-full bg-white border rounded-xl p-8 shadow-sm text-center">
          <h1 className="text-xl font-semibold mb-2">Setup complete</h1>
          <p className="text-stone-600 mb-6">
            An owner account already exists. This screen is permanently disabled.
          </p>
          <a href="/login" className="text-sky-700 underline">
            Go to login
          </a>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-stone-50 p-6">
      <form
        onSubmit={onSubmit}
        className="max-w-md w-full bg-white border rounded-xl p-8 shadow-sm space-y-4"
      >
        <h1 className="text-xl font-semibold">Create owner account</h1>
        <p className="text-sm text-stone-600">
          One-time setup. Requires the server <code>SETUP_TOKEN</code>. After this,
          the endpoint permanently disables itself.
        </p>
        {error && (
          <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
            {error}
          </div>
        )}
        <label className="block text-sm">
          Setup token
          <input
            type="password"
            className="mt-1 w-full border rounded px-3 py-2"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            required
            autoComplete="off"
          />
        </label>
        <label className="block text-sm">
          Email
          <input
            type="email"
            className="mt-1 w-full border rounded px-3 py-2"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            First name
            <input
              className="mt-1 w-full border rounded px-3 py-2"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
            />
          </label>
          <label className="block text-sm">
            Last name
            <input
              className="mt-1 w-full border rounded px-3 py-2"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
            />
          </label>
        </div>
        <label className="block text-sm">
          Password (min 10)
          <input
            type="password"
            className="mt-1 w-full border rounded px-3 py-2"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={10}
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="w-full bg-stone-900 text-white rounded-lg py-2.5 font-medium disabled:opacity-50"
        >
          {busy ? "Creating…" : "Create owner & continue"}
        </button>
      </form>
    </main>
  );
}
