# Selection lifecycle (§10.1–10.3)

Pricing always resolves from the **active contract inclusion package**.

## Happy path
1. Confirm colour group cost (package_priced phases)  
2. Select products → **Add to cart / Save draft** (`selection_status=draft`)  
3. **Submit** → office notified (email + bell)  
4. Office review → Approve for signature **or** Changes required **or** (all included) skip to Ready to order  
5. Client digital signature (if upgrades)  
6. Generate upgrade invoice → Awaiting payment → Paid  
7. Ready to order → Ordered → Delivered → Installed → Completed  

**Fully included** phases set `skip_invoice=true` and never create variation invoices.

## Statuses (independent)
- **Selection:** draft, submitted, changes_required, awaiting_signature, approved, invoiced, awaiting_payment, partially_paid, paid, ready_to_order, ordered, delivered, installed, completed, cancelled  
- **Invoice / payment:** ProjectInvoice.status  
- **Procurement:** line `procurement_status`

## API
`GET/POST /api/office/projects/<id>/selection-lifecycle/`  
Actions: `submit`, `request_changes`, `approve_for_signature`, `client_sign`, `mark_paid`  
Body: `{ "action", "phase", "notes?", "typed_name?" }`

Client stage submit also runs `submit_phase` automatically.
