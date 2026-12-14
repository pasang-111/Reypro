# ReyPro UI — M1–M11 wiring

## Phase model
- Selection phases: **SOF** (includes windows) · **Internal**
- SIT is **not required**
- SOF = non-priced specification; Internal = package-priced

## Admin (`OfficeShell` nav)
| Area | Routes |
|------|--------|
| Overview | `/admin`, `/admin/readiness`, projects, clients, approvals |
| Marketplace | Selection Studio, products, **categories (nested)**, packages, **matrix**, colours |
| Contracts | contracts, workflow builder (pricing_mode) |
| Finance | invoices, deadlines |
| Integrity | **/admin/integrity**, audit, legacy |
| Settings | settings, users, brands |

## Client
| Route | Purpose |
|-------|---------|
| `/client` | My Build journey (STAGE_ORDER without SIT/windows) |
| `/client/progress` | Data-driven progress |
| `/client/selections` | SOF → Internal steps |
| `/client/marketplace/sof` · `internal` | Shopping (windows redirects to SOF) |
| `/client/variations` | Variation review + typed-name sign-off |
| `/client/payments` | Payments |

## Nested categories
Admin → Categories: top-level per phase, expand to add **subcategories** (max depth 2).
One product per subcategory on client write (backend enforced).

## Pricing integrity
Server resolves package price on every selection write; client cannot forge `unit_price`.
Integrity report: `/admin/integrity`.
