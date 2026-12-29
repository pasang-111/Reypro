"""
Invoice lifecycle for client upgrade variations (§10 step 6).

  client signs → invoice issued ($0 and already settled when everything is included)

  generate (draft) → issue (pending) → payments → partially_paid → paid
                                    ↘ void (with reason; payments must net to 0)

Rules
- Every invoice gets a unique, sequential number (INV-<year>-0001).
- Issued invoices are never edited. Corrections = void + reissue, or an adjustment payment.
- Payments are append-only rows; amount_paid is always their sum.
- When an invoice is fully paid, the linked selection phase moves to Ready to order.
"""
from __future__ import annotations

import logging

from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.db import IntegrityError, transaction
from django.db.models import Sum
from django.utils import timezone

from apps.projects.models import (
    ApprovalStage, AuditLog, ProjectInvoice, ProjectInvoiceLine, ProjectInvoicePayment,
    SelectionCategoryItem, SelectionPhaseRun, SystemSetting,
)

ZERO = Decimal("0")
CENT = Decimal("0.01")
OPEN_STATUSES = ("pending", "partially_paid")


logger = logging.getLogger(__name__)


class InvoiceError(ValueError):
    pass


def _money(v) -> Decimal:
    try:
        return Decimal(str(v if v not in (None, "") else 0)).quantize(CENT)
    except (InvalidOperation, TypeError):
        raise InvoiceError(f"Invalid amount: {v!r}")


def _due_days() -> int:
    try:
        return max(0, int(SystemSetting.get("invoice_due_days", default=14) or 14))
    except (TypeError, ValueError):
        return 14


def next_invoice_number() -> str:
    """INV-<year>-NNNN, sequential per year. Caller must be inside a transaction."""
    prefix = f"INV-{timezone.now().year}-"
    last = (
        ProjectInvoice.objects.select_for_update()
        .filter(invoice_number__startswith=prefix)
        .order_by("-invoice_number")
        .values_list("invoice_number", flat=True)
        .first()
    )
    seq = 1
    if last:
        try:
            seq = int(last.rsplit("-", 1)[1]) + 1
        except (IndexError, ValueError):
            seq = ProjectInvoice.objects.filter(invoice_number__startswith=prefix).count() + 1
    return f"{prefix}{seq:04d}"


def _audit(actor, action, inv, before=None, after=None, reason=""):
    AuditLog.objects.create(
        actor=actor if getattr(actor, "is_authenticated", False) else None,
        action=action, entity_type="ProjectInvoice", entity_id=str(inv.pk),
        project=inv.project, before=before, after=after, reason=reason or "",
    )


def create_invoice_from_breakdown(project, breakdown: dict, *, actor=None, stage_key: str = "",
                                  issue: bool = True) -> ProjectInvoice:
    """Build an invoice from variation_breakdown(). Issued straight away by default."""
    from apps.projects.pricing import gst_rate, split_gst, project_package

    from apps.projects.phase_utils import STAGE_TO_PHASE
    stage_key = STAGE_TO_PHASE.get(stage_key, stage_key) if stage_key else ""

    total = _money(breakdown.get("total_incl_gst"))
    if total < 0 or not (breakdown.get("model_lines") or breakdown.get("colour_lines")):
        raise InvoiceError("Nothing to invoice.")

    if stage_key:
        void_zero_invoice(project, stage_key, actor=actor, reason="Replaced by a new invoice")

    split = split_gst(total, gst_rate(project))
    nothing_owed = total == 0
    colour_total = _money(breakdown.get("colour_total"))
    model_total = _money(breakdown.get("model_total"))

    for attempt in range(5):
        try:
            with transaction.atomic():
                today = timezone.localdate()
                inv = ProjectInvoice.objects.create(
                    project=project,
                    invoice_number=next_invoice_number(),
                    status=("paid" if nothing_owed else "pending") if issue else "draft",
                    package_tier=project_package(project) or "",
                    related_stage_key=stage_key or "",
                    issue_date=today if issue else None,
                    due_date=(today + timedelta(days=_due_days())) if issue and not nothing_owed else None,
                    subtotal_excl_gst=split["ex_gst"],
                    gst=split["gst"],
                    total_incl_gst=total,
                    colour_upgrades_total=colour_total,
                    model_upgrades_total=model_total,
                    created_by=actor if getattr(actor, "is_authenticated", False) else None,
                )
                sort = 0
                for cl in breakdown.get("colour_lines") or []:
                    sort += 1
                    amt = _money(cl.get("lump_sum"))
                    ProjectInvoiceLine.objects.create(
                        invoice=inv, line_type="colour",
                        description=f"Colour: {cl.get('colour')} ({cl.get('group')})",
                        quantity=1, unit_price=amt, total_incl_gst=amt, sort_order=sort,
                    )
                for ml in breakdown.get("model_lines") or []:
                    sort += 1
                    ProjectInvoiceLine.objects.create(
                        invoice=inv, line_type="model", item_id=ml.get("id"),
                        description=(ml.get("name") or "Model upgrade")[:255],
                        location=ml.get("location") or "",
                        quantity=_money(ml.get("quantity") or 1),
                        unit_price=_money(ml.get("unit")),
                        total_incl_gst=_money(ml.get("total")), sort_order=sort,
                    )
                _audit(actor, "invoice.create", inv, after={
                    "number": inv.invoice_number, "status": inv.status,
                    "total": str(inv.total_incl_gst), "stage": stage_key,
                })
                if issue:
                    _notify_client_invoice(inv, "New invoice issued", _issued_text(inv))
                return inv
        except IntegrityError:
            if attempt == 4:
                raise
    raise InvoiceError("Could not allocate an invoice number.")


