"""Formal colour change after approval (requirements 4.8).

The office proposes it, the client signs it, and only then is anything changed. Issued
invoices are never edited: a higher price raises an additional invoice for the
difference, and a lower one is recorded as a numbered credit for the office to settle.
Products that are not made in the new colour block the change; nothing is substituted.
"""
from decimal import Decimal

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.projects.colour_rules import exceptions_for, is_excepted, line_finish
from apps.projects.models import (
    AuditLog, CatalogProductVariant, ColourChange, ColourFinish, ProjectColourSelection,
    ProjectInvoiceLine, ReyproProject, SelectionCategoryItem,
)
from apps.projects.office_views import IsOffice
from apps.projects.pricing import _money, gst_rate, phase_pricing_mode, resolve_selection, split_gst

MOVING = ("ordered", "delivered", "installed", "completed")


def description(finish, group) -> str:
    return f"Colour: {finish.name} ({group.name})"


def settled_descriptions(project) -> set[str]:
    """Colours already settled by a signed change, so no later invoice bills them in full."""
    return {description(c.new_finish, c.group) for c in
            ColourChange.objects.filter(project=project, status="applied").select_related("new_finish", "group")}


def quote(project, group_id, finish_id) -> dict:
    """What the change would do. Raises ValueError when it cannot be done."""
    pcs = (ProjectColourSelection.objects.filter(project=project, colour_group_id=group_id)
           .select_related("colour_group", "colour_finish").first())
    if pcs is None or not pcs.is_locked:
        raise ValueError("That colour is not approved yet. Change it the normal way.")
    group = pcs.colour_group
    finish = ColourFinish.objects.filter(pk=finish_id, group=group, is_active=True).first()
    if finish is None or finish.pk == pcs.colour_finish_id:
        raise ValueError("Choose a different colour from the same group.")
    if group.linked_groups.filter(project_selections__project=project).exists():
        raise ValueError("This colour is shared with a linked group, which cannot be changed here yet.")
    resolved = resolve_selection(project, colour=finish)
    if resolved["state"] == "unavailable":
        raise ValueError(f"{finish.name} is not part of this package.")
    old_lump = _money(pcs.lump_sum_charged)
    new_lump = _money(resolved["unit_price_inc_gst"] or 0)
    if old_lump > 0 and not ProjectInvoiceLine.objects.filter(
            invoice__project=project, line_type="colour",
            description=description(pcs.colour_finish, group)).exclude(invoice__status="void").exists() \
            and description(pcs.colour_finish, group) not in settled_descriptions(project):
        raise ValueError("Raise the invoice for the current colour first.")

    exceptions = exceptions_for(project)
    items = (SelectionCategoryItem.objects.filter(
        project=project, selection_category_id__in=group.categories.values_list("id", flat=True),
        catalog_product__isnull=False,
    ).exclude(selection_status="cancelled").select_related("colour_finish", "catalog_product", "selection_category")
        .order_by("id"))
    lines, missing = [], []
    for item in items:
        if not line_finish(item) or is_excepted(item, exceptions):
            continue
        if item.selection_status in MOVING:
            raise ValueError(f"{item.name} is already {item.selection_status}, so the colour cannot change.")
        if not item.is_approved:
            raise ValueError("Approve or remove the open selection changes first.")
        variants = CatalogProductVariant.objects.filter(
            product_id=item.catalog_product_id, is_active=True, colour_finish__isnull=False)
        variant = variants.filter(colour_finish=finish).first()
        price = resolve_selection(project, product=item.catalog_product, variant=variant, colour=finish)
        if (variants.exists() and variant is None) or price["state"] == "unavailable":
            missing.append(item.name)
            continue
        old_unit = _money(item.unit_price or 0)
        priced = phase_pricing_mode(project, item.phase) == "package_priced" and item.price_source != "manual"
        new_unit = _money(price["unit_price_inc_gst"] or 0) if priced else old_unit
        lines.append({
            "id": item.id, "name": item.name, "location": item.location or "",
            "quantity": float(item.quantity or 1), "old_unit": float(old_unit), "new_unit": float(new_unit),
            "variant_id": variant.id if variant else None,
        })
    if missing:
        raise ValueError(f"Not available in {finish.name}: {', '.join(missing)}. "
                         "Replace those items before changing the colour.")
    model = sum((_money((Decimal(str(x["new_unit"])) - Decimal(str(x["old_unit"]))) * Decimal(str(x["quantity"])))
                 for x in lines), Decimal("0"))
    return {
        "group": group.name, "old_colour": pcs.colour_finish.name, "old_finish_id": pcs.colour_finish_id,
        "new_colour": finish.name, "old_lump": float(old_lump), "new_lump": float(new_lump),
        "lines": lines, "model_difference": float(model), "total": float(new_lump - old_lump + model),
    }


@transaction.atomic
def propose(project, group_id, finish_id, reason: str, actor) -> ColourChange:
    if not reason:
        raise ValueError("Give a reason for the change.")
    ReyproProject.objects.select_for_update().get(pk=project.pk)  # one pending change per group
    if ColourChange.objects.filter(project=project, group_id=group_id, status="pending").exists():
        raise ValueError("A change for this colour is already waiting for the client.")
    q = quote(project, group_id, finish_id)
    if q["total"] > 0 and gst_rate(project) is None:
        raise ValueError("Set the GST rate first.")
    change = ColourChange.objects.create(
        project=project, group_id=group_id, old_finish_id=q["old_finish_id"], new_finish_id=finish_id,
        reason=reason, amount=_money(q["total"]), quote=q, created_by=actor)
    _log(actor, change, "colour.change_proposed")
    from apps.projects.notify import notify_client
    notify_client(project, "internal", title="A colour change needs your signature", link="/client/variations")
    return change


