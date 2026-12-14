/** ReyCorp Selection Studio domain types — aligned to Dec requirements Dec 2026 */

export type PackageTier = "essential" | "luxury" | "premium";
export type InclusionStatus = "included" | "upgrade" | "unavailable";
export type SelectionStatus =
  | "draft"
  | "submitted"
  | "changes_required"
  | "awaiting_signature"
  | "approved"
  | "invoiced"
  | "awaiting_payment"
  | "partially_paid"
  | "paid"
  | "ready_to_order"
  | "ordered"
  | "delivered"
  | "installed"
  | "completed"
  | "cancelled";

export type Role = "SUPER_ADMIN" | "OFFICE_ADMIN" | "CLIENT" | "SUPERVISOR";

export const PACKAGE_BADGE: Record<PackageTier, { label: string; className: string }> = {
  essential: { label: "Essential", className: "bg-[var(--rc-blue)] text-white" },
  luxury: { label: "Luxury", className: "bg-[var(--rc-green)] text-white" },
  premium: { label: "Premium", className: "bg-[var(--rc-yellow)] text-slate-900" },
};

export const INCLUSION_BADGE: Record<InclusionStatus, { label: string; className: string }> = {
  included: { label: "Included", className: "bg-emerald-500 text-white" },
  upgrade: { label: "Upgrade", className: "bg-orange-500 text-white" },
  unavailable: { label: "Unavailable", className: "bg-slate-400 text-white" },
};

export interface Company {
  id: number;
  name: string;
  slug: string;
  primary_color?: string;
  secondary_color?: string; // champagne gold
  logo_url?: string;
  abn?: string;
}

export interface ClientProfile {
  id: number;
  slug: string;
  first_name: string;
  last_name: string;
  email: string;
  phone?: string;
  company?: Company;
  package_tier: PackageTier;
  site_address: string;
  lot_number?: string;
  project_id: number;
  project_title: string;
  progress_percent: number;
  selection_status: SelectionStatus;
  colour_group?: string;
  colour_upgrade_total?: number;
  model_upgrade_total?: number;
  outstanding_balance?: number;
  deadline?: string;
  supervisor_name?: string;
  is_bottleneck?: boolean;
}

export interface ColourFinish {
  id: number;
  name: string;
  swatch: string; // hex
  product_group: string; // Tapware, Door hardware…
  lump_sum: Partial<Record<PackageTier, number | "included" | "unavailable">>;
  consistency_mandatory: boolean;
  mixing_allowed: boolean;
  is_active: boolean;
}

export interface CatalogProduct {
  id: number;
  slug: string;
  name: string;
  brand?: string;
  description?: string;
  image_url?: string;
  images?: string[];
  category_slugs: string[];
  product_group?: string;
  finishes?: string[];
  sku?: string;
  inclusion: InclusionStatus;
  upgrade_price?: number | null;
  included_after_colour?: boolean;
  rating?: number;
  review_count?: number;
  specs?: string[];
  warranty?: string;
  wels?: string;
  lead_time?: string;
  is_featured?: boolean;
}

export interface SelectionLine {
  id: number;
  product_name: string;
  location: string;
  colour?: string;
  quantity: number;
  unit_price: number;
  is_colour_lump?: boolean;
  inclusion: InclusionStatus;
  image_url?: string;
  status: SelectionStatus;
}

export interface OfficeKPI {
  active_projects: number;
  selections_in_progress: number;
  outstanding_colour_selections: number;
  waiting_for_approval: number;
  awaiting_signature: number;
  overdue_selections: number;
  unpaid_invoices: number;
  outstanding_payments: number;
  approved_selections: number;
  pending_purchase_orders: number;
}

export const MARKETPLACE_AREAS = [
  { slug: "bathroom", label: "Bathroom", subs: ["Tapware", "Basins", "Vanities", "Toilets", "Bathtubs", "Showers", "Accessories", "Tiles"] },
  { slug: "kitchen", label: "Kitchen", subs: ["Tapware", "Sinks", "Appliances", "Cabinetry", "Benchtops", "Splashbacks"] },
  { slug: "laundry", label: "Laundry", subs: ["Tapware", "Sinks", "Cabinetry", "Benchtops", "Tiles"] },
  { slug: "bedroom", label: "Bedroom", subs: ["Wardrobes", "Flooring", "Door handles", "Lighting", "Paint", "Blinds"] },
  { slug: "lounge", label: "Lounge", subs: ["Flooring", "Lighting", "Paint", "Feature walls", "Blinds", "Curtains"] },
  { slug: "pantry", label: "Pantry", subs: ["Tapware", "Sinks", "Cabinetry", "Shelving", "Benchtops"] },
  { slug: "hallway", label: "Hallway", subs: ["Flooring", "Lighting", "Paint", "Doors", "Handles"] },
  { slug: "garage", label: "Garage", subs: ["Garage doors", "Epoxy flooring", "Storage", "Lighting"] },
  { slug: "alfresco", label: "Alfresco", subs: ["Outdoor kitchens", "Tapware", "Sinks", "Decking", "Flooring", "Lighting"] },
] as const;
