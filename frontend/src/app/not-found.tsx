import Link from "next/link";

export default function NotFound() {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[var(--rc-bg)] px-4 text-center">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-1/3 h-64 w-64 -translate-x-1/2 rounded-full bg-[var(--rc-gold)]/8 blur-3xl" />
      </div>
      <div className="relative animate-fade-up">
        <p className="text-sm font-semibold uppercase tracking-[0.25em] text-[var(--rc-gold)]">
          404
        </p>
        <h1 className="mt-3 font-display text-3xl font-semibold text-[var(--rc-text)]">
          Page not found
        </h1>
        <p className="mt-3 max-w-md text-sm text-[var(--rc-muted)]">
          The page you requested does not exist. Sign in to continue to ReyPro.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            href="/login"
            className="rounded-xl bg-[var(--rc-gold)] px-5 py-2.5 text-sm font-semibold text-[var(--rc-charcoal)] shadow-rc-gold transition hover:brightness-110"
          >
            Sign in
          </Link>
          <Link
            href="/"
            className="rounded-xl border border-white/12 bg-white/5 px-5 py-2.5 text-sm font-medium text-[var(--rc-text)] transition hover:bg-white/10"
          >
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
