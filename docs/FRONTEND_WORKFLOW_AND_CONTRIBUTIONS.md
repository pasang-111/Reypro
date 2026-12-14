# ReyPro Frontend Specification
## Workflow + Client Contributions UI
**No Django dependency – pure Next.js / React / TypeScript**

Accent: Champagne gold `#C9A227`  
Stack: Next.js 15 App Router · TypeScript · Tailwind · TanStack Query (or SWR)

---

## 1. Core Principles (Frontend)

- Frontend never contains Django models, serializers, or Python logic.
- All data comes from REST/JSON APIs.
- Pricing is always resolved by the backend. Frontend only displays the resolved result.
- SOF must be completed before Internal is unlocked (frontend route + UI guards + backend enforcement).
- Client can add contributions (text, documents, images) to any phase from Onboarding → Handover.
- Admin sees everything and can moderate.

---

## 2. Key TypeScript Types (Frontend Contract)

```ts
// types/workflow.ts

export type PhaseKey =
  | "onboarding"
  | "tender_contract"
  | "sof_external"
  | "harvey_norman"          // Internal
  | "approved_docs"
  | "commencement_letter"
  | "noc"
  | "active_construction"
  | "practical_completion"
  | "handover";

export type SelectionPhase = "sof" | "internal";

export type PhaseStatus =
  | "pending"
  | "in_progress"
  | "submitted"
  | "under_review"
  | "approved"
  | "revision_requested"
  | "completed"
  | "overridden"
  | "skipped";

export interface ProjectPhase {
  id: number;
  key: PhaseKey;
  label: string;
  status: PhaseStatus;
  sortOrder: number;
  isLocked: boolean;
  pricingMode: "none" | "package_priced";
  progressWeight?: number;
  actualStart?: string | null;
  actualEnd?: string | null;
  subphases: ProjectSubPhase[];
}

export interface ProjectSubPhase {
  id: number;
  key: string;
  label: string;
  sortOrder: number;
  status: string;
  completesVia: "staff_update" | "client_action" | "document" | "approval";
  weight: number;
  completedAt?: string | null;
  isAdHoc?: boolean;          // client or admin created extra item
}

export interface StageUpdate {
  id: number;
  stageKey: PhaseKey;
  title: string;
  body: string;
  isClientVisible: boolean;
  source: "staff" | "client";
  createdByName?: string;
  createdAt: string;
  files?: ContributionFile[];
}

export interface ContributionFile {
  id: number;
  url: string;
  fileType: "image" | "pdf" | "other";
  caption?: string;
  name?: string;
}

export interface ClientContribution {
  id: number;
  phaseKey: PhaseKey;
  subphaseId?: number | null;
  title: string;
  body: string;
  files: ContributionFile[];
  isClientVisible: boolean;
  isAdminHidden: boolean;
  createdAt: string;
  createdByName: string;
}

export interface ProjectProgress {
  percent: number;
  currentPhaseKey: PhaseKey;
  packageCode: "essential" | "luxury" | "premium" | null;
  packageLabel: string;
  phases: ProjectPhase[];
  // resolved by backend
  colourSelections: ColourSelection[];
  sofStatus: string;
  internalStatus: string;
  canAccessInternal: boolean;   // true only after SOF submitted/approved
}

export interface ColourSelection {
  groupKey: string;
  groupLabel: string;
  finishId: number;
  finishName: string;
  swatch?: string;
  lumpSumIncGst: number | null;   // null = Included
  isConfirmed: boolean;
}

export interface ResolvedPrice {
  state: "included" | "upgrade" | "unavailable";
  unitPriceIncGst: number | null;
  colourLumpSum?: number | null;
  message?: string;
  source: string;
}
```

---

## 3. Route Structure (App Router)

```
/app
├── (client)
│   ├── page.tsx                        → My Build / Wizard home
│   ├── progress/page.tsx               → Full expandable journey
│   ├── colours/page.tsx
│   ├── selections/
│   │   ├── sof/page.tsx                → SOF marketplace + cart
│   │   └── internal/page.tsx           → Internal (guarded)
│   ├── contributions/
│   │   └── [phaseKey]/page.tsx        → Add / view contributions for a phase
│   ├── documents/page.tsx
│   ├── payments/page.tsx
│   └── layout.tsx                      → ClientShell
│
├── (admin)                             → Office / Executive
│   ├── page.tsx                        → Command Centre
│   ├── projects/[id]/
│   │   ├── page.tsx                    → Project overview + stages
│   │   ├── selections/page.tsx         → Approval workspace
│   │   ├── contributions/page.tsx      → Moderate client contributions
│   │   └── stages/[stageKey]/page.tsx
│   ├── catalogue/...
│   ├── packages/...
│   ├── colours/...
│   └── layout.tsx                      → OfficeShell
```

---

## 4. Client UI Flows

### 4.1 My Progress (Primary Client Screen)
- Vertical timeline or accordion of the 10 major phases.
- Current phase highlighted with champagne gold.
- Each phase expands to show:
  - Official sub-phases (checklist)
  - Staff stage updates that are `isClientVisible`
  - **Client’s own contributions** + any admin-promoted ones
  - Clear CTA buttons (“Continue SOF Selections”, “Add Note / Photo”, etc.)
