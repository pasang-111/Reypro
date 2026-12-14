# ReyPro product identity

## Naming

| Name | What it is |
|------|------------|
| **ReyPro** | The product — software, UI, APIs, deploys, package names |
| **ReyCorp** | The parent group that owns **many companies** |
| Building companies | e.g. Rey Homes, Sandstone, Stonegrove — each runs inside ReyPro |
| Requirements PDF | May say “Selection Studio”; that is the **spec for ReyPro**, not a second app |

Always brand the app **ReyPro**.  
ReyCorp is not the product name on login or nav — it is the organisation with multiple companies using ReyPro.

```
ReyCorp (group)
 ├── Rey Homes          ──┐
 ├── Sandstone           ──┼── each company uses ReyPro
 ├── Stonegrove          ──┘
 └── …
```

## Spec vs product

The December 2026 PDF describes marketplace, packages, colour rules, office CRM, invoices, Xero, procurement.  
**ReyPro implements that spec** for every company under the group.

Do not ship a separate product branded “ReyCorp Selection Studio”.

## Feature module names (inside ReyPro)

These are **screens**, not product brands:

- **Selection Studio** — staff multi-phase product picker + cart (`/supervisor/selections`)
- **Colour Studio** — client finish selection (`/client/colours`)
- **Marketplace** — client product browse
- **Office** — staff CRM dashboard

## PDF → ReyPro map

| PDF theme | ReyPro surface |
|-----------|----------------|
| Categories / subcategories | `/admin/categories` |
| Inclusion packages | `/admin/packages` |
| Colour first + lump sum + consistency | `/client/colours`, marketplace filters |
| Variation = colour + model × qty | Selections + payments |
| Client marketplace / My Selections | `/client/marketplace`, `/client/selections` |
| Office KPIs & nav | `/office`, `OfficeShell` |
| Catalogue / products | `/admin/products` |
| Approvals → invoice → pay → order | Approvals, invoices, client payments |
| Xero | `docs/SETUP_XERO.md` — one connection **per company** |
| Multi-company | Company switcher, isolation per building company |

## Package / repo names

| Artifact | Name |
|----------|------|
| Frontend | `reypro-frontend` |
| UI tree | `reypro_ui` |
| Original backend zip | `reypro_clean` |
| Auth storage key | `reypro_access` |
