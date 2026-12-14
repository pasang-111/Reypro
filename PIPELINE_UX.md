# ReyPro pipeline UX — Onboarding → Handover

Built for multi-company builders serving high-value clients: the journey should feel as clear as a luxury e‑commerce order tracker, not a construction spreadsheet.

## Major phases (sequential)

1. **Onboarding** — welcome, profile, site intro  
2. **Tender & Contract** — review inclusions, sign, **package lock**  
3. **SOF (External)** — colour groups → browse → submit → office review  
4. **Internal selections** — package-priced marketplace → cart → submit → signature → payment  
5. **Approved documents**  
6. **Commencement letter**  
7. **NOC**  
8. **Active construction** (slab → frame → lock-up → fix → photo packs)  
9. **Practical completion**  
10. **Handover** — keys, manuals, walkthrough, complete  

Windows fold into SOF; SIT is not required in the default journey.

## Sub-phases

Each major phase contains a **checklist** (sub-phases): client actions, staff updates, document uploads, or approvals.  
Progress weights favour selection + construction. Client “My Progress” expands a phase to show its checklist — same mental model as “Order placed → Shipped → Delivered”.

## Bootstrap

```bash
cd backend && python manage.py bootstrap_default_workflow
```

Creates published template **ReyPro Standard Journey**.  
Activating a project contract applies this template when the project has no workflow yet.

## Office

- Workflow Builder: edit/publish templates, add phases & sub-phases, apply to projects  
- Approvals / Selection Studio: SOF + Internal selection lifecycle  
- Stage manager: notes, documents, client-visible updates during construction  

## Client

- **My Progress** — % complete, package badge, expandable steps + sub-checklists, CTAs into marketplace  
- **Wizard on home** — Colours → SOF → Internal → Review  
- Badges: Included (green) · Upgrade (orange +$) · Unavailable (grey)

## Principle

*Configure once (packages, matrix, workflow). Every project then runs the same premium journey with project-specific prices and staff control.*
