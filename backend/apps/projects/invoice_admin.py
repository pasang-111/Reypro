"""
invoice_admin.py – Admin-only quantity update + invoice generation.

Client never sets quantity. Admin sets qty from house/location/contract data,
then generates the invoice. Same totals appear on client and admin portals.
"""
from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from django.shortcuts import get_object_or_404

from apps.projects.models import (
    ReyproProject,
    SelectionCategoryItem,
    ProjectInvoice,
    ProjectInvoiceLine,
    ProjectColourSelection,
)


CENT = Decimal("0.01")


def _money(v) -> Decimal:
    if v is None:
        return Decimal("0")
    return Decimal(str(v)).quantize(CENT, rounding=ROUND_HALF_UP)


def _is_office(user) -> bool:
    role = getattr(user, "role", None) or getattr(user, "user_type", None) or ""
    return str(role).lower() in ("admin", "office", "coordinator", "staff", "superuser") or user.is_staff


@api_view(["PATCH"])
@permission_classes([IsAuthenticated])
def update_selection_line_qty(request, project_id: int, line_id: int):
    """
    PATCH /api/office/projects/<project_id>/selection-lines/<line_id>/qty/
    Body: { "quantity": 12.5 }

    Admin sets the real quantity. Client cannot call this.
    Re-prices the line from the active contract + matrix.
    """
    if not _is_office(request.user):
        return Response({"detail": "Forbidden – office only"}, status=status.HTTP_403_FORBIDDEN)

    project = get_object_or_404(ReyproProject, id=project_id)
    line = get_object_or_404(SelectionCategoryItem, id=line_id, project=project)

    raw = request.data.get("quantity")
    try:
        qty = _money(raw)
        if qty < 0:
            raise ValueError("negative")
    except Exception:
        return Response({"detail": "Invalid quantity"}, status=status.HTTP_400_BAD_REQUEST)

    line.quantity = qty

    # Re-price using server authority
    from apps.projects.pricing import resolve_selection, apply_resolved_price
    variant = getattr(line, "catalog_variant", None) or getattr(line, "variant", None)
    product = getattr(line, "catalog_product", None) or getattr(line, "product", None)
    resolved = resolve_selection(project, product=product, variant=variant, qty=qty)
    apply_resolved_price(line, resolved, force_zero=False)
    line.save()

    unit = getattr(line, "unit_price", None) or getattr(line, "unit_price_inc_gst", None)
    line_total = _money(qty) * _money(unit) if unit is not None else Decimal("0")

    return Response({
        "id": line.id,
        "quantity": float(line.quantity),
        "unit_price_inc_gst": float(unit) if unit is not None else None,
        "line_total_inc_gst": float(line_total),
        "price_state": getattr(line, "price_state", "") or resolved.get("state"),
    })


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def generate_admin_invoice(request, project_id: int):
    """
    POST /api/office/projects/<project_id>/generate-invoice/
    Body (optional): { "phase": "internal", "force": false }

    Uses the quantities already set by admin on selection lines.
    Adds colour-group lump sums once.
    GST from contract override or company setting.
    """
    if not _is_office(request.user):
        return Response({"detail": "Forbidden – office only"}, status=status.HTTP_403_FORBIDDEN)

    project = get_object_or_404(ReyproProject, id=project_id)
    phase = (request.data.get("phase") or "").strip()
    force = bool(request.data.get("force", False))

    from apps.projects.pricing import (
        variation_breakdown,
        gst_rate,
        active_contract,
        generate_invoice_from_variation,
    )

    contract = active_contract(project)
    if contract is None and not force:
        return Response(
            {"detail": "No active contract – cannot generate invoice"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # Prefer the existing high-level helper if present
    try:
        invoice = generate_invoice_from_variation(
            project,
            actor=request.user,
            stage_key=phase,
            force=force,
        )
        if invoice is not None:
            return Response({
                "id": invoice.id,
                "status": invoice.status,
                "total_inc_gst": float(getattr(invoice, "total_inc_gst", 0) or 0),
                "message": "Invoice generated from selection variation",
            })
    except TypeError:
        pass  # older signature – fall through to local implementation
    except Exception as exc:
        if not force:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    # Local implementation (guaranteed path)
    breakdown = variation_breakdown(project)
    lines = breakdown.get("lines") or breakdown.get("items") or []
    if phase:
        lines = [l for l in lines if (l.get("phase") or "") == phase]

    rate = gst_rate(project) or Decimal("0")
    invoice = ProjectInvoice.objects.create(
        project=project,
        status="draft",
        created_by=request.user if hasattr(ProjectInvoice, "created_by") else None,
        notes=f"Admin generated – phase={phase or 'all'}",
    )

    total_inc = Decimal("0")
    for row in lines:
        qty = _money(row.get("quantity") or 0)
        unit = _money(row.get("unit_price_inc_gst") or row.get("unit_price") or 0)
        state = (row.get("state") or row.get("price_state") or "").lower()
        if state == "included":
            unit = Decimal("0")
        line_total = (qty * unit).quantize(CENT)
        total_inc += line_total

        ProjectInvoiceLine.objects.create(
            invoice=invoice,
            description=row.get("description") or row.get("product_name") or row.get("name") or "Selection",
            quantity=qty,
            unit_price_inc_gst=unit,
            line_total_inc_gst=line_total,
        )

    # Colour lump-sums (once per group)
    lumps = breakdown.get("colour_lumps") or []
    if not lumps:
        for pcs in ProjectColourSelection.objects.filter(project=project).select_related("colour_group"):
            amt = _money(pcs.lump_sum_charged)
            if amt > 0:
                lumps.append({"group_name": pcs.colour_group.name, "amount": float(amt)})

    for lump in lumps:
        amt = _money(lump.get("amount") or 0)
        if amt <= 0:
            continue
        total_inc += amt
        ProjectInvoiceLine.objects.create(
            invoice=invoice,
            description=f"Colour group – {lump.get('group_name') or 'Finish'}",
            quantity=Decimal("1"),
            unit_price_inc_gst=amt,
            line_total_inc_gst=amt,
        )

    if rate > 0:
        ex = (total_inc / (1 + rate)).quantize(CENT)
        gst = total_inc - ex
    else:
        ex = total_inc
        gst = Decimal("0")

    invoice.total_inc_gst = total_inc
    if hasattr(invoice, "total_ex_gst"):
        invoice.total_ex_gst = ex
    if hasattr(invoice, "gst_amount"):
        invoice.gst_amount = gst
    if hasattr(invoice, "gst_rate"):
        invoice.gst_rate = rate
    invoice.status = "issued"
    invoice.save()

    return Response({
        "id": invoice.id,
        "status": invoice.status,
        "total_inc_gst": float(total_inc),
        "total_ex_gst": float(ex),
        "gst_amount": float(gst),
        "gst_rate": float(rate),
        "line_count": invoice.lines.count() if hasattr(invoice, "lines") else None,
        "message": "Invoice generated",
    })
