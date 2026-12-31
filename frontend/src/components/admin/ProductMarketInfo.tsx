export type Insight = { packages: Record<string, string>; clients: { project: string; package: string }[] };

const TONE: Record<string, string> = {
  included: "bg-emerald-100 text-emerald-800",
  upgrade: "bg-orange-100 text-orange-800",
  unavailable: "bg-stone-100 text-stone-500",
};

export function ProductMarketInfo({ visible, info, onToggle }: { visible: boolean; info?: Insight; onToggle: () => void }) {
  const clients = info?.clients || [];
  return (
    <div className="mt-2 border-t border-stone-100 pt-2 text-xs text-stone-600">
      <button type="button" role="switch" aria-checked={visible} onClick={onToggle} className="flex items-center gap-2">
        <span className={`relative h-5 w-9 rounded-full ${visible ? "bg-emerald-600" : "bg-stone-300"}`}>
          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white ${visible ? "left-[18px]" : "left-0.5"}`} />
        </span>
        {visible ? "Visible in marketplace" : "Hidden from marketplace"}
      </button>
      <div className="mt-2 flex flex-wrap gap-1">
        {Object.entries(info?.packages || {}).map(([name, state]) => (
          <span key={name} className={`rounded-full px-2 py-0.5 ${TONE[state] || TONE.unavailable}`}>{name}: {state}</span>
        ))}
      </div>
      {clients.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer">Selected by {clients.length} client project{clients.length > 1 ? "s" : ""}</summary>
          {clients.map((c, i) => <p key={i}>{c.project}: {c.package || "no package"}</p>)}
        </details>
      )}
    </div>
  );
}
