"use client";

import { OfficeShell } from "@/components/office/OfficeShell";
import { SupervisorCommandCenter } from "@/components/supervisor/SupervisorCommandCenter";

export default function SupervisorDashboardPage() {
  return (
    <OfficeShell
      title="Command centre"
      subtitle="Focus on what needs you — board and table when you need the full picture"
    >
      <SupervisorCommandCenter />
    </OfficeShell>
  );
}
