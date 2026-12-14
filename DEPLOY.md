# ReyPro — Production Deployment Guide

Beautiful multi-brand selection studio with branded transactional email on every action.

## What you get

- **Frontend** (Next.js) — luxury client, office, supervisor & admin UI
- **Backend** (Django + DRF) — multi-tenant brands, workflows, selections, invoices, PDFs
- **Branded email** on every action:
  - HTML template with brand logo + colours
  - Plain-text fallback
  - Reply-To = brand `support_email`
  - From display name = brand name
  - Attachments (selection PDFs, invoices, client-visible documents)
  - Client always receives mail at their own account email
  - Staff (supervisor / coordinator) receive action copies

## Quick start with Docker (recommended)

```bash
# 1. Copy env
cp backend/.env.example backend/.env
# Edit SECRET_KEY, SMTP, passwords, ALLOWED_HOSTS, FRONTEND_URL, PUBLIC_APP_ORIGIN

# 2. Set production values (example)
# DEBUG=False
# USE_SQLITE=False
# DB_PASSWORD=strong-password
# EMAIL_HOST=smtp.yourprovider.com
# EMAIL_HOST_USER=...
# EMAIL_HOST_PASSWORD=...
# DEFAULT_FROM_EMAIL="Rey Homes <noreply@yourdomain.com>"
# FRONTEND_URL=https://portal.yourdomain.com
# PUBLIC_APP_ORIGIN=https://portal.yourdomain.com
# CORS_ALLOWED_ORIGINS=https://portal.yourdomain.com
# CSRF_TRUSTED_ORIGINS=https://portal.yourdomain.com
# ALLOWED_HOSTS=portal.yourdomain.com,api.yourdomain.com

# 3. Launch
docker compose up -d --build

# 4. Seed demo data (optional)
docker compose exec backend python manage.py seed_demo
```

Frontend → http://localhost:3000  
API → http://localhost:8000

## Manual (no Docker)

### Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # edit
python manage.py migrate
python manage.py seed_demo   # optional
python manage.py collectstatic --noinput
gunicorn config.wsgi:application --bind 0.0.0.0:8000
```

### Frontend

```bash
cd frontend
npm install
echo "NEXT_PUBLIC_API_URL=http://127.0.0.1:8000" > .env.local
npm run build && npm start
```

## Email configuration (required for production)

Every workflow action (stage submit, approve, revision, contract activation, variation, document upload, selection submit, invoice, phase transition) sends a branded email.

1. Set SMTP in `.env` / compose:
   - `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `EMAIL_USE_TLS`
2. Set `DEFAULT_FROM_EMAIL` (shared mailbox). Brand name is injected automatically as the display name.
3. Per brand in Admin → Brands:
   - Upload **logo** (used in HTML emails)
   - Set **support_email** (becomes Reply-To)
   - Primary / secondary / accent colours (header bar + CTA button)
4. Set `PUBLIC_APP_ORIGIN` / `FRONTEND_URL` so CTAs and absolute links work.

Local development uses the console backend (emails print in the terminal) unless you set SMTP.

## Brand logos in email

- Prefer uploading a logo on the Brand record (Admin → Brands).
- If a remote `logo_url` is set, it is used; local file is also CID-embedded for better deliverability.
- Without a logo the brand name is shown as text.

## Demo accounts (after seed_demo)

| Email | Password | Role |
|-------|----------|------|
| admin@reypro.local | admin1234 | Superuser |
| office@reypro.local | office1234 | Office |
| supervisor@reypro.local | supervisor1 | Supervisor |
| client@reypro.local | client1234 | Client |

## UI / UX notes

- Client portal is intentionally calm and luxury-focused (soft neutrals, clear progress).
- Staff / supervisor surfaces prioritise speed: command centres, phase context, one-click approvals.
- Company switcher isolates data per brand.
- Mobile-friendly layouts and clear empty states.

## Production checklist

- [ ] Strong `SECRET_KEY` (≥ 40 chars)
- [ ] `DEBUG=False`
- [ ] PostgreSQL (not SQLite)
- [ ] Real SMTP credentials
- [ ] Brand logos + support emails configured
- [ ] `ALLOWED_HOSTS` / CORS / CSRF match your domains
- [ ] HTTPS terminator (nginx / cloud load balancer)
- [ ] Media volume persisted
- [ ] Backups for Postgres + media

## Support

See `PRODUCT.md`, `NOTIFICATIONS_AND_WORKFLOWS.md`, and `docs/` for full workflow and admin control details.

## Vercel + Render + Google Workspace

See **[DEPLOY_VERCEL_RENDER_GSUITE.md](DEPLOY_VERCEL_RENDER_GSUITE.md)** for:
- GSuite App Password + SMTP env vars
- Render Postgres + Web Service
- Vercel Next.js + `NEXT_PUBLIC_API_URL`
- Brand logo URL + support email (Reply-To) in Admin → Brands

## Render Blueprint (`render.yaml`)

Repo root includes `render.yaml`:

1. Render → **New → Blueprint**
2. Connect the repo (root = folder with `render.yaml`)
3. Creates **Postgres** + **reypro-api** web service (Docker) + **5 GB media disk**
4. In the dashboard, set `EMAIL_HOST_USER` / `EMAIL_HOST_PASSWORD` (GSuite App Password)
5. Replace `your-app.vercel.app` and `reypro-api.onrender.com` in env with your real URLs
6. Vercel: `NEXT_PUBLIC_API_URL=https://<your-api>.onrender.com`
