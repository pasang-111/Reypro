"use client";

export function ProgressRing({
  percent = 0,
  size = 72,
  stroke = 7,
}: {
  percent?: number;
  size?: number;
  stroke?: number;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (Math.min(100, Math.max(0, percent)) / 100) * c;
  return (
    <div
      className="relative inline-flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="absolute inset-0 -rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--rc-green, #58cc02)"
          strokeWidth={stroke}
          strokeDasharray={c}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <span className="relative text-sm font-extrabold text-[var(--rc-ink)]">
        {Math.round(percent)}%
      </span>
    </div>
  );
}

export function ProgressTimeline({
  steps = [],
  orientation = "horizontal",
}: {
  steps?: Array<{ label?: string; status?: string; key?: string } | string>;
  orientation?: "horizontal" | "vertical";
}) {
  if (!steps || steps.length === 0) {
    return (
      <div className="rounded-2xl border-2 border-dashed border-[var(--rc-border)] bg-white px-4 py-6 text-center text-sm font-medium text-[var(--rc-muted)]">
        No timeline stages yet
      </div>
    );
  }
  return (
    <div
      className={
        orientation === "horizontal"
          ? "flex flex-wrap items-center gap-2"
          : "flex flex-col gap-2"
      }
    >
      {steps.map((step, i) => {
        const label =
          typeof step === "string"
            ? step
            : step.label || step.key || `Step ${i + 1}`;
        const status = typeof step === "string" ? undefined : step.status;
        const isDone = status === "done" || status === "completed";
        const isCurrent = status === "current" || status === "active";
        return (
          <div
            key={i}
            className={cn(
              "flex items-center gap-2 rounded-xl border-2 px-3 py-1.5 text-xs font-bold",
              isDone
                ? "border-[var(--rc-green)] bg-[var(--rc-green-soft)] text-[var(--rc-green-dark)]"
                : isCurrent
                ? "border-amber-400 bg-amber-50 text-amber-800"
                : "border-[var(--rc-border)] bg-white text-[var(--rc-muted)]"
            )}
          >
            <span
              className={
                isDone
                  ? "h-2.5 w-2.5 rounded-full bg-[var(--rc-green)]"
                  : isCurrent
                  ? "h-2.5 w-2.5 rounded-full bg-amber-400"
                  : "h-2.5 w-2.5 rounded-full bg-slate-300"
              }
            />
            {label}
          </div>
        );
      })}
    </div>
  );
}

function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}
