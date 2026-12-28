"""Office-only pricing desk: admin sets quantity and unit price (GST inclusive) per line.

A price typed by the office is stored with price_source="manual" so that automatic
re-pricing (colour change, contract amendment) never overwrites it.
"""
from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP

from django.shortcuts import get_object_or_404
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.projects.models import ReyproProject, SelectionCategoryItem, SelectionPhaseRun
from apps.projects.office_views import IsOffice
from apps.projects.phase_utils import normalize_phase
from apps.projects.pricing import (
    apply_resolved_price, gst_rate, resolve_selection, split_gst, variation_breakdown, with_pricing_memo,
)

CENT = Decimal("0.01")
PHASES = ("sof", "internal")
EDITABLE = ("", "draft", "submitted", "changes_required")


def _number(raw):
    try:
        value = Decimal(str(raw)).quantize(CENT, rounding=ROUND_HALF_UP)
    except Exception:
        return None
    return value if value.is_finite() and 0 <= value <= Decimal("9999999") else None


def _phase(item) -> str:
    return normalize_phase(item.phase) or item.phase or "internal"


@with_pricing_memo
def _payload(project):
    from apps.projects.invoicing import approved_docs_done, open_invoice_for_phase

    runs = {r.phase: r for r in SelectionPhaseRun.objects.filter(project=project)}
    items = list(SelectionCategoryItem.objects.filter(project=project).select_related("selection_category")
                 .exclude(selection_status="cancelled").order_by("id"))
    phases = []
    for key in PHASES:
        run = runs.get(key)
        invoice = open_invoice_for_phase(project, key)
        lines = [{
            "id": i.id, "name": i.name, "colour": i.colour or i.finish or "",
            "location": i.location or "", "quantity": float(i.quantity or 1),
            "unit_price": None if i.unit_price is None else float(i.unit_price),
            "manual": i.price_source == "manual",
        } for i in items if _phase(i) == key]
        bd = variation_breakdown(project, key)
        phases.append({
            "phase": key, "status": run.status if run else "draft", "lines": lines,
            "editable": invoice is None and (run.status if run else "") in EDITABLE,
            "signed": bool(run and run.client_signed_at),
            "colour_lines": bd.get("colour_lines") or [], "total": bd.get("total_incl_gst") or 0,
            "invoice_number": invoice.invoice_number if invoice else "",
        })
    return {"project": project.title, "contract_ready": not variation_breakdown(project).get("locked"),
            "gst_ready": gst_rate(project) is not None,
            "docs_approved": approved_docs_done(project), "phases": phases}


class PricingDeskView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request, pk):
        return Response(_payload(get_object_or_404(ReyproProject, pk=pk)))


class PricingLineView(APIView):
    """PATCH {quantity?, unit_price?, reset?}. reset=true returns to the contract price."""

    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def patch(self, request, pk, line_id):
        from apps.projects.invoicing import open_invoice_for_phase
        from apps.projects.selection_lifecycle import get_or_create_run, refresh_upgrade_flags

        project = get_object_or_404(ReyproProject, pk=pk)
        line = get_object_or_404(SelectionCategoryItem, pk=line_id, project=project)
        run = get_or_create_run(project, _phase(line))
        if run.status not in EDITABLE or open_invoice_for_phase(project, run.phase):
            return Response({"detail": "This phase is already signed, awaiting signature or invoiced. "
                                       "Request changes or void the invoice first."}, status=409)
        data = request.data
        before = {"quantity": str(line.quantity), "unit_price": str(line.unit_price)}

        if "quantity" in data:
            qty = _number(data["quantity"])
            if not qty:
                return Response({"detail": "Quantity must be more than 0."}, status=400)
            line.quantity = qty

        if data.get("reset"):
            line.price_source = ""
            resolved = resolve_selection(project, product=line.catalog_product,
                                         colour=line.colour_finish, qty=line.quantity)
            apply_resolved_price(line, resolved)
        elif "unit_price" in data:
            price = _number(data["unit_price"])
            if price is None:
                return Response({"detail": "Enter a price of 0 or more, including GST."}, status=400)
            parts = split_gst(price, gst_rate(project))
            line.unit_price = price
            line.unit_price_ex_gst, line.unit_gst = parts["ex_gst"], parts["gst"]
            line.price_state = "upgrade" if price > 0 else "included"
            line.price_source = "manual"

        line.save()
        refresh_upgrade_flags(run)
        from apps.projects.invoicing import _audit
        _audit(request.user, "selection.price", line, before=before,
               after={"quantity": str(line.quantity), "unit_price": str(line.unit_price)})
        return Response(_payload(project))