def invoice_signed_phases(project, *, actor=None, phase: str = "") -> list:
    """Invoice every signed, unbilled phase (or just `phase`).

    A failure never undoes the signature: it is audited and the office can generate
    the invoice from the Pricing page.
    """
    from apps.projects.pricing import generate_invoice_from_variation

    runs = SelectionPhaseRun.objects.filter(
        project=project, status="approved", invoice__isnull=True, client_signed_at__isnull=False,
    ).order_by("-phase")  # sof before internal
    if phase:
        runs = runs.filter(phase=phase)

    created = []
    for run in runs:
        try:
            with transaction.atomic():
                inv = generate_invoice_from_variation(project, actor=actor, stage_key=run.phase)
        except ValueError as e:
            logger.exception("No automatic invoice for project %s phase %s", project.pk, run.phase)
            AuditLog.objects.create(
                actor=actor if getattr(actor, "is_authenticated", False) else None,
                project=project, action="INVOICE_AUTO_FAILED", entity_type="selection_phase",
                entity_id=str(run.pk), after={"phase": run.phase}, reason=str(e)[:300],
            )
            continue
        link_run_to_invoice(run, inv)
        created.append(inv)
    return created


def billed_item_ids(project) -> set[int]:
    """Selection lines already on a live invoice that has money on it."""
    return set(ProjectInvoiceLine.objects.filter(
        invoice__project=project, invoice__total_incl_gst__gt=0, item_id__isnull=False,
    ).exclude(invoice__status="void").values_list("item_id", flat=True))


def _invoice_items(inv, phase):
    """The selection lines an invoice covers (older invoices without links: the whole phase)."""
    ids = [i for i in inv.lines.values_list("item_id", flat=True) if i]
    lines = _phase_lines(inv.project, phase).filter(is_approved=True)
    return lines.filter(pk__in=ids) if ids else lines


def sync_phase_status(project, phase: str) -> None:
    """A phase can carry several invoices: it is ready to order only when none is open."""
    from apps.projects.selection_lifecycle import GOODS_MOVING

    invoices = list(ProjectInvoice.objects.filter(project=project, related_stage_key=phase)
                    .exclude(status__in=("void", "draft")))
    if not invoices:
        return
    for inv in sorted(invoices, key=lambda i: i.status != "paid"):  # open invoices applied last
        lines = _invoice_items(inv, phase).exclude(selection_status__in=GOODS_MOVING)
        if inv.status == "paid":
            lines.update(selection_status="ready_to_order", procurement_status="ready_to_order")
        else:
            lines.update(selection_status="partially_paid" if inv.status == "partially_paid" else "awaiting_payment")
    run = SelectionPhaseRun.objects.filter(project=project, phase=phase).first()
    if not run or run.status in ("draft", "submitted", "awaiting_signature", "changes_required"):
        return  # a newer round of selections is still in progress
    states = {i.status for i in invoices}
    run.status = ("partially_paid" if "partially_paid" in states
                  else "awaiting_payment" if "pending" in states else "ready_to_order")
    run.save(update_fields=["status", "updated_at"])


