"use client";

import { OfficeShell } from "@/components/office/OfficeShell";
import { CategoryAdmin } from "@/components/admin/CategoryAdmin";

export default function AdminCategoriesPage() {
  return (
    <OfficeShell
      title="Selection Categories"
      subtitle="Organise categories into SOF (incl. windows) and Internal phases"
    >
      <CategoryAdmin />
    </OfficeShell>
  );
}