- Locked phases show a subtle lock + reason (“Complete SOF first”).

### 4.2 Adding a Contribution (Client)
Anywhere in a phase the client sees a persistent elegant button:

**+ Add Note, Document or Photo**

Opens a beautiful bottom sheet / modal:
- Title (optional)
- Rich text / plain note
- Multi-file upload (images + PDFs) with preview
- Optional “Related to” sub-phase selector
- Submit → optimistic update → appears instantly in the phase under “Your contributions”

### 4.3 SOF → Internal Guard
```tsx
// Example guard in internal page
const { data: progress } = useProjectProgress(projectId);

if (!progress?.canAccessInternal) {
  return (
    <LockedState
      title="Internal Selections"
      message="Please complete and submit your SOF selections first."
      cta={{ label: "Go to SOF Selections", href: "/client/selections/sof" }}
    />
  );
}
```

### 4.4 Selection Cards
- Large product image
- Name + brand
- Finish swatches (filtered to confirmed colour)
- Badge: Included (green) / Upgrade +$X (orange) / Unavailable (grey)
- Never show other packages’ prices or supplier costs

---

## 5. Admin / Office UI Flows

### 5.1 Command Centre
Dashboard cards (all clickable):
- Waiting for approval
- Awaiting signature
- Overdue selections
- Unpaid invoices
- **Client contributions needing review** (new)
- Active projects, etc.

### 5.2 Project Stage Manager
Split view or contextual right panel:
- Left: phase list with status pills
- Right: selected phase content
  - Official updates
  - Client contributions (clearly labelled)
  - Documents
  - Actions: Approve / Request Changes / Add Update / Toggle Visibility / Hide Contribution

### 5.3 Moderating Client Contributions
- Toggle `isAdminHidden`
- Reply with a staff StageUpdate
- “Promote to official update” action
- Always show source badge: “Client” vs “Office”

### 5.4 Preview as Client
Global toggle in OfficeShell. When active, every price, document and update respects exact client visibility rules.

---

## 6. API Endpoints the Frontend Expects (JSON only)

```
# Progress & Workflow
GET    /api/client/projects/:id/progress/
GET    /api/client/projects/:id/phases/
GET    /api/office/projects/:id/workflow/

# Contributions (client)
POST   /api/client/projects/:id/contributions/
GET    /api/client/projects/:id/contributions/?phase_key=...
DELETE /api/client/projects/:id/contributions/:contribId/

# Contributions (admin moderation)
GET    /api/office/projects/:id/contributions/
PATCH  /api/office/projects/:id/contributions/:id/   # { is_admin_hidden, ... }

# Stage updates (existing + source field)
GET    /api/client/projects/:id/stages/:stageKey/
POST   /api/office/projects/:id/stages/:stageKey/updates/

# Selections
GET/POST /api/client/projects/:id/selections/sof/
GET/POST /api/client/projects/:id/selections/internal/
POST     /api/office/projects/:id/selection-lifecycle/   # actions

# Pricing never calculated on frontend – always from backend resolve
```

All responses are clean JSON. No Django-specific fields (`_id`, `pk`, etc. beyond normal `id`).

---

## 7. Component Hierarchy (Suggested)

```
ClientShell
├── ProgressTimeline
│   └── PhaseAccordion
│       ├── SubPhaseChecklist
│       ├── StageUpdatesList
│       ├── ClientContributionsList
│       └── AddContributionButton → ContributionComposer
├── ColourStudio
├── SelectionMarketplace (SOF | Internal)
│   ├── ProductGrid
│   ├── ProductCard
│   ├── CartDrawer
│   └── SelectionSummary
└── PaymentsSummary

OfficeShell
├── CommandCentre
├── ProjectWorkspace
│   ├── PhaseNavigator
│   ├── ApprovalPanel
│   ├── ContributionModerationPanel
│   └── StageManager
└── Catalogue / Packages / ColourAdmin
```

---

## 8. Visual Language

- Background: premium off-white / charcoal
- Accent: `#C9A227`
- Included → soft green
- Upgrade → warm orange + price
- Unavailable → muted grey
- Client contribution cards: subtle left border or badge “You added”
- Staff updates: neutral with optional gold accent when important
- Generous whitespace, large product imagery, refined typography
- Mobile-first but desktop is the primary executive experience

---

## 9. State Management Notes

- Use TanStack Query (or SWR) for all server state.
- Optimistic updates for contribution creation and visibility toggles.
- `canAccessInternal` comes from the progress endpoint – never hardcode phase order in multiple places.
- Keep a single `useProjectProgress(projectId)` hook that both Client and Admin UIs can consume (Admin version includes extra fields).

---

## 10. Implementation Order (Frontend)

1. Types + API client layer
2. ProgressTimeline + PhaseAccordion
3. ContributionComposer + ClientContributionsList
4. SOF marketplace + cart
5. Internal marketplace with guard
6. Admin Command Centre + Stage Manager
7. Contribution moderation panel
8. Preview-as-Client mode

---

This document is the single source of truth for the frontend team.  
It contains zero Django / Python code and depends only on clean JSON contracts from the backend.
