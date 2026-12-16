/** Shared domain types for Reypro CRM UI */

export type Role =
  | "SUPER_ADMIN"
  | "SITE_SUPERVISOR"
  | "SELECTION_COORDINATOR"
  | "CLIENT"
  | "AGENT"
  | "STAFF";

/** Selection phases — re-export canonical vocabulary from stages.ts */
import type { SelectionPhase } from "./stages";
export type { SelectionPhase } from "./stages";
export {
  PHASE_LABELS,
  PHASE_ORDER,
  SELECTION_PHASES,
  SELECTION_PHASE_META,
  normalizePhase,
  phaseToStageKey,
  phasePricingMode,
} from "./stages";

export interface Brand {
  id: number;
  name: string;
  slug: string;
  primary_color?: string;
  secondary_color?: string;
  accent_color?: string;
  logo_url?: string;
  dark_logo_url?: string;
  support_email?: string;
  website_url?: string;
  abn_or_license?: string;
  is_active?: boolean;
  project_count?: number;
}

export interface UserMe {
  id: number;
  email: string;
  first_name?: string;
  last_name?: string;
  role?: Role;
  is_client?: boolean;
  brands?: Brand[];
  profile?: {
    role: Role;
    brands?: Brand[];
  };
}

export interface SelectionCategory {
  id: number;
  /** empty/undefined = available to every project */
  project_ids?: number[];
  brand?: number | null;
  parent?: number | null;
  key: string;
  label: string;
  description?: string;
  icon?: string;
  phase?: SelectionPhase;
  sort_order?: number;
  is_active?: boolean;
  product_count?: number;
  children_count?: number;
}

/** One image in a product / selection gallery */
export interface ProductImage {
  id?: number;
  url: string;
  colour_label?: string;
  /** id of the real ColourFinish this photo shows (preferred over colour_label) */
  colour_finish?: number | null;
  is_primary?: boolean;
  sort_order?: number;
}

export interface CatalogProduct {
  id: number;
  /** empty/undefined = available to every project */
  project_ids?: number[];
  brand?: number | null;
  selection_category?: number | null;
  category_label?: string;
  subcategory?: number | null;
  subcategory_label?: string;
  phase: SelectionPhase;
  name: string;
  description?: string;
  supplier?: string;
  product_code?: string;
  sku?: string;
  colour_options?: string[] | string;
  /** Live catalogue finishes (objects) from the API; legacy comma-string still tolerated */
  finish_options?: any;
  unit_price?: number | null;
  unit?: string;
  /** Primary / legacy single image */
  display_image_url?: string;
  image_url?: string;
  /** Multi-image gallery (colour variants etc.) */
  images?: ProductImage[] | string[];
  is_active?: boolean;
  is_upgrade?: boolean;
  /** Package availability from resolver */
  state?: "included" | "upgrade" | "unavailable" | string;
  badge?: string;
  price_inc_gst?: number | null;
  marketplace_locked?: boolean;
  sort_order?: number;
  category_id?: number | null;
  category_icon?: string;
  category_description?: string;
  category_sort_order?: number;
  subcategory_id?: number | null;
  subcategory_sort_order?: number;
  package_tier?: string;
}

export interface CartLine {
  key: string;
  catalog_product_id?: number | null;
  name: string;
  product_code?: string;
  colour?: string;
  finish?: string;
  unit_price: number;
  quantity: number;
  unit: string;
  notes?: string;
  image_url?: string;
  images?: string[];
  phase: SelectionPhase;
  category_label?: string;
  selection_category?: number | null;
  subcategory?: number | null;
  /** Exact catalogue finish / variant chosen (server re-prices from these) */
  colour_finish_id?: number | null;
  variant_id?: number | null;
  price_state?: string;
  colour_lump_sum?: number | null;
}

