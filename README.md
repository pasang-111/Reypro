# ReyPro

Multi-brand home selection studio under the ReyCorp group.

**Rey Homes · Sandstone · Stonegrove** (and more) each run inside one ReyPro instance with full data isolation, branded UI themes, and branded transactional email.

## Features

- Client marketplace, colour studio, selections, payments, progress
- Supervisor command centre & phase workspace
- Office / admin: products, packages, categories, invoices, approvals, users, brands
- Workflow engine with stages, sub-phases, variations, contracts
- PDF generation (selections, documents)
- **Branded email on every action** — HTML template, brand logo, colours, attachments, client + staff recipients

## Quick start

See **[DEPLOY.md](DEPLOY.md)** for Docker and production setup.

```bash
# Development
cd backend && cp .env.example .env && pip install -r requirements.txt
python manage.py migrate && python manage.py seed_demo && python manage.py runserver

cd frontend && npm install && echo "NEXT_PUBLIC_API_URL=http://127.0.0.1:8000" > .env.local
npm run dev
```

## Structure

```
reypro/
├── backend/          Django + DRF API
├── frontend/         Next.js App Router UI
├── docker-compose.yml
├── DEPLOY.md
└── docs/
```

## License

Proprietary — ReyCorp / ReyPro.
