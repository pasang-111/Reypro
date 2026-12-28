"""
Selection lifecycle (see SELECTION_LIFECYCLE.md).

draft -> submitted -> (awaiting_signature -> approved -> invoice -> paid) -> ready_to_order
Fully included phases skip signature, invoice and payment.

REBUILT from the callers and tests after the original file was overwritten.
If the original can be recovered from Git, prefer it.
"""
from __future__ import annotations

import logging

from django.db import transaction
from django.utils import timezone

from apps.projects.models import (
    ApprovalStage, AuditLog, ProjectColourSelection, SelectionCategoryItem, SelectionPhaseRun,
)
from apps.projects.phase_utils import STAGE_TO_PHASE, phase_filter_values

logger = logging.getLogger(__name__)

OPEN_LINE_STATUSES = ("draft", "changes_required")
GOODS_MOVING = ("ordered", "delivered", "installed", "completed", "cancelled")


def _phase(phase: str) -> str:
    key = (phase or "internal").strip().lower()
    return STAGE_TO_PHASE.get(key, key)


def _lines(project, phase):
    """Every live selection line in a phase."""
    return SelectionCategoryItem.objects.filter(
        project=project, phase__in=phase_filter_values(_phase(phase))
    ).exclude(selection_status="cancelled")


def _stage(project, phase):
    keys = [k for k, v in STAGE_TO_PHASE.items() if v == _phase(phase)]
    stages = {s.stage_key: s for s in ApprovalStage.objects.filter(project=project, stage_key__in=keys)}
    return next((stages[k] for k in keys if k in stages), None)


def _set_stage(project, phase, **fields):
    stage = _stage(project, phase)
    if not stage:
        return
    for name, value in fields.items():
        setattr(stage, name, value)
    stage.save()


def _audit(actor, project, action, run, ip="", **after):
    AuditLog.objects.create(
        actor=actor if getattr(actor, "is_authenticated", False) else None,
        project=project, action=action, entity_type="selection_phase", entity_id=str(run.pk),
        after={"phase": run.phase, "status": run.status, **after}, ip_address=ip or None,
    )


def get_or_create_run(project, phase: str) -> SelectionPhaseRun:
    run, _ = SelectionPhaseRun.objects.get_or_create(project=project, phase=_phase(phase))
    return run


def _unbilled_colour_charge(project, phase) -> bool:
    if _phase(phase) != "internal":
        return False
    from apps.projects.models import ProjectInvoiceLine
    from apps.projects.pricing import variation_breakdown

    billed = set(ProjectInvoiceLine.objects.filter(invoice__project=project, line_type="colour")
                 .exclude(invoice__status="void").values_list("description", flat=True))
    return any(
        c["lump_sum"] > 0 and f"Colour: {c['colour']} ({c['group']})" not in billed
        for c in variation_breakdown(project).get("colour_lines", [])
    )


def refresh_upgrade_flags(run: SelectionPhaseRun) -> SelectionPhaseRun:
    lines = list(_lines(run.project, run.phase))
    unpriced = any(l.unit_price is None for l in lines)
    has_upgrades = any((l.unit_price or 0) > 0 for l in lines)
    if lines and not has_upgrades:
        has_upgrades = _unbilled_colour_charge(run.project, run.phase)
    run.has_upgrades = has_upgrades
    run.skip_invoice = bool(lines) and not has_upgrades and not unpriced
    run.save(update_fields=["has_upgrades", "skip_invoice", "updated_at"])
    return run


def on_line_saved(item):
    """Keep phase flags current while the client picks. Quiet: never notifies anyone."""
    if not item.phase:
        return
    run = get_or_create_run(item.project, item.phase)
    if run.status == "cancelled":
        run.status = "draft"
        run.save(update_fields=["status", "updated_at"])
    refresh_upgrade_flags(run)


@transaction.atomic
def submit_phase(project, phase: str, *, actor=None, send_email: bool = True) -> SelectionPhaseRun:
    run = get_or_create_run(project, phase)
    lines = _lines(project, run.phase).filter(selection_status__in=OPEN_LINE_STATUSES, is_approved=False)
    if not lines.exists():
        raise ValueError("There is nothing new to submit.")
    lines.update(selection_status="submitted")
    run.status = "submitted"
    run.client_signed_name, run.client_signed_at = "", None
    run.save(update_fields=["status", "client_signed_name", "client_signed_at", "updated_at"])
    refresh_upgrade_flags(run)
    _set_stage(project, run.phase, status="submitted", submitted_at=timezone.now(), is_locked=True)
    _audit(actor, project, "selection.submit", run)

    from apps.projects.notify import notify_staff
    notify_staff(project, title=f"Selections submitted: {run.phase}", exclude=actor)
    if send_email:
        from apps.core import email_utils
        transaction.on_commit(
            lambda: email_utils.notify_selections_submitted(project, [run.phase], actor=actor))
    return run


