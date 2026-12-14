# ReyPro / ReyCorp Selection Studio
## Full Workflow, Pricing Ownership & Admin Executive Spec
**Updated: December 2026**

Tagline: *Your Home. Your Style. Your Choice.*  
Accent: Champagne gold `#C9A227`

---

## 1. Non-Negotiable Rules

1. **All pricing is owned by the active Tender & Contract.**  
   No active `ProjectContract` → nothing is priced or selectable.  
   Source of truth = Inclusion Package on the contract + `PackageAvailability` + any `ProjectContractException`.

2. **SOF selection is required first.**  
   Internal (package-priced) marketplace is locked until SOF is submitted.

3. **Sequential workflow with gating.**  
   Later phases stay locked until the current phase reaches approved / completed / overridden.

4. **Client can contribute content at any stage.**  
   Clients may add custom sub-phases containing text notes, documents and images from Onboarding through Handover. Admin retains full visibility and moderation control.

5. **Payment status only.**  
   Portal tracks payment status. Xero is the accounting source of truth and syncs reconciled payments later. No card gateway storage.

6. **Luxury + zero confusion.**  
   Both Client and Admin interfaces must feel like a private high-net-worth platform.

---

## 2. Major Phases (Sequential Order)

| # | Phase Key                  | Label                     | Pricing Mode     | Notes |
|---|----------------------------|---------------------------|------------------|-------|
| 1 | `onboarding`               | Onboarding                | none             | Profile, welcome |
| 2 | `tender_contract`          | Tender & Contract         | none             | Package lock happens here |
| 3 | `sof_external`             | SOF (External)            | none             | **Required first**. Includes windows |
| 4 | `harvey_norman`            | Internal Selections       | package_priced   | Unlocked only after SOF submit |
| 5 | `approved_docs`            | Approved Documents        | none             | |
| 6 | `commencement_letter`      | Commencement Letter       | none             | |
| 7 | `noc`                      | NOC                       | none             | |
| 8 | `active_construction`      | Active Construction       | none             | Sub-phases: slab → frame → lock-up → fix etc. |
| 9 | `practical_completion`     | Practical Completion      | none             | |
|10 | `handover`                 | Handover                  | none             | Keys, manuals, archive |

Windows fold into SOF. SIT is not required in the default journey.

---

## 3. Full Workflow – Client POV & Admin POV

### 3.1 Onboarding
**Client**
- Secure login → calm branded dashboard.
- Completes profile and preferences.
- Can already add personal notes, reference images or documents (e.g. inspiration photos, existing finishes).

**Admin**
- Creates project, links client + brand.
- Assigns supervisors/coordinators.
- System applies published workflow template.

### 3.2 Tender & Contract (Pricing Foundation)
**Client**
- Reviews inclusions and package summary.
- Digitally signs / accepts.
- Package badge becomes visible.

**Admin**
- Uploads/links contract.
- Creates and **activates** `ProjectContract` → sets `InclusionPackage`.
- Adds any project-specific price exceptions (`ProjectContractException`).
- This single action unlocks all future pricing for the project.

### 3.3 Colour Selection
**Client**
- Chooses finishes for configured groups (Tapware, Door Hardware, etc.).
- Sees only own package pricing (Included or one-time lump-sum).
- Confirms colour upgrade. Colour locked home-wide.
- Can attach reference images or notes to the colour decision.

**Admin**
- Monitors outstanding colours.
- Grants rare mixing exceptions (fully audited).

### 3.4 SOF Selection (External) — REQUIRED FIRST
**Client**
- Enters SOF marketplace only.
- Selects products (windows included). Colour consistency enforced.
- Saves draft, replaces, comments, attaches supporting images/documents.
- Submits SOF.
- Internal marketplace remains locked.

**Admin**
- Notified instantly.
- Reviews in focused executive panel: products, qty, locations, consistency, client notes/images.
- Approve / Request Changes / Override (with reason + audit).
- Can add client-visible stage updates or private internal notes.