def link_run_to_invoice(run, inv) -> None:
    """Move the signed phase on: wait for payment, or ready to order when nothing is owed."""
    run.invoice, run.status = inv, "approved"
    run.save(update_fields=["invoice", "status", "updated_at"])
    sync_phase_status(run.project, run.phase)


def void_zero_invoice(project, phase: str, *, actor=None, reason: str = "") -> None:
    """Quietly retire a $0 invoice that is being replaced (no 'do not pay' email)."""
    from apps.projects.phase_utils import STAGE_TO_PHASE

    for inv in ProjectInvoice.objects.filter(
            project=project, related_stage_key=STAGE_TO_PHASE.get(phase, phase), total_incl_gst=0
    ).exclude(status="void"):
        inv.status = "void"
        inv.notes = (inv.notes + "\n" if inv.notes else "") + f"VOID: {reason}"
        inv.save(update_fields=["status", "notes", "updated_at"])
        SelectionPhaseRun.objects.filter(invoice=inv).update(invoice=None)
        _audit(actor, "invoice.void", inv, after={"status": "void"}, reason=reason)


def outstanding_upgrade_items(project) -> list[str]:
    """Why building must not start yet: unpaid invoices and upgrades not yet invoiced."""
    items = [
        f"{i.invoice_number} (${i.balance_due:,.2f} due)" if i.status != "draft"
        else f"{i.invoice_number} (draft, not issued)"
        for i in ProjectInvoice.objects.filter(
            project=project, status__in=("draft",) + OPEN_STATUSES).order_by("invoice_number")
    ]
    runs = SelectionPhaseRun.objects.filter(
        project=project, has_upgrades=True, skip_invoice=False, invoice__isnull=True,
        status__in=("submitted", "awaiting_signature", "approved"),
    ).order_by("-phase")
    items += [f"{run.phase} upgrades not invoiced yet" for run in runs
              if run.status in ("submitted", "awaiting_signature")
              or not open_invoice_for_phase(project, run.phase)]
    return items


def open_invoice_for_phase(project, phase: str):
    from apps.projects.phase_utils import STAGE_TO_PHASE
    key = STAGE_TO_PHASE.get(phase, phase)
    return ProjectInvoice.objects.filter(project=project, related_stage_key=key).exclude(status="void").first()


def issue_invoice(inv: ProjectInvoice, *, actor=None) -> ProjectInvoice:
    if inv.status != "draft":
        raise InvoiceError(f"Only draft invoices can be issued (this one is {inv.get_status_display()}).")
    today = timezone.localdate()
    inv.status = "pending"
    inv.issue_date = today
    inv.due_date = inv.due_date or today + timedelta(days=_due_days())
    inv.save(update_fields=["status", "issue_date", "due_date", "updated_at"])
    _audit(actor, "invoice.issue", inv, after={"status": "pending", "due": str(inv.due_date)})
    _notify_client_invoice(inv, "New invoice issued", _issued_text(inv))
    return inv


