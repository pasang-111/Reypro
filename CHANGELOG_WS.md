# ReyPro workstream changelog (Dec 2026)

## Canonical phases (WS-1)
- Single vocabulary: **sof | internal | windows** (SIT is pipeline-only).
- `SelectionPhase` TextChoices on models; `phase_utils.normalize_phase` / `validate_phase`.
- Real `phase` column on `SelectionCategoryItem` (set on save); data migration maps legacy keys.
- Bulk selection create requires phase (or category/catalog that implies it); transactional; per-line errors; no silent fallback.
- Frontend `stages.ts` exports `SELECTION_PHASES`, `SELECTION_PHASE_META`, `normalizePhase`, `phaseToStageKey`.

## Selections & marketplace (WS-2, WS-5, WS-5 amend)
- Client marketplace split into `/client/marketplace/{sof|internal|windows}` with hub cards.
- Real catalogue API only; add-to-selection POSTs to client selections API.
- `GET /api/client/projects/{id}/phase-access/` for server-side gating.
- Dummy PRODUCTS / ProductCardDemo / catalogue-demo removed.

## Approvals (WS-3)
- `GET /api/supervisor/approvals/` live queue + SQL counters.
- Admin approvals page consumes the API (25s poll).

## Workflow (WS-4)
- `apps/projects/workflow.py` state machine with cascade unlock/re-lock and SIT invalidation.
- Models: `StageMessage`, `Notification`, `SitConfirmation`.

## Categories (WS-6)
- `SelectionCategory.parent` for subcategories (max depth 2, same phase/brand).
- `subcategory` FK on CatalogProduct and SelectionCategoryItem.

## Stack & SIT (WS-10, WS-11)
- `build_selection_summary` / consolidated-by-subcategory services.
- Client + supervisor `selection-summary` endpoints.
- `SelectionStack` UI component.

## Projects (WS-8)
- Canonical entry: `/admin/project` (list) and `/admin/project/[id]` (detail → workspace).
- Nav updated; `/admin/projects` still works via shared page.

## Seed
- `seed_demo` requires `--confirm` and `DEBUG=True`.

## Tests
- `apps/projects/tests/test_phase_utils.py`
- `apps/projects/tests/test_workflow.py`

## Migration
- `0005_canonical_phases_and_subcategories.py`

## Selection PDF (added)

### Backend module
- `apps/projects/selection_pdf.py`
  - `build_selection_pdf_bytes(project, mode=by_phase|consolidated|phase:<name>)`
  - Contact block: client name/email/phone, lot, site address, builder brand, supervisor
  - Grouped tables: phase → category → subcategory with product, SKU, colour/finish, qty, unit $, line $
  - Sign-off lines + page footer
  - `generate_and_attach(...)` → saves PDF as `ProjectDocument` (`category=selection`, client-visible)

### APIs
| Method | Path | Notes |
|--------|------|--------|
| GET | `/api/supervisor/projects/{id}/selections-pdf/` | `?phase=&mode=&status=&attach=1` returns PDF |
| POST | `/api/supervisor/projects/{id}/selections-pdf/` | Generate + attach; returns document JSON |
| GET | `/api/supervisor/projects/{id}/sit-selections-pdf/` | Consolidated SIT PDF + attach |
| GET | `/api/supervisor/projects/{id}/master-spec-pdf/` | Now real PDF (same engine) |
| GET | `/api/client/projects/{id}/selections-pdf/` | Client download; `?attach=1` also files it |

### Auto-attach
- On **stage approve** (`StageReviewView`), a phase (or SIT consolidated) PDF is generated and attached to project documents automatically. Response includes `selection_pdf_document_id`.

### UI
- Staff **DocumentVault**: “Generate selection PDF” / “SIT consolidated PDF”
- Client **Selections** overview: “Download selection PDF”
