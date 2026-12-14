"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Old route — invoices live at /admin/invoices. */
export default function InvoiceRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace("/admin/invoices"); }, [router]);
  return <div className="p-8 text-sm text-stone-500">Redirecting to Invoices &amp; Payments…</div>;
}