@transaction.atomic
def sign(change_id: int, project, typed_name: str, actor) -> ColourChange:
    if not typed_name:
        raise ValueError("Type your full name to sign.")
    change = get_object_or_404(ColourChange.objects.select_for_update(), pk=change_id, project=project)
    if change.status != "pending":
        raise ValueError("This change is no longer waiting for a signature.")
    q = quote(project, change.group_id, change.new_finish_id)
    if q != change.quote:
        raise ValueError("Prices or selections have changed. Ask our office to send the change again.")

    finish, rate = change.new_finish, gst_rate(project)
    for row in q["lines"]:
        item = SelectionCategoryItem.objects.select_for_update().get(pk=row["id"], project=project)
        item.colour_finish, item.colour, item.catalog_variant_id = finish, finish.name, row["variant_id"]
        if row["new_unit"] != row["old_unit"]:
            price = _money(row["new_unit"])
            parts = split_gst(price, rate)
            item.unit_price, item.unit_price_ex_gst, item.unit_gst = price, parts["ex_gst"], parts["gst"]
            item.price_state = "upgrade" if price > 0 else "included"
        item.save()
    ProjectColourSelection.objects.filter(project=project, colour_group=change.group).update(
        colour_finish=finish, lump_sum_charged=_money(q["new_lump"]), acknowledged_at=timezone.now())

    if change.amount > 0:
        from apps.projects.invoicing import create_invoice_from_breakdown
        difference = q["new_lump"] - q["old_lump"]
        change.invoice = create_invoice_from_breakdown(project, {
            "total_incl_gst": q["total"], "colour_total": difference, "model_total": q["model_difference"],
            "colour_lines": [{"colour": finish.name, "group": change.group.name, "lump_sum": difference}],
            "model_lines": [{
                "id": x["id"], "name": f"{x['name']} (colour change)", "location": x["location"],
                "quantity": x["quantity"], "unit": x["new_unit"] - x["old_unit"],
                "total": round((x["new_unit"] - x["old_unit"]) * x["quantity"], 2),
            } for x in q["lines"] if x["new_unit"] != x["old_unit"]],
        }, actor=actor)
    change.status, change.signed_name, change.signed_at = "applied", typed_name[:120], timezone.now()
    change.save()
    _log(actor, change, "colour.change_signed")
    return change


def _log(actor, change, action):
    AuditLog.objects.create(
        actor=actor, project=change.project, action=action, entity_type="ColourChange",
        entity_id=str(change.pk), after={"total": str(change.amount)}, reason=change.reason)


def as_dict(c: ColourChange) -> dict:
    return {
        "id": c.id, "status": c.status, "group": c.quote["group"], "old_colour": c.quote["old_colour"],
        "new_colour": c.quote["new_colour"], "total": float(c.amount), "reason": c.reason,
        "signed_name": c.signed_name, "invoice_number": c.invoice.invoice_number if c.invoice else "",
        "credit_number": f"CN-{c.id:05d}" if c.status == "applied" and c.amount < 0 else "",
    }


def _changes(project) -> list[dict]:
    qs = ColourChange.objects.filter(project=project).select_related("invoice").order_by("-id")
    return [as_dict(c) for c in qs]


def _bad(exc):
    return Response({"detail": str(exc)}, status=400)


class OfficeColourChangeView(APIView):
    """GET approved colours and changes. POST {action?: cancel, id} or {group_id, colour_finish_id, reason}."""

    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request, pk):
        project = get_object_or_404(ReyproProject, pk=pk)
        groups = [{
            "group_id": s.colour_group_id, "name": s.colour_group.name, "current": s.colour_finish.name,
            "options": [{"id": f.id, "name": f.name} for f in
                        s.colour_group.finishes.filter(is_active=True).exclude(pk=s.colour_finish_id)],
        } for s in ProjectColourSelection.objects.filter(project=project, is_locked=True)
            .select_related("colour_group", "colour_finish")]
        return Response({"groups": groups, "changes": _changes(project)})

    def post(self, request, pk):
        project = get_object_or_404(ReyproProject, pk=pk)
        data = request.data
        try:
            if data.get("action") == "cancel":
                changed = ColourChange.objects.filter(
                    pk=int(data.get("id")), project=project, status="pending").update(status="cancelled")
                if not changed:
                    raise ValueError("There is nothing to cancel.")
            else:
                propose(project, int(data.get("group_id")), int(data.get("colour_finish_id")),
                        str(data.get("reason") or "").strip()[:500], request.user)
        except (TypeError, ValueError) as exc:
            return _bad(exc)
        return self.get(request, pk)


class ClientColourChangeView(APIView):
    """GET the client's colour changes. POST {id, typed_name} signs one."""

    permission_classes = [permissions.IsAuthenticated]

    def _project(self, request, pk):
        return get_object_or_404(ReyproProject, pk=pk, client=request.user, is_active=True)

    def get(self, request, pk):
        return Response({"changes": _changes(self._project(request, pk))})

    def post(self, request, pk):
        project = self._project(request, pk)
        try:
            sign(int(request.data.get("id")), project,
                 str(request.data.get("typed_name") or "").strip(), request.user)
        except (TypeError, ValueError) as exc:
            return _bad(exc)
        return Response({"changes": _changes(project), "message": "Colour change signed."})
