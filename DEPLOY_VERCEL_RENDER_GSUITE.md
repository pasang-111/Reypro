# Deploy ReyPro — Vercel (frontend) + Render (backend) + Google Workspace (GSuite SMTP)

## Architecture

```
Browser  →  Vercel (Next.js)  →  Render (Django API + media)
                                      ↓
                              GSuite SMTP (smtp.gmail.com)
```

- **Frontend:** Vercel  
- **API + media + email:** Render (Web Service + optional Disk for media)  
- **Database:** Render Postgres  
- **Email:** Google Workspace (or personal Gmail with App Password)

---

## 1. Google Workspace / GSuite SMTP

### Create an App Password (required)

1. Admin / user account that will send mail (e.g. `noreply@yourdomain.com` or `office@yourdomain.com`).
2. Google Account → **Security** → 2-Step Verification **ON**.
3. **App passwords** → generate one for “Mail” / “Other (ReyPro)”.
4. Copy the 16-character password (no spaces).

### SMTP values for Render

| Variable | Value |
|----------|--------|
| `EMAIL_HOST` | `smtp.gmail.com` |
| `EMAIL_PORT` | `587` |
| `EMAIL_USE_TLS` | `True` |
| `EMAIL_HOST_USER` | full GSuite address e.g. `noreply@reyhomes.com.au` |
| `EMAIL_HOST_PASSWORD` | the App Password |
| `DEFAULT_FROM_EMAIL` | `ReyPro <noreply@reyhomes.com.au>` |

**Per-brand identity (no separate SMTP needed):**

- In **Admin → Brands**, set **Support / brand email** (Reply-To) and **Logo URL**.
- Outgoing mail still uses the one GSuite mailbox above.
- Display name becomes the brand name; Reply-To becomes that brand’s support email.
- Clients always receive mail at **their own** account email.

Optional: create aliases in GSuite (`hello@reyhomes…`, `hello@sandstone…`) that all deliver to the same mailbox; put the alias in each brand’s support email field.

---

## 2. Render (backend)

1. **New → PostgreSQL** → note `DATABASE_URL` or host/user/password.
2. **New → Web Service** from your repo (or Docker).
   - Root / Dockerfile: `backend/Dockerfile` (or build command below).
   - Start command (if not Docker):

```bash
python manage.py migrate --noinput && python manage.py collectstatic --noinput && gunicorn config.wsgi:application --bind 0.0.0.0:$PORT --workers 3 --timeout 120
```

3. **Environment variables** (Render dashboard):

```
DEBUG=False
SECRET_KEY=<long random 40+ chars>
USE_SQLITE=False
DB_NAME=...
DB_USER=...
DB_PASSWORD=...
DB_HOST=...
DB_PORT=5432
ALLOWED_HOSTS=your-api.onrender.com
CORS_ALLOWED_ORIGINS=https://your-app.vercel.app
CSRF_TRUSTED_ORIGINS=https://your-app.vercel.app
FRONTEND_URL=https://your-app.vercel.app
PUBLIC_APP_ORIGIN=https://your-app.vercel.app
PUBLIC_API_URL=https://your-api.onrender.com
DEFAULT_FROM_EMAIL=ReyPro <noreply@yourdomain.com>
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_USE_TLS=True
EMAIL_HOST_USER=noreply@yourdomain.com
EMAIL_HOST_PASSWORD=<gmail-app-password>
SETUP_TOKEN=<random>
```

4. **Persistent disk** (recommended): mount `/app/media` so logos and PDFs survive deploys.

5. After first deploy, open the API URL once, then run seed if needed:

```bash
# Render shell
python manage.py seed_demo
```

---

## 3. Vercel (frontend)

1. Import the repo; **Root Directory** = `frontend`.
2. Framework: Next.js.
3. Environment variable:

```
NEXT_PUBLIC_API_URL=https://your-api.onrender.com
```

4. Deploy. Custom domain optional (e.g. `portal.yourdomain.com`).

5. If the API is on another domain, ensure CORS / CSRF on Render match the Vercel URL exactly (including `https://`).

---

## 4. Brand logos & mail (in the app)

**Admin → Brands → Edit logo & email**

| Field | Purpose |
|-------|---------|
| **Logo URL** | Public image URL → portal + HTML emails |
| **Dark logo URL** | Optional for dark UI |
| **Support email** | Reply-To for that brand’s emails |
| **Website / ABN** | Shown on PDFs / footer where used |
| **Colours** | Theme tokens + email header / CTA |

Tips for logo URL:

- Host on Render media, Cloudflare R2, S3, or a public Drive/Dropbox direct link.
- Prefer PNG/SVG with transparent background, ~200–400px wide.
- After saving, send a test workflow action (e.g. stage submit) and check the inbox for logo + Reply-To.

---

## 5. Quick smoke test

1. Log in as admin → Brands → set logo URL + support email for “Rey Homes”.
2. As client, submit a selection (or trigger a stage).
3. Check GSuite sent folder / client inbox:
   - From: `Rey Homes <noreply@…>`
   - Reply-To: brand support email
   - HTML body with logo and brand colours
4. Confirm Vercel can call the API (login works; no CORS errors in browser console).

---

## Troubleshooting

| Issue | Fix |
|-------|-----|
| Emails not sending | App Password, 2FA on, `EMAIL_HOST_USER` = full address |
| Logo missing in email | Logo URL must be **public HTTPS**; avoid auth-walled Drive previews |
| CORS errors on Vercel | `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS` = exact Vercel URL |
| Media 404 after redeploy | Attach a Render disk at `/app/media` |
| Gmail “less secure” | Use **App Passwords**, not account password |

---

See also `DEPLOY.md` for Docker-local and general production checklist.
