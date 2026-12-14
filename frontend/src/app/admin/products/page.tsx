"use client";

import { OfficeShell } from "@/components/office/OfficeShell";
import { ProductCatalogAdmin } from "@/components/admin/ProductCatalogAdmin";

export default function AdminProductsPage() {
  return (
    <OfficeShell
      title="Product Catalog"
      subtitle="Manage products for SOF (incl. windows) and Internal phases"
    >
      <ProductCatalogAdmin />
    </OfficeShell>
  );
}
