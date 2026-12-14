"use client";

import { OfficeShell } from "@/components/office/OfficeShell";
import { UsersAdmin } from "@/components/admin/UsersAdmin";

export default function AdminUsersPage() {
  return (
    <OfficeShell title="Staff & Roles" subtitle="Admins, office, supervisors and coordinators — clients live under Clients">
      <UsersAdmin />
    </OfficeShell>
  );
}
