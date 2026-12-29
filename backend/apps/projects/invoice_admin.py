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

from apps.projects.models import ProjectInvoiceLine, ReyproProject, SelectionCategoryItem, SelectionPhaseRun
from apps.projects.office_views import IsOffice
from apps.projects.phase_utils import normalize_phase, phase_filter_values
from apps.projects.pricing import (
    apply_resolved_price, finish_image_urls, gst_rate, resolve_selection, split_gst, variation_breakdown, with_pricing_memo,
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


def line_cards(items, request=None, billed=frozenset()) -> list[dict]:
    """Selection lines as marketplace product cards, shared by the office and the client."""
    def absolute(url):
        return request.build_absolute_uri(url) if url and request and url.startswith("/") else url or ""

    cards = []
    for i in items:
        product = i.catalog_product
        colour = i.colour or i.finish or ""
        photos = finish_image_urls(list(product.gallery_images.all()), i.colour_finish_id, colour) if product else []
        if i.unit_price is None:
            state = "quote"
        else:
            state = "upgrade" if i.unit_price > 0 else "included"
        cards.append({
            "id": i.id, "name": i.name, "colour": colour,
            "swatch": i.colour_finish.swatch if i.colour_finish_id else "",
            "brand": i.supplier or "", "sku": i.product_code or "", "category": i.category_label or "",
            "image_url": absolute(photos[0] if photos else i.display_image_url),
            "location": i.location or "", "unit": i.unit or "", "state": state,
            "quantity": float(i.quantity or 1),
            "unit_price": None if i.unit_price is None else float(i.unit_price),
            "manual": i.price_source == "manual", "billed": i.id in billed,
        })
    return cards


def amount_due(project, phase: str, cards: list[dict], billed) -> float:
    """What signing this phase will invoice: unbilled lines plus unbilled colour charges."""
    done = set(ProjectInvoiceLine.objects.filter(invoice__project=project, line_type="colour")
               .exclude(invoice__status="void").values_list("description", flat=True))
    from apps.projects.colour_change import settled_descriptions
    done |= settled_descriptions(project)
    lines = sum((Decimal(str(c["unit_price"])) * Decimal(str(c["quantity"])) for c in cards
                 if c["unit_price"] is not None and c["id"] not in billed), Decimal("0"))
    colours = sum((Decimal(str(c["lump_sum"])) for c in variation_breakdown(project, phase).get("colour_lines", [])
                   if f"Colour: {c['colour']} ({c['group']})" not in done), Decimal("0"))
    return float((lines + colours).quantize(CENT))


def phase_items(project, phase=None):
    qs = (SelectionCategoryItem.objects.filter(project=project)
          .select_related("selection_category", "subcategory", "catalog_product", "colour_finish")
          .prefetch_related("images", "catalog_product__gallery_images")
          .exclude(selection_status="cancelled").order_by("id"))
    return qs.filter(phase__in=phase_filter_values(phase)) if phase else qs


@with_pricing_memo
def _payload(project, request=None):
    from apps.projects.invoicing import billed_item_ids, open_invoice_for_phase

    runs = {r.phase: r for r in SelectionPhaseRun.objects.filter(project=project)}
    items = list(phase_items(project))
    billed = billed_item_ids(project)
    from apps.projects.colour_rules import exceptions_for, groups_by_category, is_excepted
    groups, exceptions = groups_by_category(), exceptions_for(project)
    finishes = {g.id: [{"id": c.id, "name": c.name} for c in g.finishes.filter(is_active=True)]
                for g in set(groups.values())}
    by_id = {i.id: i for i in items}
    phases = []
    for key in PHASES:
        run = runs.get(key)
        invoice = open_invoice_for_phase(project, key)
        lines = line_cards([i for i in items if _phase(i) == key], request, billed)
        for card in lines:
            item = by_id[card["id"]]
            group = groups.get(item.selection_category_id)
            card["colour_options"] = finishes.get(group.id, []) if group else []
            card["exception_reason"] = exceptions[item.id][1] if is_excepted(item, exceptions) else ""
        bd = variation_breakdown(project, key)
        phases.append({
            "phase": key, "status": run.status if run else "draft", "lines": lines,
            "editable": (run.status if run else "") in EDITABLE and (not lines or any(not c["billed"] for c in lines)),
            "needs_invoice": bool(run and run.client_signed_at and not run.invoice_id),
            "signed": bool(run and run.client_signed_at),
            "colour_lines": bd.get("colour_lines") or [], "total": amount_due(project, key, lines, billed),
            "invoice_number": invoice.invoice_number if invoice else "",
        })
    return {"project": project.title, "contract_ready": not variation_breakdown(project).get("locked"),
            "gst_ready": gst_rate(project) is not None, "phases": phases}


class PricingDeskView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request, pk):
        return Response(_payload(get_object_or_404(ReyproProject, pk=pk), request))


