"use client";

import { useState } from "react";
import Link from "next/link";
import { API_BASE } from "@/lib/api";

const API = API_BASE;

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("");
    try {
      const res = await fetch(`${API}/api/auth/password-reset/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      setMsg(data.detail || "If an account exists, a reset link has been sent.");
    } catch {
      setMsg("Network error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[var(--rc-bg)] px-4">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 -top-24 h-80 w-80 rounded-full bg-[var(--rc-gold)]/10 blur-[90px]" />
        <div className="absolute -bottom-20 -right-20 h-72 w-72 rounded-full bg-[var(--rc-gold)]/6 blur-[80px]" />
      </div>

      <div className="relative w-full max-w-[420px] animate-scale-in">
        <div className="overflow-hidden rounded-3xl border border-white/10 bg-[var(--rc-surface)] shadow-rc-lg">
          <div className="rc-gold-band px-8 pb-6 pt-8 text-center text-white">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--rc-gold)] text-lg font-bold text-[var(--rc-charcoal)] shadow-rc-gold">
              R
            </div>
            <h1 className="font-display text-xl font-semibold">Reset password</h1>
            <p className="mt-1 text-sm text-stone-400">
              We&apos;ll email a secure reset link
            </p>
          </div>

          <div className="px-8 py-7">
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
                />
              </div>
              {msg && (
                <div className="rounded-xl border border-[var(--rc-gold)]/25 bg-[var(--rc-gold-soft)] px-3 py-2.5 text-sm text-[var(--rc-gold)]">
                  {msg}
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="rc-btn relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-[var(--rc-gold)] px-4 py-3.5 text-sm font-semibold text-[var(--rc-charcoal)] shadow-rc-gold transition hover:-translate-y-0.5 hover:brightness-110 disabled:opacity-60"
              >
                {loading ? "Sending…" : "Send reset link"}
              </button>
            </form>
            <p className="mt-6 text-center text-sm text-[var(--rc-muted)]">
              <Link href="/login" className="text-[var(--rc-text)] hover:text-[var(--rc-gold)]">
                ← Back to sign in
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
