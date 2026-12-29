"use client";

import { createPortal } from "react-dom";
import { cn } from "@/lib/api";
import {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  useRef,
  useCallback,
  MouseEvent,
} from "react";

/* ─────────────────────────────────────────────
   Button — micro-interactions
   • hover: lift + soft glow + shine sweep
   • press: scale down + deeper shadow
   • click: gold ripple from pointer
   • loading: spinner + disabled press
───────────────────────────────────────────── */

export function Button({
  variant = "primary",
  size = "md",
  className,
  children,
  loading = false,
  disabled,
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "outline" | "gold";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);

  const handleClick = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      const el = ref.current;
      if (el && !loading && !disabled) {
        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const ripple = document.createElement("span");
        ripple.className = "rc-btn-ripple";
        const size = Math.max(rect.width, rect.height) * 2;
        ripple.style.width = ripple.style.height = `${size}px`;
        ripple.style.left = `${x - size / 2}px`;
        ripple.style.top = `${y - size / 2}px`;
        el.appendChild(ripple);
        window.setTimeout(() => ripple.remove(), 600);
      }
      onClick?.(e);
    },
    [onClick, loading, disabled]
  );

  const base =
    "rc-btn relative inline-flex items-center justify-center gap-2 overflow-hidden font-medium rounded-xl " +
    "transition-[transform,box-shadow,background-color,border-color,filter,opacity] duration-200 ease-out " +
    "focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 " +
    "disabled:opacity-50 disabled:pointer-events-none disabled:shadow-none " +
    "active:scale-[0.97] active:transition-transform active:duration-75";

  const sizes = {
    sm: "px-3 py-1.5 text-xs tracking-wide",
    md: "px-4 py-2.5 text-sm",
    lg: "px-6 py-3 text-base",
  };

  const variants = {
    primary:
      "rc-btn-primary bg-[var(--rc-surface-2)] text-[var(--rc-text)] border border-white/10 shadow-rc-sm " +
      "hover:-translate-y-0.5 hover:bg-[var(--rc-surface-3)] hover:border-white/15 hover:shadow-rc-md " +
      "focus-visible:ring-[var(--rc-gold)] active:translate-y-0 active:shadow-rc-sm",
    secondary:
      "rc-btn-secondary bg-[var(--rc-gold)] text-[var(--rc-charcoal)] shadow-rc-sm " +
      "hover:-translate-y-0.5 hover:bg-[var(--rc-gold-hover)] hover:shadow-rc-md " +
      "focus-visible:ring-[var(--rc-gold)] active:translate-y-0",
    gold:
      "rc-btn-gold bg-gradient-to-b from-[#d4b03a] to-[var(--rc-gold)] text-[var(--rc-charcoal)] " +
      "shadow-rc-gold font-semibold " +
      "hover:-translate-y-0.5 hover:brightness-105 hover:shadow-[0_12px_28px_rgba(201,162,39,0.4)] " +
      "focus-visible:ring-[var(--rc-gold)] active:translate-y-0 active:brightness-95",
    ghost:
      "rc-btn-ghost bg-transparent text-[var(--rc-muted)] " +
      "hover:bg-white/5 hover:text-[var(--rc-text)] " +
      "focus-visible:ring-[var(--rc-gold)] active:bg-white/8",
    danger:
      "rc-btn-danger bg-rose-600 text-white shadow-rc-sm " +
      "hover:-translate-y-0.5 hover:bg-rose-700 hover:shadow-rc-md " +
      "focus-visible:ring-rose-400 active:translate-y-0",
    outline:
      "rc-btn-outline border border-white/12 bg-transparent text-[var(--rc-text)] shadow-rc-sm " +
      "hover:-translate-y-0.5 hover:border-[var(--rc-gold)]/50 hover:bg-[var(--rc-gold-soft)] hover:shadow-rc-md " +
      "focus-visible:ring-[var(--rc-gold)] active:translate-y-0",
  };

  return (
    <button
      ref={ref}
      type="button"
      className={cn(base, sizes[size], variants[variant], className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={handleClick}
      {...props}
    >
      {/* Shine sweep layer */}
      <span className="rc-btn-shine pointer-events-none absolute inset-0" aria-hidden />

      {loading && (
        <span
          className="rc-btn-spinner h-4 w-4 shrink-0 rounded-full border-2 border-current border-r-transparent"
          aria-hidden
        />
      )}
      <span className={cn("relative z-[1] inline-flex items-center gap-2", loading && "opacity-90")}>
        {children}
      </span>
    </button>
  );
}

export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "w-full rounded-xl border border-[var(--rc-border)] bg-white px-3.5 py-2.5 text-sm text-[var(--rc-charcoal)] placeholder:text-[var(--rc-muted-2)] shadow-rc-sm transition duration-200 focus:border-[var(--rc-gold)] focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)] focus:shadow-rc-md",
        className
      )}
      {...props}
    />
  );
}

