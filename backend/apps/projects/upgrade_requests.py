"""Client upgrade requests: ask -> office prices it -> it joins the normal selection flow."""
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.projects.colour_rules import EXCEPTION
from apps.projects.models import (
    AuditLog, CatalogProduct, CatalogProductVariant, ColourFinish,
    SelectionCategoryItem, SelectionUpgradeRequest,
)
from apps.projects.notify import notify_client, notify_staff
from apps.projects.phase_utils import normalize_phase, phase_filter_values
from apps.projects.pricing import _money, gst_rate, split_gst
from apps.projects.selection_lifecycle import get_or_create_run, on_line_saved
from apps.projects.selection_lifecycle_views import IsOffice, _project
from apps.projects.workflow import phase_access_for_project


def _phase_of(product):
    return normalize_phase(product.phase) or "internal"


def _row(r):
    return {"id": r.id, "product_id": r.product_id, "product": r.product.name,
            "colour": r.colour_finish.name if r.colour_finish_id else "", "quantity": r.quantity,
            "note": r.note, "status": r.status, "office_note": r.office_note,
            "price": float(r.price) if r.price is not None else None, "phase": _phase_of(r.product)}


@transaction.atomic
def approve(req, price, actor, office_note=""):
    project, product, finish = req.project, req.product, req.colour_finish
    phase = _phase_of(product)
    if get_or_create_run(project, phase).status == "awaiting_signature":
        raise ValueError("This phase is waiting for a signature. Request changes first.")
    slot = SelectionCategoryItem.objects.filter(
        project=project, selection_category_id=product.selection_category_id,
        subcategory_id=product.subcategory_id, phase__in=phase_filter_values(phase),
    ).exclude(selection_status="cancelled")
    if product.selection_category_id:
        if slot.filter(is_approved=True).exists():
            raise ValueError("That area is already signed. Use a formal variation.")
        slot.delete()
    variant = CatalogProductVariant.objects.filter(
        product=product, colour_finish=finish, is_active=True).first() if finish else None
    parts = split_gst(price, gst_rate(project))
    run = get_or_create_run(project, phase)
    line = SelectionCategoryItem.objects.create(
        project=project, name=product.name, catalog_product=product, phase=phase,
        selection_category_id=product.selection_category_id, subcategory_id=product.subcategory_id,
        catalog_variant=variant, colour_finish=finish, colour=finish.name if finish else "",
        quantity=req.quantity, unit_price=parts["inc_gst"], unit_price_ex_gst=parts.get("ex_gst"),
        unit_gst=parts.get("gst"), price_source="manual", price_state="upgrade" if price > 0 else "included",
        selection_status="submitted" if run.status == "submitted" else "draft",
    )
    if finish:
        AuditLog.objects.create(
            actor=actor, project=project, action=EXCEPTION, entity_type="SelectionCategoryItem",
            entity_id=str(line.id), after={"finish_id": finish.id, "colour": finish.name},
            reason=office_note or "Approved upgrade request")
    on_line_saved(line)
    req.status, req.price, req.office_note, req.line = "approved", price, office_note, line
    req.save()


class UpgradeRequestView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        project = _project(request, pk)
        if not project:
            return Response({"detail": "Not found"}, status=404)
        rows = project.upgrade_requests.select_related("product", "colour_finish")
        return Response([_row(r) for r in rows])

    def post(self, request, pk):
        project = _project(request, pk)
        if not project:
            return Response({"detail": "Not found"}, status=404)
        data = request.data
        try:
            product = CatalogProduct.objects.get(pk=int(data.get("product_id")), is_active=True)
            qty = max(1, min(int(data.get("quantity") or 1), 99))
        except (CatalogProduct.DoesNotExist, TypeError, ValueError):
            return Response({"detail": "Choose a product."}, status=400)
        access = {r["phase"]: r for r in phase_access_for_project(project)}.get(_phase_of(product))
        if access and access["state"] == "locked":
            return Response({"detail": access["reason"] or "This phase is not open yet."}, status=400)
        finish = None
        name = str(data.get("colour") or "").strip()
        if name:
            variant = product.variants.filter(is_active=True, colour_finish__name=name).first()
            finish = variant.colour_finish if variant else ColourFinish.objects.filter(
                name=name, is_active=True).first()
            if not finish:
                return Response({"detail": "Unknown colour."}, status=400)
        if project.upgrade_requests.filter(product=product, colour_finish=finish, status="pending").exists():
            return Response({"detail": "You have already asked for this."}, status=400)
        req = SelectionUpgradeRequest.objects.create(
            project=project, product=product, colour_finish=finish, quantity=qty,
            note=str(data.get("note") or "")[:500])
        notify_staff(project, title=f"Upgrade request: {product.name}", exclude=request.user)
        return Response(_row(req), status=201)


class UpgradeDecisionView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    @transaction.atomic
    def post(self, request, pk, request_id):
        project = _project(request, pk)
        if not project:
            return Response({"detail": "Not found"}, status=404)
        req = get_object_or_404(
            SelectionUpgradeRequest.objects.select_for_update(), pk=request_id, project=project)
        if req.status != "pending":
            return Response({"detail": "Already decided."}, status=409)
        action = request.data.get("action")
        note = str(request.data.get("note") or "").strip()[:500]
        if action == "decline":
            if not note:
                return Response({"detail": "Give a reason."}, status=400)
            req.status, req.office_note = "declined", note
            req.save()
        elif action == "approve":
            try:
                price = _money(Decimal(str(request.data.get("price"))))
                if price < 0:
                    raise ValueError
                approve(req, price, request.user, note)
            except (InvalidOperation, TypeError):
                return Response({"detail": "Enter a price."}, status=400)
            except ValueError as e:
                return Response({"detail": str(e) or "Enter a price."}, status=400)
        else:
            return Response({"detail": "Unknown action"}, status=400)
        notify_client(project, _phase_of(req.product), title=f"Upgrade request {req.status}: {req.product.name}",
                      body=note)
        return Response(_row(req))


class UpgradeInboxView(APIView):
    """Every pending request across the projects this staff member can open."""

    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        rows = SelectionUpgradeRequest.objects.filter(status="pending").select_related(
            "project", "product", "colour_finish").order_by("id")
        allowed, out = {}, []
        for r in rows:
            if r.project_id not in allowed:
                allowed[r.project_id] = _project(request, r.project_id) is not None
            if allowed[r.project_id]:
                out.append({**_row(r), "project_id": r.project_id, "project": r.project.title})
        return Response(out)
