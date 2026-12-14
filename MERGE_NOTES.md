# ReyPro — merged system (v7 base + v8.1 contributions)

## What was merged
| Bundle | Result |
|---|---|
| `reypro_pipeline_v7` | **Base.** Most complete: 12-stage workflow, sequential locking, pricing engine, price matrix, colour matrix, invoicing + payments, contracts, workflow builder, office/admin/supervisor/client portals. |
| `reypro_selection_lifecycle_full` | Older subset of v7 (no invoicing, older pricing). Nothing unique → superseded. |
| `reypro_full_v8_1` | Thin Tailwind-4 UI rewrite (18 pages vs v7's 87) + specs. **Not** copied over the UI (would regress). Its specs are in `docs/` and its one missing capability, **Client Contributions**, is implemented here. |

## New: Client Contributions (spec §4)
- Clients add notes / photos / documents to any phase (`/client/contributions`).
- Staff moderate at `/admin/contributions`: hide from client, archive, internal-only note, convert files to official `ProjectDocument`s.
- Never advances workflow; fully audited (visible on the admin Audit Log page as `contribution.*`); notifies the site supervisor + selection coordinator.
- API: `GET/POST /api/client/projects/<id>/contributions/`, `DELETE …/<cid>/`; `GET /api/office/contributions/`, `PATCH …/<cid>/`, `POST …/<cid>/convert/`.
- Uploads: ≤10 files, ≤10 MB each, images/PDF/Office/txt/csv only.

## Fixes made while merging
- Registration, client creation and first-run `/setup` all created a `UserProfile` the signal had already made (UNIQUE error → 500). Now `update_or_create`.
- `User.objects.create_user(email=…)` failed; added an email-first `UserManager` (migration `accounts.0003`).
- Registration username no longer built from `User.objects.count()` (collision-prone); uses the email.
- Missing migration for index/phase drift (`projects.0019`).
- Frontend failed `next build`: missing `PackageBadges` component, 9 type errors from the windows→SOF refactor.
- Stale test expecting "windows" phase updated to the canonical two-phase model (SOF → Internal).
- Production hardening when `DEBUG=False` (secret-key guard, HTTPS redirect, HSTS, secure cookies, whitenoise). See `backend/.env.production.example`.

## Verified
- Backend: 60/60 tests pass; `manage.py check --deploy` clean.
- Frontend: `tsc --noEmit` clean; `next build` succeeds.

## Run
```
cd backend && pip install -r requirements.txt && python manage.py migrate && python manage.py runserver
cd frontend && npm install && npm run dev      # http://localhost:3000/setup creates the owner
```

## Not done (needs your decision / credentials)
- Xero live sync: wiring exists (`SETUP_XERO.md`), needs your Xero app credentials to verify.
- Postgres, object storage (S3) for media, and a real SMTP provider are configured by env only — not exercised here.
- No browser-level (e2e) testing was run; checks above are API tests, type-check and build.
