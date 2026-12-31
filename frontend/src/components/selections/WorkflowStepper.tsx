const STEPS = ["Choose colour & products", "Office review", "Sign", "Payment", "Ordering", "Delivery", "Installation", "Complete"];

// Index of the step currently in progress for each run status
const CURRENT: Record<string, number> = {
  draft: 0, changes_required: 0, cancelled: 0, submitted: 1, awaiting_signature: 2,
  approved: 3, invoiced: 3, awaiting_payment: 3, partially_paid: 3,
  paid: 4, ready_to_order: 4, ordered: 5, delivered: 6, installed: 7, completed: 8,
};

export function WorkflowStepper({ status, noPayment }: { status: string; noPayment?: boolean }) {
  const current = CURRENT[status] ?? 0;
  return (
    <ol aria-label="Selection progress" className="mb-4 flex gap-2 overflow-x-auto pb-1">
      {STEPS.map((label, i) => {
        const skipped = i === 3 && noPayment;
        const done = i < current;
        return (
          <li key={label} aria-current={i === current ? "step" : undefined} className="min-w-[6.5rem] flex-1">
            <div className={`h-1.5 rounded-full ${done ? "bg-emerald-600" : i === current ? "bg-amber-500" : "bg-stone-200"}`} />
            <p className={`mt-1 text-xs ${i === current ? "font-semibold text-stone-900" : "text-stone-500"}`}>
              {done && !skipped ? "✓ " : ""}{label}{skipped ? " (not needed)" : ""}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
