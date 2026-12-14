"use client";

import { ReactNode } from "react";
import { AppShell } from "@/components/layout/AppShell";

/** Consistent office portal page frame */
export function OfficePage({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppShell title={title} subtitle={subtitle} actions={actions} forcedRole="admin">
      <div className="mx-auto max-w-6xl px-4 py-6 space-y-6">{children}</div>
    </AppShell>
  );
}

export function EmptyHint({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-6 py-12 text-center text-sm text-stone-600">
      {children}
    </div>
  );
}

export function Card({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-xl border bg-white shadow-sm overflow-hidden">
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b px-4 py-3 bg-stone-50/80">
          {title ? <h2 className="font-semibold text-stone-900">{title}</h2> : <span />}
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "ok" | "warn" | "bad" | "neutral"; children: ReactNode }) {
  const cls =
    tone === "ok"
      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
      : tone === "warn"
      ? "bg-amber-50 text-amber-900 border-amber-200"
      : tone === "bad"
      ? "bg-red-50 text-red-800 border-red-200"
      : "bg-stone-100 text-stone-600 border-stone-200";
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}
