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
from apps.projects.pricing import variation_breakdown, phase_pricing_mode, active_contract, with_pricing_memo


def get_or_create_run(project, phase: str) -> SelectionPhaseRun:
    phase = (phase or "internal").lower()
    run, _ = SelectionPhaseRun.objects.get_or_create(project=project, phase=phase)
    return run


def _lines(project, phase: str):
    from apps.projects.phase_utils import phase_filter_values
    vals = phase_filter_values(phase) or [phase]
    return SelectionCategoryItem.objects.filter(project=project, phase__in=vals)


def refresh_upgrade_flags(run: SelectionPhaseRun) -> SelectionPhaseRun:
    before = (run.has_upgrades, run.skip_invoice)
    qs = _lines(run.project, run.phase).exclude(selection_status="cancelled")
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
    if (run.has_upgrades, run.skip_invoice) != before:  # reading a screen should not write
        run.save(update_fields=["has_upgrades", "skip_invoice", "updated_at"])
    return run


def on_line_saved(item: SelectionCategoryItem, actor=None):
    """Draft saved. Quiet on purpose: nobody is notified until the client submits."""
    if not item.selection_status:
        item.selection_status = "draft"
        item.save(update_fields=["selection_status", "updated_at"])
    run = get_or_create_run(item.project, item.phase or "internal")
    if run.status in ("", "changes_required"):
        run.status = "draft"
        run.save(update_fields=["status", "updated_at"])
    refresh_upgrade_flags(run)


def submit_phase(project, phase: str, actor=None, send_email: bool = True) -> SelectionPhaseRun:
    from apps.projects.notify import notify_client, notify_staff
    from apps.projects.phase_utils import PHASE_TO_STAGE

    if active_contract(project) is None:
        raise ValueError("Available once your contract is signed.")

    run = get_or_create_run(project, phase)
    with transaction.atomic():
        run = SelectionPhaseRun.objects.select_for_update().get(pk=run.pk)  # double-click safe
        qs = _lines(project, phase).exclude(selection_status="cancelled")
        if not qs.exists():
            raise ValueError("Add at least one product before submitting.")
        pending = qs.filter(selection_status__in=["draft", "changes_required"], is_approved=False)
        if not pending.exists():
            raise ValueError("Nothing new to submit: these choices are already with the office.")
        pending.update(selection_status="submitted")
        refresh_upgrade_flags(run)
        run.status = "submitted"
        run.save(update_fields=["status", "updated_at"])

        stage_key = PHASE_TO_STAGE.get(phase) or phase
        stage = project.approval_stages.filter(stage_key=stage_key).first()
        if stage and stage.status not in ("approved", "overridden"):
            stage.status = "submitted"
            stage.submitted_at = timezone.now()
            stage.is_locked = True
            stage.save(update_fields=["status", "submitted_at", "is_locked", "updated_at"])

        notify_staff(
            project,
            title=f"Selections submitted — {phase}",
            body="Review colours, models, quantities, locations and totals.",
            kind="SELECTION_SUBMITTED",
            link="/admin/approvals",
            exclude=actor,
        )
        notify_client(
            project, phase, title="Selections submitted",
            body="Your office team is reviewing your choices.", kind="info",
        )
        if send_email:
            from apps.core import email_utils
            transaction.on_commit(
                lambda: email_utils.notify_selections_submitted(project, [phase], actor=actor))
    return run


def _mark_stage_approved(project, phase: str, actor=None):
    """Keep the journey stage in step, so the next phase unlocks."""
    from apps.projects.phase_utils import PHASE_TO_STAGE

    stage = project.approval_stages.filter(stage_key=PHASE_TO_STAGE.get(phase) or phase).first()
    if stage and stage.status not in ("approved", "overridden"):
        stage.status = "approved"
        stage.reviewed_at = timezone.now()
        stage.reviewed_by = actor if getattr(actor, "is_authenticated", False) else None
        stage.is_locked = True
        stage.lock_override = ""
        stage.save()
        project.recompute_progress_from_stages(save=True)


def sync_run_after_stage_approval(project, phase: str, invoice=None):
    """The Approvals screen approves the stage; bring the lines and the phase run with it."""
    run = get_or_create_run(project, phase)
    refresh_upgrade_flags(run)
    lines = _lines(project, phase).filter(is_approved=True).exclude(selection_status="cancelled")
    open_lines = lines.filter(selection_status__in=["draft", "submitted", "changes_required", "awaiting_signature"])
    if invoice is not None:
        run.invoice = invoice
        run.status = "awaiting_payment"
        open_lines.update(selection_status="awaiting_payment")
    elif run.skip_invoice:
        run.status = "ready_to_order"
        open_lines.update(selection_status="ready_to_order", procurement_status="ready_to_order")
    else:
        run.status = "approved"
        open_lines.update(selection_status="approved")
    run.save(update_fields=["invoice", "status", "updated_at"])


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
    waiting = list(_lines(project, phase).filter(selection_status="submitted", is_approved=False)
                   .values_list("id", flat=True))
    if not waiting:
        raise ValueError("Nothing is waiting for review on this phase.")
    pending = SelectionCategoryItem.objects.filter(id__in=waiting)

    with transaction.atomic():
        if run.skip_invoice:
            pending.update(
                selection_status="ready_to_order",
                is_approved=True,
                approved_at=timezone.now(),
                procurement_status="ready_to_order",
            )
            run.status = "ready_to_order"
            run.save(update_fields=["status", "updated_at"])
            _mark_stage_approved(project, phase, actor)
        else:
            run.status = "awaiting_signature"
            run.office_notes = notes or run.office_notes
            run.save(update_fields=["status", "office_notes", "updated_at"])
            pending.update(selection_status="awaiting_signature")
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
        run = SelectionPhaseRun.objects.select_for_update().get(pk=run.pk)
        if run.status != "awaiting_signature":
            raise ValueError("This phase has already been signed.")
        run.client_signed_name = typed_name.strip()
        run.client_signed_at = timezone.now()
        run.status = "approved"
        run.save(update_fields=["client_signed_name", "client_signed_at", "status", "updated_at"])
        _lines(project, phase).filter(selection_status="awaiting_signature").update(
            selection_status="approved",
            is_approved=True,
            approved_at=timezone.now(),
        )
        _mark_stage_approved(project, phase, actor)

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
                elif Decimal(str(variation_breakdown(project, phase).get("model_total") or 0)) > inv.model_upgrades_total:
                    invoice_error = (f"Upgrades changed after {inv.invoice_number} was raised. "
                                     "Void it and generate it again.")
                if inv is not None and inv.status == "draft":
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