class PricingLineView(APIView):
    """PATCH {quantity?, unit_price?, reset?}. reset=true returns to the contract price."""

    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def patch(self, request, pk, line_id):
        from apps.projects.invoicing import billed_item_ids
        from apps.projects.selection_lifecycle import get_or_create_run, refresh_upgrade_flags

        project = get_object_or_404(ReyproProject, pk=pk)
        line = get_object_or_404(SelectionCategoryItem, pk=line_id, project=project)
        run = get_or_create_run(project, _phase(line))
        if run.status not in EDITABLE or line.id in billed_item_ids(project):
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
        return Response(_payload(project, request))


class ColourExceptionView(APIView):
    """POST {colour_finish_id, reason}: let one line use a different finish (requirements 4.2)."""

    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def post(self, request, pk, line_id):
        from apps.projects.colour_rules import EXCEPTION
        from apps.projects.invoicing import billed_item_ids
        from apps.projects.models import AuditLog, CatalogProductVariant, ColourFinish
        from apps.projects.selection_lifecycle import get_or_create_run, refresh_upgrade_flags

        project = get_object_or_404(ReyproProject, pk=pk)
        line = get_object_or_404(SelectionCategoryItem, pk=line_id, project=project)
        run = get_or_create_run(project, _phase(line))
        if run.status not in EDITABLE or line.id in billed_item_ids(project):
            return Response({"detail": "This phase is already signed or invoiced. Request changes first."}, status=409)
        reason = str(request.data.get("reason") or "").strip()[:500]
        if not reason:
            return Response({"detail": "Give a reason for the colour exception."}, status=400)
        raw = str(request.data.get("colour_finish_id") or "")
        finish = ColourFinish.objects.filter(pk=raw, is_active=True).first() if raw.isdigit() else None
        if finish is None or not line.catalog_product_id:
            return Response({"detail": "Choose a colour."}, status=400)
        variants = CatalogProductVariant.objects.filter(
            product_id=line.catalog_product_id, is_active=True, colour_finish__isnull=False)
        variant = variants.filter(colour_finish=finish).first()
        if variants.exists() and variant is None:
            return Response({"detail": f"This product is not made in {finish.name}."}, status=400)
        resolved = resolve_selection(project, product=line.catalog_product, variant=variant, colour=finish)
        if resolved["state"] == "unavailable":
            return Response({"detail": resolved.get("message") or "Not part of this package."}, status=400)

        before = {"colour": line.colour, "unit_price": str(line.unit_price)}
        line.colour_finish, line.colour, line.catalog_variant = finish, finish.name, variant
        line.price_source = ""
        apply_resolved_price(line, resolved)
        line.save()
        AuditLog.objects.create(
            actor=request.user, project=project, action=EXCEPTION, entity_type="SelectionCategoryItem",
            entity_id=str(line.id), before=before, after={"finish_id": finish.id, "colour": finish.name},
            reason=reason)
        refresh_upgrade_flags(run)
        return Response(_payload(project, request))
