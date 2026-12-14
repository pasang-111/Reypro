"use client";

import { OfficeShell } from "@/components/office/OfficeShell";
import { SelectionStudio } from "@/components/selections/SelectionStudio";

export default function SupervisorSelectionsPage() {
  return (
    <OfficeShell
      title="Selection Studio"
      subtitle="SOF External · Product Selection · Windows — add to cart & submit package"
    >
      <SelectionStudio />
    </OfficeShell>
  );
}
