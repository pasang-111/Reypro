"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { API_BASE } from "@/lib/api";

const API = API_BASE;

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({
    email: "",
    password: "",
    first_name: "",
    last_name: "",
    phone: "",
    brand: "reyhomes",
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/auth/register/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Registration failed");
        return;
      }
      const { storeSession } = await import("@/lib/auth-storage");
      storeSession(data);
      router.push("/client");
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
    }
  }

  const field =
    "w-full rounded-xl border border-[var(--rc-border)] bg-[var(--rc-bg-elevated)] px-4 py-3 text-sm text-[var(--rc-charcoal)] placeholder:text-[var(--rc-muted-2)] transition focus:border-[var(--rc-gold)] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)]";

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[var(--rc-bg)] px-4 py-10">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-[var(--rc-gold)]/10 blur-3xl" />
        <div className="absolute -bottom-24 -right-24 h-80 w-80 rounded-full bg-stone-300/30 blur-3xl" />
      </div>

      <div className="relative w-full max-w-[440px] animate-fade-up">
        <div className="overflow-hidden rounded-3xl border border-[var(--rc-border)] bg-white shadow-rc-lg">
          <div className="rc-gold-band px-8 pb-6 pt-8 text-center text-white">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--rc-gold)] text-lg font-bold text-[var(--rc-charcoal)] shadow-rc-gold">
              R
            </div>
            <h1 className="font-display text-xl font-semibold">Create your account</h1>
            <p className="mt-1 text-sm text-stone-300">Join ReyPro client portal</p>
          </div>

          <form onSubmit={onSubmit} className="space-y-3.5 px-8 py-7">
            <div className="grid grid-cols-2 gap-3">
              <input
                placeholder="First name"
                value={form.first_name}
                onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                className={field}
              />
              <input
                placeholder="Last name"
                value={form.last_name}
                onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                className={field}
              />
            </div>
            <input
              type="email"
              required
              placeholder="Email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className={field}
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="Password (min 8 characters)"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className={field}
            />
            <input
              placeholder="Phone"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className={field}
            />
            <select
              value={form.brand}
              onChange={(e) => setForm({ ...form, brand: e.target.value })}
              className={field}
            >
              <option value="reyhomes">Rey Homes</option>
              <option value="sandstone">Sandstone</option>
            </select>

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="mt-1 flex w-full items-center justify-center rounded-xl bg-[var(--rc-charcoal)] px-4 py-3.5 text-sm font-semibold text-white shadow-rc-md transition hover:bg-[var(--rc-charcoal-soft)] active:scale-[0.98] disabled:opacity-60"
            >
              {loading ? "Creating…" : "Create account"}
            </button>
          </form>

          <p className="border-t border-[var(--rc-border-soft)] px-8 py-4 text-center text-sm text-[var(--rc-muted)]">
            Already have an account?{" "}
            <Link href="/login" className="font-medium text-[var(--rc-charcoal)] hover:text-[var(--rc-gold)]">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}