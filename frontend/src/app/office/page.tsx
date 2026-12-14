"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Office is merged into Admin UI — single staff shell. */
export default function OfficeRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/admin");
  }, [router]);
  return (
    <div className="flex min-h-screen items-center justify-center text-sm text-stone-500">
      Redirecting to Admin…
    </div>
  );
}
