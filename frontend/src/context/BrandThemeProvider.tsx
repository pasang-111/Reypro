"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export type BrandSlug = "all" | "reyhomes" | "sandstone" | string;

export interface BrandTheme {
  id?: number;
  name: string;
  slug: BrandSlug;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  logo_url?: string;
  dark_logo_url?: string;
  project_count?: number;
}

interface BrandContextValue {
  activeBrand: BrandSlug;
  brands: BrandTheme[];
  currentTheme: BrandTheme | null;
  setActiveBrand: (slug: BrandSlug) => void;
  setBrands: (brands: BrandTheme[]) => void;
  isAllBrands: boolean;
}

const DEFAULT_BRANDS: BrandTheme[] = [
  {
    name: "ReyHomes",
    slug: "reyhomes",
    primary_color: "#0F172A",
    secondary_color: "#C9A227",
    accent_color: "#F8FAFC",
  },
  {
    name: "Sandstone",
    slug: "sandstone",
    primary_color: "#1A1A1A",
    secondary_color: "#D4AF37",
    accent_color: "#FDFBF5",
  },
];

const BrandContext = createContext<BrandContextValue | null>(null);

const STORAGE_KEY = "reypro_active_brand";

function applyCssVariables(theme: BrandTheme | null) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!theme || theme.slug === "all") {
    root.style.setProperty("--brand-primary", "#0F172A");
    root.style.setProperty("--brand-secondary", "#C9A227");
    root.style.setProperty("--brand-accent", "#F8FAFC");
    return;
  }
  root.style.setProperty("--brand-primary", theme.primary_color);
  root.style.setProperty("--brand-secondary", theme.secondary_color);
  root.style.setProperty("--brand-accent", theme.accent_color);
}

export function BrandThemeProvider({ children }: { children: React.ReactNode }) {
  const [brands, setBrands] = useState<BrandTheme[]>(DEFAULT_BRANDS);
  const [activeBrand, setActiveBrandState] = useState<BrandSlug>("all");

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY) as BrandSlug | null;
    if (saved) setActiveBrandState(saved);
  }, []);

  const currentTheme = useMemo(() => {
    if (activeBrand === "all") return null;
    return brands.find((b) => b.slug === activeBrand) || null;
  }, [activeBrand, brands]);

  useEffect(() => {
    applyCssVariables(currentTheme);
  }, [currentTheme]);

  const setActiveBrand = useCallback((slug: BrandSlug) => {
    setActiveBrandState(slug);
    localStorage.setItem(STORAGE_KEY, slug);
  }, []);

  const value = useMemo(
    () => ({
      activeBrand,
      brands,
      currentTheme,
      setActiveBrand,
      setBrands,
      isAllBrands: activeBrand === "all",
    }),
    [activeBrand, brands, currentTheme, setActiveBrand]
  );

  return (
    <BrandContext.Provider value={value}>{children}</BrandContext.Provider>
  );
}

export function useBrandTheme() {
  const ctx = useContext(BrandContext);
  if (!ctx) {
    throw new Error("useBrandTheme must be used within BrandThemeProvider");
  }
  return ctx;
}
