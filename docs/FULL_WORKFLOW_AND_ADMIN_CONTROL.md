# ReyPro / ReyCorp Selection Studio
## Full Workflow, Pricing Ownership & Admin Executive Control
**Updated: December 2026**

Tagline: *Your Home. Your Style. Your Choice.*  
Accent: Champagne gold `#C9A227`

This document is the single source of truth for the complete client journey from Onboarding to Handover, the strict selection order, contract-owned pricing, and the full power of the Office Admin (real-estate executive level).

---

## 1. Absolute Rules

1. **All pricing is owned by the active Tender & Contract**  
   - No active `ProjectContract` → nothing is priced or selectable.  
   - Inclusion Package on the contract + `PackageAvailability` + `ProjectContractException` = the only prices a client ever sees.  
   - Approved prices are snapshotted and never change when the catalogue is updated later.

2. **SOF Selection is mandatory before Internal Selection**  
   - Client cannot enter the Internal marketplace until SOF has been submitted.  
   - Sequential workflow gating enforces this.

3. **Admin owns all content and stage data**  
   - Admin can add, edit, reorder or remove any sub-phase, document, text note or image from Onboarding all the way to Handover for any individual client/project.  
   - Client **cannot** freely upload images, documents or arbitrary content.  
   - Client uploads are only possible through controlled, permission-gated flows (e.g. specific selection comments or a rare “request permission” path that still requires Admin approval before anything becomes visible).

4. **Client visibility is always explicit**  
   - Every `StageUpdate`, `ProjectDocument` and sub-phase item has an `is_client_visible` (or equivalent) flag.  
   - Default for staff notes is **not visible**. Admin decides what the client sees.

---

## 2. Major Phases (Sequential)

| # | Stage Key                  | Label                     | Typical Owner      | Pricing Mode      |
|---|----------------------------|---------------------------|--------------------|-------------------|
| 1 | onboarding                 | Onboarding                | Admin + Client     | none              |
| 2 | tender_contract            | Tender & Contract         | Admin + Client     | none (locks package) |
| 3 | sof_external               | SOF (External)            | Client → Admin     | none (specification) |
| 4 | harvey_norman              | Internal Selections       | Client → Admin     | package_priced    |
| 5 | approved_docs              | Approved Documents        | Admin              | none              |
| 6 | commencement_letter        | Commencement Letter       | Admin              | none              |
| 7 | noc                        | Notice of Commencement    | Admin              | none              |
| 8 | active_construction        | Active Construction       | Admin + Supervisor | none              |
| 9 | practical_completion       | Practical Completion      | Admin              | none              |
|10 | handover                   | Handover                  | Admin + Client     | none              |

Windows fold into SOF. SIT is not required in the default journey.

Each major phase can contain **any number of Admin-defined sub-phases**.

---

## 3. Sub-Phases – Full Admin Freedom

Admin can, at any time, for any project:

- Add a new sub-phase under any major stage
- Give it a label, sort order, weight and completion method
- Attach documents, images, PDFs, text notes
- Mark each item individually as client-visible or internal-only
- Reorder, rename, complete, re-open or delete sub-phases
- Use sub-phases for:
  - Extra documents (council approvals, engineering certificates, custom schedules…)
  - Photo packs / progress images
  - Client instructions or welcome messages
  - Checklists that are unique to that client
  - Any other content required by the executive team

**Client cannot create sub-phases or upload free-form images/documents.**  
Any client-submitted file goes into a holding area and requires explicit Admin permission + visibility decision before the client (or anyone else) can see it in the journey.

Technical models that support this:
- `ProjectPhase` + `ProjectSubPhase`
- `StageUpdate` (title + body + `is_client_visible`)
- `ProjectDocument` (file + category + `stage_key` + `is_client_visible` + uploaded_by)

---

## 4. Complete Client Journey (POV)

### 4.1 Onboarding
- Secure login → calm branded dashboard.
- Sees company, site address, package badge (Pending until contract), overall progress.
- Completes profile.
- Views “Your Journey” roadmap.
- Receives any welcome documents or images that Admin has marked visible.

### 4.2 Tender & Contract
- Reviews inclusions and package summary.
- Digitally signs / accepts.
- Package is now locked. All future prices come from this contract.

### 4.3 Colour Selection (for configured groups)
- Chooses finish (swatches only show own package pricing).
- Confirms one-time lump-sum if required.
- Colour is locked across the home. Banner shows confirmed colour + cost.

### 4.4 SOF Selection (External) – REQUIRED FIRST
- Enters SOF marketplace only.
- Selects products (including windows). Green = Included, Orange = Upgrade, Grey = Unavailable.
- Can save draft, replace, leave comments.
- Submit → status becomes “Under Review”.
- Internal marketplace stays locked until SOF is submitted.

### 4.5 Internal Selection (Package-Priced)
- Unlocked only after SOF submission.
- Same marketplace experience, now for Internal items.
- Live total = colour lump-sum (already confirmed) + model upgrades × qty.
- Submit → Office review → digital signature (if upgrades exist) → Approved.

### 4.6 Payment Status
- Sees clear summary: Approved upgrades / Paid / Outstanding.
- Downloads invoice PDF.
- Pays by agreed method. Portal only tracks status.
- Xero reconciliation later updates the balance automatically.
- Fully included phases skip invoice entirely.

