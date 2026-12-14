"use client";

import { useBrandTheme, BrandSlug } from "@/context/BrandThemeProvider";
import { useEffect, useRef, useState } from "react";

export function CompanySwitcher() {
  const { activeBrand, brands, setActiveBrand, currentTheme } = useBrandTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const label =
    activeBrand === "all"
      ? "All Companies"
      : currentTheme?.name || activeBrand;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium shadow-sm hover:bg-slate-50 transition-colors"
        style={{
          borderColor: currentTheme?.primary_color
            ? `${currentTheme.primary_color}33`
            : undefined,
        }}
      >
        {currentTheme?.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={currentTheme.logo_url}
            alt=""
            className="h-5 w-5 object-contain"
          />
        ) : (
          <span
            className="inline-block h-3 w-3 rounded-full"
            style={{
              background:
                activeBrand === "all"
                  ? "linear-gradient(135deg, #0F172A, #D4AF37)"
                  : currentTheme?.primary_color || "#0F172A",
            }}
          />
        )}
        <span>{label}</span>
        <svg
          className={`h-4 w-4 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-1 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <button
            type="button"
            onClick={() => {
              setActiveBrand("all");
              setOpen(false);
            }}
            className={`flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-slate-50 ${
              activeBrand === "all" ? "bg-slate-50 font-semibold" : ""
            }`}
          >
            <span className="inline-block h-4 w-4 rounded-full bg-gradient-to-br from-slate-800 to-amber-500" />
            <div>
              <div>All Companies</div>
              <div className="text-xs text-slate-500">Super Admin overview</div>
            </div>
          </button>
          <div className="border-t border-slate-100" />
          {brands.map((b) => (
            <button
              key={b.slug}
              type="button"
              onClick={() => {
                setActiveBrand(b.slug as BrandSlug);
                setOpen(false);
              }}
              className={`flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-slate-50 ${
                activeBrand === b.slug ? "bg-slate-50 font-semibold" : ""
              }`}
            >
              {b.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={b.logo_url} alt="" className="h-5 w-5 object-contain" />
              ) : (
                <span
                  className="inline-block h-4 w-4 rounded-full"
                  style={{ backgroundColor: b.primary_color }}
                />
              )}
              <div className="flex-1">
                <div>{b.name}</div>
                {typeof b.project_count === "number" && (
                  <div className="text-xs text-slate-500">
                    {b.project_count} active project{b.project_count === 1 ? "" : "s"}
                  </div>
                )}
              </div>
              {activeBrand === b.slug && (
                <svg className="h-4 w-4 text-emerald-600" fill="currentColor" viewBox="0 0 20 20">
                  <path
                    fillRule="evenodd"
                    d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                    clipRule="evenodd"
                  />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
