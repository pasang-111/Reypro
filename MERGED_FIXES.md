# ReyPro — Merged Working System (API + Frontend fixes)

## What was fixed / added

### Backend API (zero 500s for these flows)

1. **Stage reopen (staff)**  
   `POST /api/supervisor/stages/{id}/review/`  
   Body: `{ "action": "reopen", "feedback": "optional" }`  
   - Sets stage → `under_review`, unlocks (`is_locked=false`)  
   - Can pull `project.current_stage` back if it had advanced past this stage  
   - Marks bottleneck so it shows in pipeline

2. **Client request changes**  
   `POST /api/client/projects/{id}/stages/{stage_key}/request-changes/`  
   Body: `{ "note": "optional" }`  
   - From approved/overridden → `revision_requested`, unlocked  
   - Client can re-select and re-submit; staff must approve again

3. **Selections visible per progress phase**  
   - Client stage detail already returns `selection_items` filtered by phase  
     (`sof_external` → sof_external, `harvey_norman` → product_selection, `window_selection` → windows)  
   - Staff `SelectionManager` groups by phase with filters (all / approved / pending)

4. **Auth dual-session**  
   - Client token: `reypro_access_client`  
   - Staff token: `reypro_access_staff`  
   - `apiFetch` uses `getAccessToken()`; FormData uploads no longer force JSON Content-Type

### Frontend (merged from full-code UX pack)

- `StaffStageManager` — approve / reject / override / **reopen**
- `SelectionPicker` — locked after approve; **Request changes** button
- `CheckpointRail`, `JourneyPath`, `StepJourney` — sequential reveal for clients
- `SelectionManager` — organised by phase with status filters
- `DocumentVault`, shells, `ProductCatalogAdmin` upgraded
- Login stores token by role; API client hardened

## Run (local)

```bash
# Backend
cd reypro/backend
python3 -m venv venv && source venv/bin/activate   # or your preferred venv
pip install -r requirements.txt
cp .env.example .env   # USE_SQLITE=True is fine for demo
python manage.py migrate
python manage.py seed_demo
python manage.py runserver 8000

# Frontend
cd reypro/frontend
npm install
echo "NEXT_PUBLIC_API_URL=http://127.0.0.1:8000" > .env.local
npm run dev
```

Open http://localhost:3000

### Demo logins

| Email | Password | Role |
|-------|----------|------|
| admin@reypro.local | admin1234 | Admin |
| office@reypro.local | office1234 | Office |
| supervisor@reypro.local | supervisor1 | Supervisor |
| client@reypro.local | client1234 | Client |

## CRUD surfaces

| Area | UI route | API |
|------|----------|-----|
| Catalog products | `/admin/products` | `/api/supervisor/catalog-products/` |
| Categories | `/admin/categories` | `/api/supervisor/selection-categories/` |
| Project selections (staff) | `/supervisor/selections` + project workspace | `/api/supervisor/projects/{id}/selections/` + bulk |
| Client selections | `/client/selections/[phase]` | `/api/client/projects/{id}/selections/` |
| Documents | Project → Documents | `/api/supervisor/projects/{id}/documents/` |
| Stage review | Supervisor project pipeline | `/api/supervisor/stages/{id}/review/` |
| Users | `/admin/users` | via accounts + admin UI |

## Notes

- If migrate complains about missing apps, ensure `apps.accounts`, `apps.brands`, `apps.projects`, `apps.supervisor`, `apps.core` are in `INSTALLED_APPS` (already set).
- Media files: `MEDIA_ROOT` under backend; served at `/media/` when DEBUG.
- For production: set strong `SECRET_KEY`, turn DEBUG off, use Postgres, configure CORS to your domain.

## Dual session (client + staff at once)

Tokens are stored separately:

| Role  | Token key              | User key            |
|-------|------------------------|---------------------|
| Client | `reypro_access_client` | `reypro_user_client` |
| Staff  | `reypro_access_staff`  | `reypro_user_staff`  |

- Logging into client does **not** clear staff (and vice versa).
- Logout from client shell only clears client; staff shell only clears staff.
- A 401 on a client page only clears the client token.
- Home `/` prefers staff session if both exist.

**Tip:** use two browser profiles or two tabs after logging both in once. If you still see cross-logout, hard-refresh and clear only the legacy key `reypro_access` once.

## Selections showing empty

Fixed:

1. Staff role checks used wrong values (`SITE_SUPERVISOR` etc.) vs actual DB roles (`supervisor`, `office`, `admin`) → 403 / empty lists.
2. Selections GET no longer hides pending lines from the owning client.
3. `SelectionManager` loads `/selections/` first, then project detail.
4. Client selections overview also falls back to `/api/client/projects/{id}/selections/`.

After `python manage.py seed_demo`, Lot 42 should list selection lines under Spec / Selections for staff and under Client → Selections.
