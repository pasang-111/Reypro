"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { BrandThemeProvider } from "@/context/BrandThemeProvider";
import { CompanySwitcher } from "@/components/CompanySwitcher";
import { ProjectControlWorkspace } from "@/components/supervisor/ProjectControlWorkspace";
import { parseProjectSlug } from "@/lib/stages";

export default function SupervisorProjectSlugPage() {
  const params = useParams<{ slug: string }>();
  const slug = Array.isArray(params.slug) ? params.slug[0] : params.slug;
  const id = parseProjectSlug(slug || "");

  if (!id) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-center">
          <p className="text-slate-600">Invalid project link.</p>
          <Link href="/supervisor/dashboard" className="mt-3 text-sm text-slate-900 underline">
            Back to command centre
          </Link>
        </div>
      </div>
    );
  }

  return (
    <BrandThemeProvider>
      <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white">
        <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/90 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3">
            <div className="flex items-center gap-4">
              <Link
                href="/supervisor/dashboard"
                className="text-lg font-bold tracking-tight text-slate-900"
              >
                ReyPro <span className="font-medium text-amber-600">Supervisor</span>
              </Link>
              <span className="hidden h-4 w-px bg-slate-200 sm:block" />
              <Link
                href="/supervisor/dashboard"
                className="hidden text-sm text-slate-500 transition hover:text-slate-800 sm:inline"
              >
                ← Command centre
              </Link>
            </div>
            <CompanySwitcher />
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:py-8">
          <ProjectControlWorkspace projectId={String(id)} />
        </main>
      </div>
    </BrandThemeProvider>
  );
}