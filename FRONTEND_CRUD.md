# ReyPro — Frontend CRUD (no Django admin required)

All day-to-day work is done in the Next.js UI against the REST API.

## Staff: product selection (SOF · Internal · Windows)

**Route:** `/supervisor/selections` → **Selection Studio**

1. Pick a project  
2. Switch phase tabs: **SOF / External** · **Product Selection (Internal)** · **Window Selection**  
3. Browse catalog, set colour/qty, **Add to cart**  
4. **Submit selection package** →  
   - `POST /api/supervisor/projects/{id}/selections/bulk/`  
   - fallback: `POST /api/supervisor/projects/{id}/selections/` per line  

Catalog CRUD: `/admin/products` (office UI) or  
`GET/POST/PATCH/DELETE /api/supervisor/catalog-products/`

Categories: `GET/POST /api/supervisor/selection-categories/?phase=sof_external|product_selection|windows`

## Staff: stage pipeline (approve / assign visibility)

**Route:** Supervisor project → **Approval Pipeline** tab  

Uses `POST /api/supervisor/stages/{id}/review/` with `{ action, feedback }`.

## Client portal

- Home, marketplace, colours, selections, payments  
- Login: `client@reypro.local` / `client1234`

## Staff logins

| Email | Password | Role |
|-------|----------|------|
| admin@reypro.local | admin1234 | Admin |
| office@reypro.local | office1234 | Office |
| supervisor@reypro.local | supervisor1 | Supervisor |

## Run

```bash
# Backend
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
python manage.py migrate
python manage.py seed_demo
python manage.py runserver 8000

# Frontend
cd frontend
npm install
echo "NEXT_PUBLIC_API_URL=http://127.0.0.1:8000" > .env.local
npm run dev
```

Open http://localhost:3000

## Documents & images

### Project documents (PDF, images, office files)
- **UI:** Project workspace → Documents tab (`DocumentVault`)
- **API:** `POST /api/supervisor/projects/{id}/documents/` as **multipart/form-data**
  - fields: `file`, `title`, `category`, `is_client_visible`
- **List:** `GET /api/supervisor/projects/{id}/documents/`
- **Delete:** `DELETE /api/supervisor/projects/{id}/documents/{doc_id}/`
- Files stored under `MEDIA_ROOT` (`backend/media/project_docs/...`), served at `/media/`

### Selection / colour images
- **API:** `POST /api/supervisor/projects/{id}/selections/` (multipart: `image` + fields)
- Extra colours: `POST .../selections/{item_id}/images/` with `image` or multiple `images`

### Catalog products
- Image URL field in Admin → Products UI (paste CDN/Unsplash URL)
- Or set `image_url` via catalog API JSON

Clients only see documents with **Visible to client** checked.

### Catalog product image upload
- **UI:** Admin → Products → New/Edit product → choose image file (or paste URL)
- **API:** `POST/PATCH /api/supervisor/catalog-products/` as multipart with field `image`
- Stored under `media/catalog/YYYY/MM/`
