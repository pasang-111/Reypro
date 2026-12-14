"use client";

import { OfficeShell } from "@/components/office/OfficeShell";
import { Button } from "@/components/ui/primitives";

const SUPPLIERS = [
  { name: "Phoenix Tapware", abn: "12 345 678 901", contact: "orders@phoenix.example", products: "Tapware, mixers", terms: "Net 30" },
  { name: "Methven", abn: "98 765 432 109", contact: "au@methven.example", products: "Showers, baths", terms: "Net 14" },
  { name: "Franke Australia", abn: "11 222 333 444", contact: "sales@franke.example", products: "Sinks", terms: "Net 30" },
];

export default function SuppliersPage() {
  return (
    <OfficeShell title="Suppliers & Purchase Orders" subtitle="Generate POs from approved selections after payment rules">
      <div className="mb-4 flex justify-end">
        <Button>+ Add supplier</Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SUPPLIERS.map((s) => (
          <div key={s.name} className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <h3 className="font-semibold">{s.name}</h3>
            <p className="mt-1 text-xs text-stone-400">ABN {s.abn}</p>
            <p className="mt-2 text-sm text-stone-600">{s.products}</p>
            <p className="text-xs text-stone-500">{s.contact}</p>
            <p className="mt-2 text-xs font-medium text-stone-700">Terms: {s.terms}</p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="outline">
                View POs
              </Button>
              <Button size="sm" variant="ghost">
                Edit
              </Button>
            </div>
          </div>
        ))}
      </div>
    </OfficeShell>
  );
}
