"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";

/** Detail workspace — redirect to existing supervisor project page by id until unified. */
export default function AdminProjectDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id;
  useEffect(() => {
    if (id) router.replace(`/supervisor/projects/${id}`);
  }, [id, router]);
  return (
    <div className="flex min-h-[40vh] items-center justify-center text-sm text-stone-500">
      Opening project workspace…
    </div>
  );
}