export interface SelectionItem {
  id: number;
  name: string;
  category: string;
  category_label?: string;
  description?: string;
  supplier?: string;
  product_code?: string;
  colour?: string;
  finish?: string;
  unit_price?: number | null;
  unit_price_ex_gst?: number | null;
  unit_gst?: number | null;
  quantity?: number;
  unit?: string;
  /** Snapshot from server resolve_selection */
  price_state?: "included" | "upgrade" | "unavailable" | "quote_required" | string;
  price_source?: string;
  price_rule_id?: number | null;
  contract_version?: number | null;
  package_code?: string;
  is_custom_item?: boolean;
  display_image_url?: string;
  image_url?: string;
  images?: { id: number; display_url?: string; colour_label?: string; url?: string }[];
  is_approved: boolean;
  selection_status?: string;
  procurement_status?: string;
  location?: string;
  selection_category?: number | null;
  subcategory?: number | null;
  subcategory_label?: string;
  catalog_product?: number | null;
  catalog_variant?: number | null;
  colour_finish?: number | null;
  phase?: SelectionPhase | string;
  line_notes?: string;
  line_total?: number | string | null;
  approved_at?: string | null;
  gallery?: { url: string; colour_label?: string }[];
}

export interface ProjectSummary {
  id: number;
  is_active?: boolean;
  title: string;
  lot_number?: string;
  site_address?: string;
  current_stage: string;
  stage_label?: string;
  progress_percent: number;
  is_bottleneck?: boolean;
  bottleneck_reason?: string;
  client_name?: string;
  client_email?: string;
  brand?: Brand | number;
  contract_value?: number | null;
  site_supervisor_name?: string;
}

export interface KPI {
  active_builds: number;
  pending_approvals: number;
  stalled_selections: number;
  ready_for_noc_commencement: number;
  total_projects: number;
}

export type ProjectStageKey =
  | "onboarding"
  | "tender_contract"
  | "sof_external"
  | "harvey_norman"
  | "window_selection"
  | "sit"
  | "approved_docs"
  | "commencement_letter"
  | "noc"
  | "active_construction"
  | "practical_completion"
  | "handover";

export type StageStatus =
  | "pending"
  | "submitted"
  | "under_review"
  | "approved"
  | "revision_requested"
  | "overridden";

export interface ApprovalStage {
  id: number;
  project?: number;
  stage_key: ProjectStageKey | string;
  status: StageStatus | string;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: number | null;
  feedback?: string;
  documents?: { name?: string; url?: string; uploaded_at?: string }[];
  is_locked?: boolean;
  label?: string;
}

export interface StageUpdate {
  id: number;
  project?: number;
  stage_key: string;
  title?: string;
  body: string;
  is_client_visible?: boolean;
  created_by?: number | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at?: string;
}

export type DocumentCategory =
  | "contract"
  | "plan"
  | "sof"
  | "selection"
  | "approval"
  | "variation"
  | "inspection"
  | "photo"
  | "invoice"
  | "other";

export interface ProjectDocument {
  id: number;
  project?: number;
  title: string;
  category: DocumentCategory | string;
  /** The ONE of the 12 phases this document is attached to */
  stage_key?: string;
  stage_label?: string;
  /** Phases in which this document appears (own phase + carried forward; server applies approved/locked logic) */
  visible_in_stages?: string[];
  /** Legacy mirror for the selection phases */
  phase?: "" | "sof" | "internal" | string;
  phase_label?: string;
  preview_url?: string;
  is_pdf?: boolean;
  is_image?: boolean;
  description?: string;
  file_name?: string;
  file_size?: number;
  file_size_display?: string;
  mime_type?: string;
  is_client_visible?: boolean;
  uploaded_by_name?: string | null;
  download_url?: string;
  created_at: string;
}

export interface TimelineStep {
  key: string;
  label: string;
  index: number;
  status: "done" | "current" | "upcoming" | string;
  approval_status?: string | null;
  reviewed_at?: string | null;
}

export interface ProjectDetail extends ProjectSummary {
  notes?: string;
  commencement_date?: string | null;
  estimated_completion?: string | null;
  approval_stages?: ApprovalStage[];
  selection_items?: SelectionItem[];
  documents?: ProjectDocument[];
  stage_updates?: StageUpdate[];
  timeline?: TimelineStep[];
  variations?: {
    id: number;
    title: string;
    description?: string;
    cost_delta?: number;
    status: string;
    created_at: string;
  }[];
}

export interface ClientStageDetail {
  stage_key: string;
  status: StageStatus | string;
  feedback?: string;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  updates: StageUpdate[];
  documents: ProjectDocument[];
  selection_items: SelectionItem[];
}
