# Brand workflows, notifications, marketplace inclusions

## Brand → workflow
- `WorkflowTemplate.brand` scopes a template to one company.
- `resolve_template_for_project()` prefers brand default → brand any → global default.
- Activating a **ProjectContract** applies that template when the project has no workflow yet.
- Phases + **sub-phases** (document_upload, photo packs, inspections) model post-Internal construction detail.

## Marketplace ↔ contract
- Client catalogue requires an **active contract**.
- `PackageAvailability` for the contract’s inclusion package drives Included / Upgrade / Unavailable.
- Colours and products resolve through the same package matrix.

## Notifications (admin + client)
| Channel | Mechanism |
|---------|-----------|
| In-app bell | `Notification` rows via `apps.projects.notify` |
| Email | `apps.core.email_utils` (SMTP or console backend) |

Events covered:
- Stage submit / approve / revision requested
- Data-driven phase transitions
- Contract activation (inclusions unlocked)
- Variation ready to sign
- Document upload (client-visible docs email the client)

Configure production SMTP with `EMAIL_HOST`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DEFAULT_FROM_EMAIL`, optional `PUBLIC_APP_ORIGIN` for CTA links.