### 3.5 Internal Selection (Package-Priced)
**Client**
- Unlocked only after SOF is submitted.
- Full marketplace experience. Live total = colour lump-sum + model upgrades × qty.
- Same draft / comment / image capabilities.
- Submit → digital signature (if upgrades exist) → payment status tracking.

**Admin**
- Same powerful review surface.
- On approval + signature → system generates variation invoice with **separate lines** for colour lump-sum and each model upgrade.
- Fully included phases set `skip_invoice=true` and jump to Ready to Order.

### 3.6 Payment Status
**Client**
- Clear summary: Approved upgrades / Paid / Outstanding.
- View & download invoice PDF. Payment history.

**Admin**
- Monitors status. Xero reconciliation (or manual status) moves items to Ready to Order.
- Authorised payment exceptions recorded with audit.

### 3.7 Procurement → Construction → Handover
**Client**
- Sees only content marked client-visible.
- “My Progress” expands every major phase into a checklist of sub-phases.
- Can continue adding personal sub-phases (notes, documents, images) at any point until handover is complete.
- Final archive remains available forever.

**Admin (Executive)**
- Full Stage Manager control:
  - Advance / re-open / override any phase
  - Post updates with independent `is_client_visible` flag
  - Upload documents tagged to any stage
  - Moderate or hide client-contributed content if required
  - Generate POs from approved lines (correct colour + SKU)
  - Complete Practical Completion and Handover

---

## 4. Client-Contributed Sub-Phases & Content (New Capability)

Clients may add **custom sub-phases** or content items to any major phase from Onboarding to Handover.

### What a client can add
- Text notes / comments
- Documents (PDF, images, etc.)
- Photo / image uploads
- Optional title + description
- Optional link to a specific location/room

### Rules
- Client-contributed items are clearly marked as “Client contribution”.
- Admin sees everything by default.
- Admin can:
  - Mark any client item as client-visible or hide it
  - Add internal-only responses
  - Archive or soft-delete inappropriate content
  - Convert a client contribution into an official stage update or document
- Client contributions do **not** automatically advance workflow progress (unless admin explicitly completes a related sub-phase).
- All contributions are fully audited.

### Data Model Support (Recommended Extension)

```python
class ClientContribution(models.Model):
    """Client-authored content attached to any project phase or sub-phase."""
    project = models.ForeignKey(ReyproProject, on_delete=models.CASCADE, related_name="client_contributions")
    phase_key = models.CharField(max_length=40, db_index=True)          # one of ProjectStage
    subphase = models.ForeignKey("ProjectSubPhase", null=True, blank=True, on_delete=models.SET_NULL)
    
    title = models.CharField(max_length=255, blank=True, default="")
    body = models.TextField(blank=True, default="")                     # text note
    # files via related ClientContributionFile or reuse ProjectDocument with source="client"
    
    is_client_visible = models.BooleanField(default=True)               # client always sees own items
    is_admin_hidden = models.BooleanField(default=False)                # admin can hide from client view
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

class ClientContributionFile(models.Model):
    contribution = models.ForeignKey(ClientContribution, related_name="files", on_delete=models.CASCADE)
    file = models.FileField(upload_to="client_contributions/%Y/%m/")
    file_type = models.CharField(max_length=20)  # image, pdf, other
    caption = models.CharField(max_length=255, blank=True, default="")
```

Alternatively, extend existing `StageUpdate` and `ProjectDocument` with:
- `source` = `"staff"` | `"client"`
- `is_admin_hidden` flag
- Allow clients to create records where `source="client"`.

`ProjectSubPhase` already supports `is_ad_hoc` and can be created dynamically per project for client-requested extra checklist items (admin or client-initiated, admin-approved).

---

## 5. Pricing Engine Summary

**Single resolver – contract-owned – fail-closed**

Precedence (highest first):
1. Active `ProjectContractException` (project-specific override)
2. `PackageAvailability` for (package + product/variant + colour)
3. UNAVAILABLE (never falls back)

