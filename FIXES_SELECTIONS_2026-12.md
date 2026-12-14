# Selection / marketplace / category fixes (Dec 2026)

## Root causes
1. **Phase key mismatch** — UI used `sof` / `internal` / `windows` while catalog DB and some APIs used `sof_external` / `product_selection`. Adding a SOF product still resolved as internal.
2. **Categories** — list filtered by exact phase string so newly created categories did not appear; no PATCH/DELETE route for categories.
3. **Marketplace & approvals** — hard-coded demo products / queue; client selection never hit the API.
4. **Projects nav** — "Projects" pointed at supervisor dashboard instead of `/admin/projects`.

## Backend
- `apps/projects/phase_utils.py` — `normalize_phase`, `phase_filter_values`, `storage_phase`.
- Category list/create normalizes phase; **detail** route `PATCH/DELETE /api/supervisor/selection-categories/<id>/`.
- Catalog + selections filters match **all aliases** of a phase.
- Bulk/single selection create attaches the correct `SelectionCategory` for the requested phase.
- Client catalog + selection create resolve phase → category the same way.
- Serializers return **canonical** phase (`sof` | `internal` | `windows`).

## Frontend
- CategoryAdmin / ProductCatalogAdmin group and filter via `normalizePhase`.
- Selection Studio default phase `sof`; submit sends normalized phase + category.
- Client marketplace loads `/api/client/catalog-products/?phase=…` and POSTs selections to the project API.
- Approvals page loads real projects + selection lines (no dummy queue).
- Nav: Projects → `/admin/projects`; alias `/admin/project` redirects there.
- Seed demo writes canonical phase keys.

## Verify
1. `python manage.py migrate && python manage.py seed_demo`
2. Admin → Categories: create under SOF / Internal / Windows — all three lists update.
3. Admin → Products: set phase SOF, save, filter by SOF — product appears.
4. Selection Studio: switch to SOF tab, add product, submit — staff selections list shows phase **sof**.
5. Client marketplace: only open phases; selecting a product creates a real selection line.
6. Admin → Approvals: shows live pending/approved counts from API.
