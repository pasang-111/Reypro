# Foundation (M1) + Pricing core (M2 schema) + Workflow schema (M3)

## Removed
- `django.contrib.admin` and `/admin/` route
- All `admin.py` registrations
- `seed_demo.py`, `seed_approval_stages.py`
- Default `inclusion_package="luxury"` on ReyproProject (now blank mirror)
- Luxury silent default in `pricing.project_package()`

## Added
- `/api/auth/setup/` + `/api/auth/setup/status/` — one-time owner with SETUP_TOKEN
- Frontend `/setup` and `/admin/readiness`
- Models: SystemSetting, InclusionPackage, ProjectContract (+ exceptions), PackageAvailability,
  AuditLog, WorkflowTemplate, PhaseDefinition, SubPhaseDefinition, PhaseDependency,
  ProjectWorkflow, ProjectPhase, ProjectSubPhase, WorkflowEvent
- `/api/office/*` — readiness, settings, packages CRUD, contracts CRUD + activate, availability, pricing coverage
- Single fail-closed resolver `resolve_selection()` in pricing.py
- `products_for_contract()`, Pricing Coverage report
- Migration `0014_foundation_packages_contracts_workflow.py` (schema only, no data)
- CI: `scripts/check_no_dummy.sh`, `check_no_hardcoded_stages.sh`, `check_gui_coverage.py`

## Behaviour
- Empty system after migrate: zero business rows
- Marketplace locked without active ProjectContract
- No active contract / missing PackageAvailability row => UNAVAILABLE
- GST rate must be set via SystemSetting before contract activation / invoicing

## Still deferred (later milestones)
- Full Workflow Builder UI + state machine data-driven rewrite of workflow.py
- Client My Progress + dynamic selection routes
- Colour-first marketplace + variation sign-off
- Contract amendment dry-run wizard
- Deadlines, claims, Xero, Legacy Data Assistant
- Complete removal of STAGE_ORDER compatibility layer

## Run
```bash
cd backend
export SETUP_TOKEN=your-long-secret
python manage.py migrate
python manage.py runserver
# Frontend: open /setup once, then /admin/readiness
```

## Update (continued pass)

### Client selection enforcement
- `ContractRequired` / `UnavailableForPackage` exceptions
- `_create_item` requires active contract; rejects UNAVAILABLE (403)
- Client-sent `unit_price` ignored; price from `resolve_selection` only
- Legacy `CatalogProduct.unit_price` fallback removed on client path
- Catalog products list returns `marketplace_locked` + empty when no contract
- Product payloads use `state` / `badge` / `price_inc_gst` (compat aliases kept)

### Portal
- `/admin/settings` — GST, currency, company (no defaults)
- `/admin/packages` — real office API CRUD, empty-state messaging

### Tests
- `apps/projects/tests/test_foundation.py` — empty system, setup once, resolver precedence, package from contract not mirror

## M4–M7 batch

### M4 Catalogue matrix
- `/api/office/matrix/` GET grid + PATCH cell updates
- `/api/office/matrix/import/` empty CSV template + dry-run/commit import
- `/api/office/preview-as-package/`, `/api/office/costing/variants/<id>/`
- Frontend `/admin/matrix` — click-to-cycle Included/Upgrade/Unavailable + coverage tab

### M5 Client progress
- Frontend `/client/progress` — data-driven journey from ProjectWorkflow payload
- `lib/client-nav.ts` includes My Progress

### M6 Variations
- `/api/office/projects/<id>/variation/` GET breakdown + POST submit
- `/variation/sign/` client typed-name sign-off
- `/variation/countersign/` office countersign + approve selection lines
- Snapshots via AuditLog; GST + contract gates

### M7 Workflow builder
- `workflow_engine.py` — apply_template, transition_phase, compute_progress
- `/api/office/workflows/` CRUD + publish + add_phase + apply_to_project (dry-run)
- `/api/office/projects/<id>/workflow/` payload for client/admin
- `/api/office/phases/<id>/transition/`
- Frontend `/admin/workflows` draft builder + publish


## M8–M11

### M8 Client journey
- `/client/progress` data-driven from ProjectWorkflow
- My Progress in ClientLuxuryShell nav + client-nav helper

### M9 Contracts
- Exceptions CRUD `/api/office/contracts/<id>/exceptions/`
- Amendment dry-run + atomic apply with impact summary
- Frontend `/admin/contracts`

### M10 Financials / templates
- Deadline / claim / notification templates via SystemSetting JSON
- Project invoice generate from variation
- Xero status scaffold
- Frontend `/admin/deadlines`

### M11 Ops
- `/api/office/dashboard/` live cards
- Reports, audit viewer, Legacy Data Assistant
- Confidentiality policy endpoint + test
- `/admin/dashboard`, `/admin/audit`, `/admin/legacy`
- FINAL_QA.md

## PART J — Selection integrity (M2 slice)

### Defects addressed
- **D1** Saved line price is server-authoritative (`resolve_selection` / `apply_resolved_price`); client `unit_price`, supplier, SKU, unit ignored on write.
- **D2** Availability enforced on create + patch; UNAVAILABLE / no matrix row / no contract → **422**, no line created.
- **D3 (M2)** `PhaseDefinition` / `ProjectPhase.pricing_mode` drives charges:
  - `none` (SOF, windows): upgrade combinations rejected on write; stored price forced to 0 when included; excluded from `variation_breakdown`.
  - `package_priced` (internal): included/upgrade prices apply and feed variation totals.

### Code
- `SelectionCategoryItem` snapshot fields: `price_state`, `price_source`, `price_rule_id`, `contract_version`, `package_code`, `unit_price_ex_gst`, `unit_gst`, `catalog_variant`, `colour_finish`, `is_custom_item` (migration `0015_selection_price_snapshot`).
- `pricing.phase_pricing_mode()`, `pricing.apply_resolved_price()`, `variation_breakdown()` filters to package_priced phases only.
- `client_views._create_item` / `patch`: resolve product+variant+colour, apply snapshot, free-text only when not package_priced.
- Serializer exposes snapshot fields as read-only.
- Tests: `apps/projects/tests/test_selection_integrity.py`.

### Deferred (later milestones)
- **D4** Consolidated variation gate (client sign + builder countersign) → M6
- Workflow Builder pricing_mode selector UI → M7
- Selection integrity report + reprice drafts → M11

## Phase model simplification + frontend M1–M2 wiring

### Product decisions
- **Windows is not a separate selection step** — folds into **SOF** (backend aliases + frontend redirects).
- **SIT is not required** — removed from active `STAGE_ORDER` / selection gates; `can_enter_sit` reports not required.

### Backend
- `phase_utils`: canonical phases `sof | internal` only; `windows*` → sof; filter values include legacy windows keys under sof.
- `workflow`: cascade SOF → Internal only; SIT invalidation no-op; `can_enter_sit` always false.
- Selection integrity M2 (price snapshot, resolver on write, `pricing_mode`) remains as before.

### Frontend
- `lib/stages.ts` — `SelectionPhase = sof | internal`, `phasePricingMode()`, STAGE_ORDER without window_selection/sit.
- Client selections overview: 2 steps only.
- `/client/marketplace/windows` → redirect to SOF.
- SelectionPicker / PhaseMarketplace / SelectionDetailList use non-priced SOF + resolver `state` / `price_inc_gst`.
- Admin workflows: pricing mode selector (Non-priced specification | Package priced).
- Admin categories/products copy; DocumentVault phase chips; SelectionManager options.
