"use client";

import { OfficeShell } from "@/components/office/OfficeShell";
import { ClientsAdmin } from "@/components/admin/ClientsAdmin";

export default function SupervisorClientsPage() {
  return (
    <OfficeShell title="Clients" subtitle="Homeowner accounts — create, edit, deactivate">
      <ClientsAdmin />
    </OfficeShell>
  );
}
