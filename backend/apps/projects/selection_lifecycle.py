"""
Selection lifecycle §10.1–10.3

Colour → products → draft cart → submit → office review → client signature →
approved → (upgrade invoice/payment if needed) → procurement → completed.

Pricing always comes from the active contract inclusion package (resolve_selection).
Fully included phases set skip_invoice and jump to ready_to_order after approval.
"""
from __future__ import annotations

from decimal import Decimal
from django.db import transaction
from django.utils import timezone

from apps.projects.models import (
    SelectionCategoryItem,
    SelectionPhaseRun,
    ProjectInvoice,
)
from apps.projects.pricing import variation_breakdown, phase_pricing_mode, active_contract


def get_or_create_run(project, phase: str) -> SelectionPhaseRun:
    phase = (phase or "internal").lower()
    run, _ = SelectionPhaseRun.objects.get_or_create(project=project, phase=phase)
    return run


def _lines(project, phase: str):
    from apps.projects.phase_utils import phase_filter_values
    vals = phase_filter_values(phase) or [phase]
    return SelectionCategoryItem.objects.filter(project=project, phase__in=vals)


def refresh_upgrade_flags(run: SelectionPhaseRun) -> SelectionPhaseRun:
    qs = _lines(run.project, run.phase)
    has_up = False
    for item in qs:
        if (item.price_state or "") == "upgrade" or Decimal(str(item.unit_price or 0)) > 0:
            has_up = True
            break
    # colour lump sums
    bd = variation_breakdown(run.project, run.phase)
    colour_total = Decimal(str(bd.get("colour_total") or 0))
    if colour_total > 0:
        has_up = True
    run.has_upgrades = has_up
    run.skip_invoice = not has_up
    run.save(update_fields=["has_upgrades", "skip_invoice", "updated_at"])
    return run


def on_line_saved(item: SelectionCategoryItem, actor=None, notify: bool = True):
    """Cart add / draft save — keep phase run in draft; notify unless ``notify`` is False
    (one-click add-to-cart is quiet: office is only notified on submit)."""
    from apps.projects.notify import notify_client, notify_staff

    if not item.selection_status or item.selection_status == "draft":
        item.selection_status = "draft"
        item.save(update_fields=["selection_status", "updated_at"])
    run = get_or_create_run(item.project, item.phase or "internal")
    if run.status in ("", "draft", "changes_required"):
        run.status = "draft"
        run.save(update_fields=["status", "updated_at"])
    refresh_upgrade_flags(run)
    if not notify:
        return

    # Notify (lightweight — avoid spam on every qty tweak by only on create path callers)
    try:
        notify_staff(
            item.project,
            title=f"Selection updated: {item.name}",
            body=f"Phase {item.phase or '—'} · status {item.selection_status} · "
                 f"{'upgrade' if item.price_state == 'upgrade' else 'included'}",
            kind="info",
            link="/admin/approvals",
            exclude=actor,
        )
        notify_client(
            item.project,
            item.phase or "internal",
            title="Saved to your selections",
            body=f"{item.name} is in your cart (draft). Submit when ready.",
            kind="info",
        )
    except Exception:
        pass


def submit_phase(project, phase: str, actor=None) -> SelectionPhaseRun:
    from apps.projects.notify import notify_client, notify_staff, emit_stage_event
    from apps.projects.models import ApprovalStage
    from apps.projects.phase_utils import PHASE_TO_STAGE

    if active_contract(project) is None:
        raise ValueError("Available once your contract is signed.")

    run = get_or_create_run(project, phase)
    refresh_upgrade_flags(run)
    qs = _lines(project, phase)
    if not qs.exists():
        raise ValueError("Add at least one product before submitting.")

    with transaction.atomic():
        qs.filter(selection_status__in=["draft", "changes_required"]).update(
            selection_status="submitted"
        )
        run.status = "submitted"
        run.save(update_fields=["status", "updated_at"])

        stage_key = PHASE_TO_STAGE.get(phase) or phase
        stage = project.approval_stages.filter(stage_key=stage_key).first()
        if stage and stage.status not in ("approved", "overridden"):
            stage.status = "submitted"
            stage.submitted_at = timezone.now()
            stage.is_locked = True
            stage.save(update_fields=["status", "submitted_at", "is_locked", "updated_at"])
            try:
                emit_stage_event(project, stage, "submitted", actor=actor)
            except Exception:
                pass

    notify_staff(
        project,
        title=f"Selections submitted — {phase}",
        body="Review colours, models, quantities, locations, totals and consistency.",
        kind="SELECTION_SUBMITTED",
        link="/admin/approvals",
        exclude=actor,
    )
    notify_client(
        project,
        phase,
        title="Selections submitted",
        body="Your office team is reviewing your choices.",
        kind="info",
    )
    return run