def record_payment(inv: ProjectInvoice, *, amount, method="bank_transfer", reference="", note="",
                   paid_on: date | None = None, actor=None) -> ProjectInvoicePayment:
    amt = _money(amount)
    if inv.status in ("draft", "void"):
        raise InvoiceError(f"Cannot record payments on a {inv.get_status_display().lower()} invoice.")
    if amt == 0:
        raise InvoiceError("Amount cannot be zero.")
    if amt < 0 and method != "adjustment":
        raise InvoiceError("Negative amounts are only allowed as an Adjustment / reversal.")

    with transaction.atomic():
        inv = ProjectInvoice.objects.select_for_update().get(pk=inv.pk)
        new_paid = (inv.amount_paid or ZERO) + amt
        if new_paid > inv.total_incl_gst:
            raise InvoiceError(
                f"Payment would exceed the invoice total. Balance due is ${inv.balance_due}."
            )
        if new_paid < 0:
            raise InvoiceError("Reversal is larger than the amount paid.")
        pay = ProjectInvoicePayment.objects.create(
            invoice=inv, amount=amt, method=method, reference=reference or "",
            note=note or "", paid_on=paid_on or timezone.localdate(),
            recorded_by=actor if getattr(actor, "is_authenticated", False) else None,
        )
        before = {"paid": str(inv.amount_paid), "status": inv.status}
        inv.amount_paid = inv.payments.aggregate(s=Sum("amount"))["s"] or ZERO
        inv.refresh_status()
        inv.save(update_fields=["amount_paid", "status", "updated_at"])
        _audit(actor, "invoice.payment", inv, before=before, after={
            "paid": str(inv.amount_paid), "status": inv.status,
            "amount": str(amt), "method": method, "reference": reference,
        })
        _sync_phase_after_payment(inv)

    if amt > 0:
        _notify_client_invoice(
            inv,
            "Payment received" if inv.status == "paid" else "Part payment received",
            f"We received ${amt} for invoice {inv.invoice_number}. "
            + ("It is now fully paid — thank you." if inv.status == "paid" else f"Balance remaining: ${inv.balance_due}."),
        )
    return pay


def void_invoice(inv: ProjectInvoice, *, reason: str, actor=None) -> ProjectInvoice:
    if not (reason or "").strip():
        raise InvoiceError("A reason is required to void an invoice.")
    if inv.status == "void":
        raise InvoiceError("Invoice is already void.")
    if (inv.amount_paid or ZERO) != 0:
        raise InvoiceError(
            f"${inv.amount_paid} has been paid on this invoice. Record a reversal (Adjustment) first."
        )
    before = {"status": inv.status}
    inv.status = "void"
    inv.notes = (inv.notes + "\n" if inv.notes else "") + f"VOID: {reason.strip()}"
    inv.save(update_fields=["status", "notes", "updated_at"])
    _audit(actor, "invoice.void", inv, before=before, after={"status": "void"}, reason=reason)
    _notify_client_invoice(inv, "Invoice cancelled",
                           f"Invoice {inv.invoice_number} has been cancelled. Please do not pay it.")
    run = SelectionPhaseRun.objects.filter(project=inv.project, phase=inv.related_stage_key).first()
    if run and run.status in ("invoiced", "awaiting_payment", "partially_paid", "ready_to_order"):
        if run.invoice_id == inv.pk:
            run.invoice = None
        run.status = "approved"
        run.save(update_fields=["invoice", "status", "updated_at"])
        _invoice_items(inv, run.phase).update(selection_status="approved")
    return inv


# ---------------------------------------------------------------------------

def _phase_lines(project, phase):
    from apps.projects.selection_lifecycle import _lines
    return _lines(project, phase)


def _sync_phase_after_payment(inv: ProjectInvoice):
    sync_phase_status(inv.project, inv.related_stage_key)


def _issued_text(inv) -> str:
    if not inv.total_incl_gst:
        return f"Invoice {inv.invoice_number} is ready. Everything is included: there is nothing to pay."
    due = f", due {inv.due_date:%d %b %Y}" if inv.due_date else ""
    return f"Invoice {inv.invoice_number} for ${inv.total_incl_gst:,.2f} is ready{due}."


def _notify_client_invoice(inv, title, body):
    """In-app notice plus branded email, sent once the database change is saved."""
    try:
        from apps.projects.notify import notify_client
        notify_client(inv.project, inv.related_stage_key or "", title=title, body=body,
                      kind="info", link="/client/payments")
    except Exception:
        logger.exception("In-app invoice notice failed for %s", inv.invoice_number)

    def email():
        try:
            from apps.core import email_utils
            project, client = inv.project, inv.project.client
            if not client or not client.email:
                return
            details = [f"Project: {email_utils._project_label(project)}", f"Invoice: {inv.invoice_number}"]
            if inv.status != "void":
                details += [f"Total incl. GST: ${inv.total_incl_gst:,.2f}", f"Balance due: ${inv.balance_due:,.2f}"]
                if inv.due_date and inv.balance_due > 0:
                    details.append(f"Due date: {inv.due_date:%d %b %Y}")
            email_utils.send_action_email(
                to_email=client.email, subject=f"{title}: {inv.invoice_number}",
                greeting_name=client.first_name or "", intro=body, details=details,
                cta_label="View payments", cta_path="/client/payments", project=project,
            )
        except Exception:
            logger.exception("Invoice email failed for %s", inv.invoice_number)

    transaction.on_commit(email)