### 4.7 Approved Documents → Commencement → NOC → Construction → PC → Handover
- Receives only documents, photos and stage notes that Admin has explicitly marked client-visible.
- “My Progress” expands each phase into a clean checklist of sub-phases.
- Never sees internal notes, draft work or unapproved content.
- At Handover: keys, manuals, full archive of approved selections and financial records.

---

## 5. Complete Admin / Office Journey (Executive POV)

Admin operates a **Command Centre** that feels like a private-client platform.

### Daily Control Surface
- Dashboard cards (Active projects, Waiting for approval, Awaiting signature, Overdue, Unpaid invoices, Outstanding payments, etc.).
- Global project search + company switcher.
- Click any project → contextual panel with current bottleneck highlighted.

### Full Powers
1. **Catalogue & Pricing (global)**  
   Categories, products, variants, colour groups/finishes, inclusion packages, price matrix, suppliers.

2. **Contract & Package (per project)**  
   Activate contract, assign package, add project-specific price exceptions.

3. **Workflow & Sub-Phases (per project)**  
   - Apply or customise template.  
   - Add / edit / reorder any sub-phase under any major stage.  
   - Attach unlimited documents, images and text notes.  
   - Control `is_client_visible` on every single item.  
   - Advance, re-open, override or skip phases (full audit).

4. **Selection Lifecycle**  
   Review SOF then Internal.  
   Approve / Request changes / Reject.  
   Force signature flow or skip invoice when everything is included.

5. **Documents & Stage Content**  
   Upload any file, tag it to a stage or sub-phase, decide visibility.  
   Post multiple `StageUpdate` notes per stage (each with its own visibility flag).

6. **Finance & Procurement**  
   Invoices (colour line + model lines separate), payment status, Xero sync status, Purchase Orders.

7. **Visibility & Permissions**  
   Client can never publish content without Admin approval.  
   Supervisor can confirm installation and add site photos, but cannot change approved selections or prices.

---

## 6. Pricing Engine Summary (Contract-Owned)

```
Precedence (highest → lowest):
1. ProjectContractException (project-specific override)
2. PackageAvailability for (package + product/variant + colour)
3. UNAVAILABLE (fail-closed – never falls back)
```

- SOF pricing_mode = `"none"`  
- Internal pricing_mode = `"package_priced"`  
- Colour lump-sum charged once per group.  
- Model upgrades are quantity-based and separate.  
- All client-facing prices are GST-inclusive.  
- Approved records are immutable snapshots.

Key resolver: `apps.projects.pricing.resolve_selection(...)`

---

## 7. Status Machines (Independent)

**Selection status**  
draft → submitted → changes_required → awaiting_signature → approved → invoiced → awaiting_payment → partially_paid → paid → ready_to_order → ordered → delivered → installed → completed / cancelled

**Workflow phase status**  
pending → in_progress → submitted → under_review → approved / revision_requested / completed / overridden / skipped

**Document / StageUpdate**  
Simply exist with `is_client_visible` true/false. No complex status needed.

Sequential gating automatically locks later phases and unlocks the next only when the current phase reaches an approved/completed/overridden state.

---

## 8. Client vs Admin Content Permissions

| Action                              | Client                          | Admin / Office                  | Supervisor                     |
|-------------------------------------|---------------------------------|---------------------------------|--------------------------------|
| Add free-form images / documents    | No (requires permission)        | Yes, any time                   | Limited (site photos only)     |
| Create / edit sub-phases            | No                              | Yes                             | No                             |
| Mark content client-visible         | No                              | Yes                             | No                             |
| Post stage notes                    | No                              | Yes                             | Limited                        |
| Change approved selections / prices | No                              | Only via formal variation       | No                             |
| Confirm delivery / installation     | No                              | Yes                             | Yes                            |

Any client-uploaded file is held in a pending state until an Admin explicitly approves it and sets visibility.

---

## 9. Technical Anchors (Existing Codebase)

- Stages & order → `ProjectStage`, `STAGE_ORDER`
- Selection phases → `SelectionPhase` (sof → internal)
- Contract & package → `ProjectContract`, `InclusionPackage`, `PackageAvailability`, `ProjectContractException`
- Pricing → `apps.projects.pricing` (single resolver, fail-closed)
- Workflow → `WorkflowTemplate`, `ProjectWorkflow`, `ProjectPhase`, `ProjectSubPhase`, `WorkflowEvent`
- Content → `StageUpdate` (is_client_visible), `ProjectDocument` (is_client_visible, stage_key)
- Lifecycle → `selection_lifecycle.py` + `SelectionPhaseRun`
- Office APIs → `/api/office/...` and supervisor routes

---

## 10. Design Principles (Luxury Standard)

- Premium white / deep charcoal + champagne gold accent.
- Client marketplace feels like a high-end home-furnishing site.
- Admin portal is calm, powerful and zero-confusion (Command Centre pattern).
- Progressive disclosure, smart defaults, contextual panels, “Preview as Client” toggle.
- Never show the client internal notes, supplier costs, other packages’ prices or unapproved content.
- Every action that affects money or visibility is audited.

---

**This is the complete, updated operating specification.**  
Admin has full executive control over pricing data, every stage, every sub-phase, every document, every image and every text note from Onboarding to Handover.  
Client experiences a clean, permissioned, luxurious journey and cannot publish content without Admin approval.

End of document.
