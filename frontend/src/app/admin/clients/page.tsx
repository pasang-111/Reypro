"use client";

import { OfficeShell } from "@/components/office/OfficeShell";
import { ClientsAdmin } from "@/components/admin/ClientsAdmin";

export default function AdminClientsPage() {
  return (
    <OfficeShell
      title="Clients"
      subtitle="Accounts, projects and selection access — create, edit, deactivate"
    >
      <ClientsAdmin />
    </OfficeShell>
  );
}