def invoice_dict(inv: ProjectInvoice, *, lines=True, payments=False) -> dict:
    p = inv.project
    client = getattr(p, "client", None)
    d = {
        "id": inv.id,
        "invoice_number": inv.invoice_number,
        "status": inv.status,
        "status_label": inv.get_status_display(),
        "project_id": p.id,
        "project_name": getattr(p, "name", "") or getattr(p, "title", "") or f"Project {p.id}",
        "client_name": (client.get_full_name() or client.email or client.username) if client else "",
        "site_address": getattr(p, "site_address", "") or "",
        "company_name": getattr(getattr(p, "brand", None), "name", "") or "",
        "package_tier": inv.package_tier,
        "related_stage_key": inv.related_stage_key,
        "issue_date": inv.issue_date.isoformat() if inv.issue_date else None,
        "due_date": inv.due_date.isoformat() if inv.due_date else None,
        "is_overdue": bool(inv.status in OPEN_STATUSES and inv.due_date and inv.due_date < timezone.localdate()),
        "subtotal_excl_gst": float(inv.subtotal_excl_gst or 0),
        "gst": float(inv.gst or 0),
        "total_incl_gst": float(inv.total_incl_gst or 0),
        "amount_paid": float(inv.amount_paid or 0),
        "balance_due": float(inv.balance_due if inv.status != "void" else 0),
        "colour_upgrades_total": float(inv.colour_upgrades_total or 0),
        "model_upgrades_total": float(inv.model_upgrades_total or 0),
        "notes": inv.notes,
        "created_at": inv.created_at.isoformat() if inv.created_at else None,
    }
    if lines:
        d["lines"] = [
            {
                "description": l.description, "location": l.location, "line_type": l.line_type,
                "qty": float(l.quantity), "unit_price": float(l.unit_price),
                "total_incl_gst": float(l.total_incl_gst),
            }
            for l in inv.lines.all()
        ]
    if payments:
        d["payments"] = [
            {
                "id": pm.id, "amount": float(pm.amount), "method": pm.method,
                "method_label": pm.get_method_display(), "reference": pm.reference,
                "note": pm.note, "paid_on": pm.paid_on.isoformat(),
                "recorded_by": (pm.recorded_by.get_full_name() or pm.recorded_by.email) if pm.recorded_by else "",
            }
            for pm in inv.payments.all()
        ]
    return d


def _client_invoice(inv) -> dict:
    data = invoice_dict(inv, payments=True)
    data["payments"] = [{k: p[k] for k in ("id", "amount", "method_label", "reference", "paid_on")}
                        for p in data["payments"]]
    return data


def payment_snapshot(project, *, for_client: bool = False) -> dict:
    qs = ProjectInvoice.objects.filter(project=project).prefetch_related("lines").order_by("-id")
    if for_client:
        qs = qs.exclude(status="draft")
    invoices = list(qs[:50])
    live = [i for i in invoices if i.status not in ("void", "draft")]
    total = sum((i.total_incl_gst or ZERO) for i in live)
    paid = sum((i.amount_paid or ZERO) for i in live)
    outstanding = max(ZERO, total - paid)
    if not live:
        st = "none"
    elif outstanding == 0:
        st = "paid"
    elif paid > 0:
        st = "partially_paid"
    else:
        st = "pending"
    return {
        "invoices": [_client_invoice(i) if for_client else invoice_dict(i) for i in invoices],
        "total_invoiced": float(total),
        "total_paid": float(paid),
        "outstanding": float(outstanding),
        "colour_upgrades_total": float(sum((i.colour_upgrades_total or ZERO) for i in live)),
        "model_upgrades_total": float(sum((i.model_upgrades_total or ZERO) for i in live)),
        "status": st,
    }