export function Select({
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "w-full rounded-xl border border-[var(--rc-border)] bg-white px-3.5 py-2.5 text-sm text-[var(--rc-charcoal)] shadow-rc-sm transition duration-200 focus:border-[var(--rc-gold)] focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)]",
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "w-full rounded-xl border border-[var(--rc-border)] bg-white px-3.5 py-2.5 text-sm text-[var(--rc-charcoal)] placeholder:text-[var(--rc-muted-2)] shadow-rc-sm transition duration-200 focus:border-[var(--rc-gold)] focus:outline-none focus:ring-2 focus:ring-[var(--rc-gold-glow)]",
        className
      )}
      {...props}
    />
  );
}

export function Card({
  className,
  children,
  interactive = false,
}: {
  className?: string;
  children: ReactNode;
  interactive?: boolean;
}) {
  return (
    <div
      className={cn(
        "rc-card overflow-hidden",
        interactive && "rc-card-interactive cursor-pointer",
        className
      )}
    >
      {children}
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "gold" | "green" | "orange" | "slate" | "brand" | "rose" | "amber" | "sky";
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "bg-stone-100 text-stone-700 border-stone-200",
    gold: "bg-[var(--rc-gold-soft)] text-[var(--rc-gold-hover)] border-[var(--rc-gold)]/30",
    green: "bg-emerald-50 text-emerald-700 border-emerald-200",
    orange: "bg-orange-50 text-orange-700 border-orange-200",
    slate: "bg-slate-100 text-slate-600 border-slate-200",
    brand: "bg-[var(--rc-charcoal)] text-[var(--rc-gold)] border-transparent",
    rose: "bg-rose-50 text-rose-700 border-rose-200",
    amber: "bg-amber-50 text-amber-800 border-amber-200",
    sky: "bg-sky-50 text-sky-700 border-sky-200",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase transition-transform duration-150 hover:scale-105",
        tones[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function StatCard({
  label,
  value,
  tone = "neutral",
  hint,
}: {
  label: string;
  value: ReactNode;
  tone?: "neutral" | "sky" | "amber" | "green" | "gold" | "rose";
  hint?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "from-stone-50 to-white border-stone-100",
    sky: "from-sky-50 to-white border-sky-100",
    amber: "from-amber-50 to-white border-amber-100",
    green: "from-emerald-50 to-white border-emerald-100",
    gold: "from-[var(--rc-gold-soft)] to-white border-[var(--rc-gold)]/20",
    rose: "from-rose-50 to-white border-rose-100",
  };
  return (
    <div
      className={cn(
        "rounded-2xl border bg-gradient-to-br p-4 shadow-rc-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-rc-md",
        tones[tone]
      )}
    >
      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--rc-muted)]">
        {label}
      </div>
      <div className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-[var(--rc-charcoal)]">
        {value}
      </div>
      {hint && <div className="mt-1 text-xs text-[var(--rc-muted-2)]">{hint}</div>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--rc-border)] bg-white/60 px-6 py-14 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--rc-gold-soft)] text-xl text-[var(--rc-gold)] transition hover:scale-110">
        ◇
      </div>
      <h3 className="font-display text-lg font-semibold text-[var(--rc-charcoal)]">{title}</h3>
      {description && (
        <p className="mt-1.5 max-w-sm text-sm text-[var(--rc-muted)]">{description}</p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  wide?: boolean;
  /** Pinned below the scrolling body (e.g. Save / Cancel buttons) */
  footer?: ReactNode;
}) {
  if (!open || typeof document === "undefined") return null;
  // Portal to <body>: an animated (transformed) page wrapper would otherwise centre the
  // dialog on the whole long page, off screen.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-[var(--rc-charcoal)]/50 backdrop-blur-sm animate-fade-up"
        style={{ animationDuration: "0.2s" }}
        onClick={onClose}
      />
      <div
        className={cn(
          "relative z-10 flex max-h-[90vh] w-full animate-fade-up flex-col overflow-hidden rounded-2xl border border-[var(--rc-border)] bg-white shadow-rc-lg",
          wide ? "max-w-2xl" : "max-w-md"
        )}
      >
        {title && (
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--rc-border-soft)] px-5 py-4">
            <h2 className="font-display text-lg font-semibold">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              className="rc-btn rounded-lg p-1.5 text-[var(--rc-muted)] transition hover:bg-stone-100 hover:text-[var(--rc-charcoal)] active:scale-95"
            >
              ✕
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer && (
          <div className="shrink-0 border-t border-[var(--rc-border-soft)] bg-white px-5 py-3">{footer}</div>
        )}
      </div>
    </div>,
    document.body
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--rc-charcoal)] sm:text-3xl">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1.5 text-sm text-[var(--rc-muted)]">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}