@transaction.atomic
def office_request_changes(project, phase: str, *, notes: str = "", actor=None) -> SelectionPhaseRun:
    from apps.projects.invoicing import open_invoice_for_phase

    run = get_or_create_run(project, phase)
    if open_invoice_for_phase(project, run.phase):
        raise ValueError("Void this phase's invoice before asking for changes.")
    _lines(project, run.phase).exclude(selection_status__in=GOODS_MOVING).update(
        selection_status="changes_required", is_approved=False, approved_at=None, approved_by=None)
    run.status, run.office_notes = "changes_required", notes or ""
    run.client_signed_name, run.client_signed_at, run.invoice = "", None, None
    run.save()
    _set_stage(project, run.phase, status="revision_requested", is_locked=False, feedback=notes or "")
    _audit(actor, project, "selection.request_changes", run)

    from apps.projects.notify import notify_client
    notify_client(project, run.phase, title="Changes requested on your selections", body=notes or "")
    return run


def _approve_lines(project, run, actor, status):
    fields = {"is_approved": True, "approved_at": timezone.now(), "approved_by": actor,
              "selection_status": status}
    if status == "ready_to_order":
        fields["procurement_status"] = "ready_to_order"
    _lines(project, run.phase).exclude(selection_status__in=GOODS_MOVING).update(**fields)
    _set_stage(project, run.phase, status="approved", is_locked=True,
               reviewed_at=timezone.now(), reviewed_by=actor, lock_override="")
    ProjectColourSelection.objects.filter(project=project, is_locked=False).update(is_locked=True)
    # open the next phase
    if run.phase == "sof":
        ApprovalStage.objects.filter(
            project=project, stage_key="harvey_norman", status="pending").update(is_locked=False)


@transaction.atomic
def office_approve_for_signature(project, phase: str, *, notes: str = "", actor=None) -> SelectionPhaseRun:
    run = get_or_create_run(project, phase)
    if run.status != "submitted":
        raise ValueError("Only submitted selections can be approved.")
    if _lines(project, run.phase).filter(unit_price__isnull=True).exists():
        raise ValueError("Price every line before approving.")
    refresh_upgrade_flags(run)
    run.office_notes = notes or ""
    if run.has_upgrades:
        run.status = "awaiting_signature"
        _lines(project, run.phase).filter(selection_status="submitted").update(
            selection_status="awaiting_signature")
    else:
        run.status = "ready_to_order"
        _approve_lines(project, run, actor, "ready_to_order")
    run.save(update_fields=["status", "office_notes", "updated_at"])
    _audit(actor, project, "selection.approve", run)

    from apps.projects.notify import notify_client
    notify_client(project, run.phase, title=(
        "Your selections need your signature" if run.has_upgrades else "Your selections are approved"))
    return run


@transaction.atomic
def client_sign_phase(project, phase: str, *, typed_name: str, actor=None, ip: str = "") -> SelectionPhaseRun:
    run = get_or_create_run(project, phase)
    if run.status != "awaiting_signature":
        raise ValueError("These selections are not waiting for a signature.")
    if not (typed_name or "").strip():
        raise ValueError("Type your name to sign.")
    run.client_signed_name = typed_name.strip()[:120]
    run.client_signed_at = timezone.now()
    run.status = "approved"
    run.save(update_fields=["client_signed_name", "client_signed_at", "status", "updated_at"])
    _approve_lines(project, run, actor, "approved")
    _audit(actor, project, "selection.client_sign", run, ip=ip, signed_name=run.client_signed_name)

    from apps.projects.pricing import generate_invoice_from_variation
    try:
        with transaction.atomic():
            invoice = generate_invoice_from_variation(project, actor=actor, stage_key=run.phase)
    except ValueError:
        # The signature stands; the office can raise the invoice from the finance screen.
        logger.exception("No automatic invoice for project %s phase %s", project.pk, run.phase)
    else:
        run.invoice, run.status = invoice, "awaiting_payment"
        run.save(update_fields=["invoice", "status", "updated_at"])
        _lines(project, run.phase).filter(is_approved=True).update(selection_status="awaiting_payment")
    return run


def mark_paid(project, phase: str, *, partial: bool = False, actor=None) -> SelectionPhaseRun:
    run = get_or_create_run(project, phase)
    if run.status not in ("invoiced", "awaiting_payment", "partially_paid") or not run.invoice:
        raise ValueError("There is no unpaid invoice for this phase.")
    if partial:
        raise ValueError("Record the part payment amount on the invoice.")
    from apps.projects.invoicing import record_payment

    record_payment(run.invoice, amount=run.invoice.balance_due, actor=actor)
    run.refresh_from_db()
    return run


def sync_run_after_stage_approval(project, phase: str, invoice=None) -> SelectionPhaseRun:
    """The stage review screen approved a phase: bring the run and lines into step."""
    run = get_or_create_run(project, phase)
    refresh_upgrade_flags(run)
    lines = _lines(project, run.phase).filter(is_approved=True).exclude(selection_status__in=GOODS_MOVING)
    if invoice:
        status = {"paid": "ready_to_order", "partially_paid": "partially_paid"}.get(
            invoice.status, "awaiting_payment")
        run.invoice = invoice
    else:
        status = "approved" if run.has_upgrades else "ready_to_order"
    run.status = status
    run.save(update_fields=["status", "invoice", "updated_at"])
    extra = {"procurement_status": "ready_to_order"} if status == "ready_to_order" else {}
    lines.update(selection_status=status, **extra)
    return run
