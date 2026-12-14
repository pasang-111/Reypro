# Final QA checklist (M1–M11)

## Empty system
- [ ] `migrate` leaves zero InclusionPackage, CatalogProduct, contracts, workflow templates
- [ ] `/api/auth/setup/status/` → needs_setup true
- [ ] After setup, endpoint returns 403 on second call
- [ ] Marketplace returns locked / no prices without active contract

## Settings & packages
- [ ] GST unset → contract activate blocked / invoice blocked
- [ ] Create packages in `/admin/packages` — no seed names
- [ ] Readiness checklist reflects missing items with deep links

## Matrix & pricing
- [ ] `/admin/matrix` cycles Included / Upgrade / Unavailable
- [ ] Missing matrix row → UNAVAILABLE for client
- [ ] Client-sent unit_price ignored on selection POST
- [ ] Coverage report lists gaps

## Workflow
- [ ] Create draft template, add phases, publish
- [ ] Apply to project (dry-run then commit)
- [ ] `/client/progress` shows client-visible phases only
- [ ] Phase transition unlocks next in sequential mode

## Contracts & amendments
- [ ] Activate contract mirrors package onto project
- [ ] Amendment dry-run shows repriced / unavailable / preserved
- [ ] Apply requires reason + client ack + countersign for package change
- [ ] Flagged unavailable draft selections after apply

## Variations
- [ ] Submit variation locks when upgrades > 0
- [ ] Client sign stores typed name
- [ ] Countersign approves lines

## Legacy & audit
- [ ] Legacy assistant lists keys; refuses inventing unmapped
- [ ] Audit log shows setting/package/contract/workflow actions

## CI
```bash
bash scripts/check_no_dummy.sh
bash scripts/check_no_hardcoded_stages.sh
python scripts/check_gui_coverage.py
python manage.py test apps.projects.tests
```

## Confidentiality
- [ ] Client catalog/selection payloads have no supplier_cost / margin keys
