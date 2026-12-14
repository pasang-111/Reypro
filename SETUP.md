# ReyPro — Working Setup Guide

Multi-company construction selection portal (Django 5 + Next.js 15).

## Requirements

- Python 3.11+
- Node.js 18+
- SQLite (default) or PostgreSQL

## 1. Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env               # already fine for local SQLite

python manage.py migrate
python manage.py seed_demo         # rich demo: 35 products with images, 2 projects, variations
python manage.py runserver 8000
```

API base: http://127.0.0.1:8000

### Demo accounts

| Email | Password | Role |
|-------|----------|------|
| admin@reypro.local | admin1234 | Superuser / Admin |
| office@reypro.local | office1234 | Office admin |
| supervisor@reypro.local | supervisor1 | Supervisor |
| client@reypro.local | client1234 | Client — Lot 42 Willow Grove (42% progress) |
| client2@reypro.local | client1234 | Client — Lot 7 Harbour View (bottleneck) |

### Seeded data

- **3 brands**: Rey Homes, Sandstone Constructions, Stonegrove Homes
- **14 categories**: Bathroom, Kitchen, Laundry, Bedroom, Lounge, Pantry, Hallway, Garage, Alfresco, Tiles, Flooring, Windows, SOF, Electrical
- **35 catalog products** with Unsplash product images, SKUs, suppliers, colour options, package tiers (essential/luxury/premium), upgrade flags and prices (AUD incl. GST style)
- **2 projects** with progress %, approval stages, selection line items + images, variation orders

### CRUD

| Resource | API |
|----------|-----|
| Catalog products | `GET/POST /api/supervisor/catalog-products/` · `PATCH/DELETE …/:id/` |
| Selection categories | `GET/POST /api/supervisor/selection-categories/` |
| Project selections | `GET/POST /api/supervisor/projects/:id/selections/` |
| Selection images | `…/selections/:item_id/images/` |
| Brands | `GET /api/supervisor/brands/` |
| Client projects | `GET /api/client/projects/` |

UI: **Admin → Products** (`/admin/products`) supports create / edit / delete with image URL field. Categories, users, brands pages likewise.

## 2. Frontend

```bash
cd frontend
npm install
echo "NEXT_PUBLIC_API_URL=http://127.0.0.1:8000" > .env.local
npm run dev
```

Open http://localhost:3000

### UI routes

**Client** — `/client`, `/client/colours`, `/client/marketplace`, `/client/selections`, `/client/payments`  
**Office** — `/office`, `/admin/*` (products, categories, packages, colours, invoices, suppliers, users, brands, approvals, projects)  
**Supervisor** — `/supervisor/dashboard`, `/supervisor/projects/[id]`, `/supervisor/selections`, `/supervisor/catalogue-demo`  
**Auth** — `/login`, `/register`, `/forgot-password`, `/reset-password`

Unknown paths use a styled 404 page.

## Production notes

- `DEBUG=False`, strong `SECRET_KEY`, PostgreSQL, `ALLOWED_HOSTS` / CORS.
- Real SMTP; one Xero connection per building company — see `SETUP_XERO.md`.