- Client prices are always GST-inclusive.
- Colour lump-sum charged **once** per applicable group.
- Model upgrades are quantity-based and separate lines.
- Approved prices are snapshotted; later catalogue changes do not affect them.
- SOF = `"none"` pricing mode.  
  Internal = `"package_priced"`.

Key functions (`pricing.py`):
- `active_contract(project)`
- `project_package(project)`
- `resolve_selection(...)`
- `phase_pricing_mode(project, phase)`
- `variation_breakdown(project)`

---

## 6. Admin as Real-Estate Executive – Full Control Surface

| Domain                    | Admin Capabilities |
|---------------------------|--------------------|
| Catalogue                 | Categories (nested), Products, Variants, Images, SKUs, Supplier costs (hidden from client) |
| Colour & Finish           | Groups, Finishes, Swatches, Consistency rules, Lump-sums per package, Mixing exceptions |
| Packages & Matrix         | Essential / Luxury / Premium + full PackageAvailability matrix + bulk import |
| Contracts                 | Activate, set package, project-specific exceptions |
| Workflow                  | Templates, Phase & Sub-phase definitions, pricing_mode, sequential gating, ad-hoc sub-phases |
| Per-Project               | Rooms/quantities/mandatory items, deadlines, client contributions moderation |
| Approvals & Lifecycle     | Full per-phase control (SOF & Internal independently) |
| Documents & Updates       | Upload, tag to stage, set client-visible flag, moderate client contributions |
| Finance                   | Invoices (colour + model lines), payment status, Xero status, credit notes |
| Procurement               | PO generation & tracking with correct colour/SKU |
| Visibility & Audit        | Everything audited. Client sees only curated content |

**Command Centre Dashboard cards** (clickable into filtered lists):
- Active projects
- Selections in progress
- Outstanding colour selections
- Waiting for approval
- Awaiting signature
- Overdue selections
- Unpaid invoices / Outstanding payments
- Pending purchase orders
- Client contributions needing review (new)

---

## 7. Status Machines (Independent)

**Selection status**  
`draft → submitted → changes_required → awaiting_signature → approved → invoiced → awaiting_payment → partially_paid → paid → ready_to_order → ordered → delivered → installed → completed / cancelled`

**Workflow phase status**  
`pending → in_progress → submitted → under_review → approved / revision_requested / completed / overridden / skipped`

**Invoice / Payment / Procurement** statuses are independent.

Sequential gating automatically locks later phases and unlocks the next only on approved / completed / overridden.

---

## 8. UI / Experience Principles

- Premium white / deep charcoal + Champagne gold accent.
- Client marketplace feels like a high-end home furnishing site.
- Admin portal is calm, powerful, zero-confusion (Command Centre + contextual panels).
- “Preview as Client” toggle available to admin on every relevant screen.
- Progressive disclosure, smart defaults, bulk actions, keyboard support.
- Clear visual language: Green = Included, Orange = Upgrade, Grey = Unavailable.
- Client contributions appear in a distinct but elegant style so both parties instantly know the source.

---

## 9. Implementation Notes for Developers

- Existing models already support most of the journey (`ProjectPhase`, `ProjectSubPhase`, `StageUpdate`, `ProjectDocument`, `SelectionPhaseRun`, etc.).
- Extend or add `ClientContribution` (or `source` field on existing models) for client-authored content.
- Enforce SOF → Internal unlock in both backend (`phase_utils` / workflow engine) and frontend route guards.
- All price resolution must go through `pricing.resolve_selection` — never trust client-sent prices.
- Every status change, exception, visibility toggle and contribution creates an `AuditLog` / `WorkflowEvent` entry.
- Bootstrap command: `python manage.py bootstrap_default_workflow`

---

## 10. Principle

> Configure once (packages, matrix, colours, workflow template).  
> Every project then runs the same premium, sequential journey with project-specific prices, full admin executive control, and the ability for the client to contribute documents, text and images at every stage from Onboarding to Handover.

---

*This document supersedes previous pipeline and selection notes where they conflict. All example prices in the original PDF remain illustrative only.*