def office_request_changes(project, phase: str, notes: str = "", actor=None) -> SelectionPhaseRun:
    from apps.projects.notify import notify_client, notify_staff

    run = get_or_create_run(project, phase)
    with transaction.atomic():
        run.status = "changes_required"
        run.office_notes = notes or run.office_notes
        run.save(update_fields=["status", "office_notes", "updated_at"])
        _lines(project, phase).exclude(selection_status="cancelled").update(
            selection_status="changes_required", is_approved=False
        )
    notify_client(
        project, phase,
        title="Changes required on your selections",
        body=notes or "Please update and resubmit.",
        kind="REAPPROVAL_REQUESTED",
    )
    notify_staff(
        project,
        title=f"Changes requested — {phase}",
        body=notes or "",
        kind="info",
        exclude=actor,
    )
    return run


def office_approve_for_signature(project, phase: str, notes: str = "", actor=None) -> SelectionPhaseRun:
    """After office review: either skip to approved (all included) or await client signature."""
    from apps.projects.notify import notify_client, notify_staff, emit_variation_ready
    from apps.projects.models import VariationOrder

    run = get_or_create_run(project, phase)
    unpriced = list(_lines(project, phase).exclude(selection_status="cancelled")
                    .filter(unit_price__isnull=True).values_list("name", flat=True)[:5])
    if unpriced:
        raise ValueError(f"Set a price first (Admin → Pricing) for: {', '.join(unpriced)}")
    refresh_upgrade_flags(run)

    with transaction.atomic():
        if run.skip_invoice:
            run.status = "approved"
            run.save(update_fields=["status", "updated_at"])
            _lines(project, phase).exclude(selection_status="cancelled").update(
                selection_status="approved",
                is_approved=True,
                approved_at=timezone.now(),
                procurement_status="ready_to_order",
            )
            # Mark lines ready to order without invoice
            _lines(project, phase).filter(selection_status="approved").update(
                selection_status="ready_to_order"
            )
            run.status = "ready_to_order"
            run.save(update_fields=["status", "updated_at"])
        else:
            run.status = "awaiting_signature"
            run.office_notes = notes or run.office_notes
            run.save(update_fields=["status", "office_notes", "updated_at"])
            _lines(project, phase).exclude(selection_status="cancelled").update(
                selection_status="awaiting_signature"
            )
            vo = VariationOrder.objects.create(
                project=project,
                title=f"Upgrade variation — {phase}",
                description=notes or f"Client upgrades for {phase}",
                cost_delta=Decimal(str(variation_breakdown(project, phase).get("total_incl_gst") or 0)),
                status="SENT_TO_CLIENT",
                created_by=actor,
            )
            try:
                emit_variation_ready(project, vo, actor=actor)
            except Exception:
                pass

    if run.skip_invoice:
        notify_client(
            project, phase,
            title="Selections approved — no payment due",
            body="All choices are included in your package. Procurement can proceed.",
            kind="SELECTION_APPROVED",
        )
    else:
        notify_client(
            project, phase,
            title="Please sign your variation",
            body="Office approved your upgrades. Review and sign in the portal.",
            kind="info",
            link="/client/variations",
        )
    notify_staff(
        project,
        title=f"Office decision — {phase}: {run.status}",
        body=notes or "",
        kind="info",
        exclude=actor,
    )
    return run


