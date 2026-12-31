type Node = { id: number; parent?: number | null; label: string; sort_order?: number };

/** Every level under `id`, in tree order, labelled with the path below it ("Tapware › Basin mixers"). */
export function descendants<T extends Node>(items: T[], id: number, prefix = ""): T[] {
  return items
    .filter((c) => c.parent === id)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.label.localeCompare(b.label))
    .flatMap((c) => {
      const label = prefix + c.label;
      return [{ ...c, label }, ...descendants(items, c.id, `${label} › `)];
    });
}