def client_sign_phase(project, phase: str, typed_name: str, actor=None, ip: str = "") -> SelectionPhaseRun:
    from apps.projects.notify import notify_client, notify_staff
    from apps.projects.pricing import generate_invoice_from_variation

    run = get_or_create_run(project, phase)
    if run.status != "awaiting_signature":
        raise ValueError(f"Phase is not awaiting signature (status={run.status}).")
    if not (typed_name or "").strip():
        raise ValueError("Typed name is required.")

    with transaction.atomic():
        run.client_signed_name = typed_name.strip()
        run.client_signed_at = timezone.now()
        run.status = "approved"
        run.save(update_fields=["client_signed_name", "client_signed_at", "status", "updated_at"])
        _lines(project, phase).exclude(selection_status="cancelled").update(
            selection_status="approved",
            is_approved=True,
            approved_at=timezone.now(),
        )

        inv = None
        invoice_error = ""
        if not run.skip_invoice and run.has_upgrades:
            from apps.projects.invoicing import open_invoice_for_phase
            try:
                # Re-use an invoice already raised for this phase (e.g. by stage approval) — never double-bill.
                inv = open_invoice_for_phase(project, phase)
                if inv is None:
                    with transaction.atomic():
                        inv = generate_invoice_from_variation(project, actor=actor, stage_key=phase)
                elif inv.status == "draft":
                    from apps.projects.invoicing import issue_invoice
                    issue_invoice(inv, actor=actor)
            except Exception as exc:  # noqa: BLE001 — keep signature, flag office loudly
                inv = None
                invoice_error = str(exc)[:300]
            if inv is not None:
                run.invoice = inv
                if inv.status == "paid":
                    run.status = "ready_to_order"
                    _lines(project, phase).filter(is_approved=True).update(
                        selection_status="ready_to_order", procurement_status="ready_to_order")
                else:
                    run.status = "awaiting_payment"
                    _lines(project, phase).filter(is_approved=True).update(selection_status="awaiting_payment")
                run.save(update_fields=["invoice", "status", "updated_at"])
        else:
            _lines(project, phase).filter(is_approved=True).update(
                selection_status="ready_to_order",
                procurement_status="ready_to_order",
            )
            run.status = "ready_to_order"
            run.save(update_fields=["status", "updated_at"])

    if invoice_error:
        notify_staff(
            project,
            title=f"ACTION NEEDED: invoice not created — {phase}",
            body=f"Client signed but the upgrade invoice failed: {invoice_error}. "
                 "Fix the cause, then generate it from Invoices & Payments.",
            kind="warning",
            link="/admin/invoices",
        )
        from apps.projects.models import AuditLog
        AuditLog.objects.create(
            actor=actor if getattr(actor, "is_authenticated", False) else None,
            action="invoice.auto_failed", entity_type="SelectionPhaseRun",
            entity_id=str(run.pk), project=project, reason=invoice_error,
        )

    notify_staff(
        project,
        title=f"Client signed — {phase}",
        body=f"Signed by {typed_name}. Status={run.status}.",
        kind="info",
        link="/admin/invoices" if run.invoice_id else "/admin/approvals",
    )
    notify_client(
        project, phase,
        title="Thank you — selections confirmed",
        body="Your signature was recorded."
             + (" Your upgrade invoice is under Payments." if run.invoice_id
                else " The office will issue your upgrade invoice shortly." if run.has_upgrades and not run.skip_invoice
                else " No payment is required."),
        kind="SELECTION_APPROVED",
    )
    return run


def mark_paid(project, phase: str, partial: bool = False, actor=None) -> SelectionPhaseRun:
    """Legacy shortcut: records the full balance as paid on the phase invoice (if any)."""
    from apps.projects.invoicing import record_payment
    run = get_or_create_run(project, phase)
    inv = run.invoice
    if inv is not None and inv.status in ("pending", "partially_paid") and not partial:
        record_payment(inv, amount=inv.balance_due, method="other",
                       note="Marked paid from selection lifecycle", actor=actor)
        run.refresh_from_db()
        return run
    if inv is not None and not partial:
        raise ValueError(f"Invoice {inv.invoice_number} is {inv.get_status_display()}; record payments on the invoice.")
    if partial:
        raise ValueError("Record part payments with an amount on the invoice (Invoices & Payments).")
    if run.has_upgrades and not run.skip_invoice:
        raise ValueError("This phase has upgrades but no invoice. Generate the invoice first.")
    run.status = "ready_to_order"
    run.save(update_fields=["status", "updated_at"])
    _lines(project, phase).filter(is_approved=True).update(
        selection_status="ready_to_order", procurement_status="ready_to_order")
    return run
