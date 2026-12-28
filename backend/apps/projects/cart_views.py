"""
Client cart + approved inclusions.

The cart is simply the client's DRAFT selection lines across every phase, so it is
always in sync with the selection pickers (no second source of truth):

  GET    /api/client/projects/<pk>/cart/                 cart grouped by phase + totals
  POST   /api/client/projects/<pk>/cart/add/             one-click add (quiet: no office email)
  PATCH  /api/client/projects/<pk>/cart/<item_id>/       change quantity
  DELETE /api/client/projects/<pk>/cart/<item_id>/       remove a draft line
  POST   /api/client/projects/<pk>/cart/checkout/        submit every open phase in one go
  GET    /api/client/projects/<pk>/inclusions/           what has been approved for the client

Approve logic (per line, decided server-side from the contract package):
  * included  -> no charge; once the office approves, the line is final.
  * upgrade   -> office approves, client signs, upgrade invoice, then paid.
  A phase that is fully included skips signature / invoice / payment altogether.
"""
from __future__ import annotations

import logging
from decimal import Decimal

from apps.core import email_utils
from apps.projects.pricing import with_pricing_memo

from django.db import transaction
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .client_views import (
    ClientProjectSelectionsView,
    ContractRequired,
    PhaseClosed,
    ProductNotAvailable,
    SubcategoryLocked,
    UnavailableForPackage,
    _closed_phase_reason,
    _get_client_project,
    _release_reopened_approvals,
)
from .models import (
    ColourGroup, ProjectColourSelection, ProjectInvoiceLine, SelectionCategoryItem, SelectionPhaseRun,
)
from .serializers import SelectionCategoryItemSerializer

logger = logging.getLogger(__name__)

CART_STATUSES = ("draft", "changes_required")
IN_REVIEW_STATUSES = ("submitted", "awaiting_signature")
APPROVED_STATUSES = (
    "approved", "invoiced", "awaiting_payment", "partially_paid", "paid",
    "ready_to_order", "ordered", "delivered", "installed", "completed",
)
PHASE_LABEL = {"sof": "SOF & Windows", "internal": "Internal"}


def _d(v) -> Decimal:
    try:
        return Decimal(str(v or 0))
    except Exception:
        return Decimal("0")


def _items_qs(project):
    return (
        SelectionCategoryItem.objects.filter(project=project)
        .select_related("selection_category", "subcategory", "catalog_product", "colour_finish")
        .prefetch_related("images", "catalog_product__gallery_images")
        .order_by("sort_order", "id")
    )


def _lines(items, request):
    """Serialize items and add the derived inclusion state the UI needs."""
    data = SelectionCategoryItemSerializer(items, many=True, context={"request": request}).data
    out = []
    for item, row in zip(items, data):
        unit = _d(item.unit_price)
        state = (item.price_state or "").lower()
        if item.unit_price is None:
            state = "quote"  # not priced yet: never show it as "Included"
        elif state not in ("included", "upgrade"):
            state = "upgrade" if unit > 0 else "included"
        row = dict(row)
        row["state"] = state
        row["line_total"] = float(unit * _d(item.quantity)) if state == "upgrade" else 0.0
        row["colour_swatch"] = item.colour_finish.swatch if item.colour_finish_id else ""
        row["is_quote"] = bool(item.is_custom_item)
        out.append(row)
    return out


def _phase_of(row) -> str:
    return (row.get("phase") or "internal").lower()


def _runs(project) -> dict:
    return {r.phase: r for r in SelectionPhaseRun.objects.filter(project=project)}


def _colour_todo(project, items):
    """Colour groups that govern items in the cart but have no confirmed colour yet."""
    from apps.projects.pricing import colour_options_for_project

    cat_ids = set()
    for i in items:
        if i.selection_category_id:
            cat_ids.add(i.selection_category_id)
        if i.subcategory_id:
            cat_ids.add(i.subcategory_id)
    if not cat_ids:
        return []
    done = set(ProjectColourSelection.objects.filter(project=project).values_list("colour_group_id", flat=True))
    todo = []
    groups = (
        ColourGroup.objects.filter(is_active=True, categories__id__in=cat_ids)
        .exclude(id__in=done)
        .distinct()
    )
    for g in groups:
        if g.brand_id and g.brand_id != project.brand_id:
            continue
        if colour_options_for_project(project, group=g):
            todo.append({"group_id": g.id, "group_key": g.key, "group_name": g.name})
    return todo


@with_pricing_memo
def build_cart(project, request) -> dict:
    from apps.projects.pricing import active_contract, project_package, variation_breakdown
    from apps.projects.workflow import phase_access_for_project

    contract = active_contract(project)
    items = list(_items_qs(project))
    cart_items = [i for i in items if (i.selection_status or "draft") in CART_STATUSES and not i.is_approved]
    review_items = [i for i in items if i.selection_status in IN_REVIEW_STATUSES]

    access = {r["phase"]: r for r in phase_access_for_project(project)}
    runs = _runs(project)
    colour_todo = _colour_todo(project, cart_items) if cart_items else []

    by_phase: dict[str, list] = {}
    for row in _lines(cart_items, request):
        by_phase.setdefault(_phase_of(row), []).append(row)

    phases = []
    for ph, lines in by_phase.items():
        acc = access.get(ph) or {}
        locked = acc.get("state") == "locked"
        run = runs.get(ph)
        up = [l for l in lines if l["state"] == "upgrade"]
        quoted = sum(1 for l in lines if l["state"] == "quote")
        phases.append({
            "phase": ph,
            "label": PHASE_LABEL.get(ph, ph.title()),
            "run_status": run.status if run else "draft",
            "locked": locked,
            "lock_reason": acc.get("reason", "") if locked else "",
            "lines": lines,
            "included_count": len(lines) - len(up) - quoted,
            "quote_count": quoted,
            "upgrade_count": len(up),
            "upgrade_total": float(sum(_d(l["line_total"]) for l in up)),
            "needs_colour": [c for c in colour_todo] if ph == "internal" else [],
            "can_submit": bool(contract) and not locked and not (ph == "internal" and colour_todo),
        })
    phases.sort(key=lambda p: 0 if p["phase"] == "sof" else 1)

    # Colour charges already on an invoice are not owed again
    colour_total = 0.0
    try:
        billed = set(ProjectInvoiceLine.objects.filter(invoice__project=project, line_type="colour")
                     .exclude(invoice__status="void").values_list("description", flat=True))
        colour_total = float(sum(
            c["lump_sum"] for c in variation_breakdown(project).get("colour_lines", [])
            if f"Colour: {c['colour']} ({c['group']})" not in billed))
    except Exception:
        logger.exception("colour total failed for project %s", project.pk)
    all_lines = [l for p in phases for l in p["lines"]]
    upgrade_total = float(sum(_d(l["line_total"]) for l in all_lines if l["state"] == "upgrade"))
    return {
        "project_id": project.id,
        "package": project_package(project),
        "contract_active": contract is not None,
        "phases": phases,
        "totals": {
            "count": len(all_lines),
            "included_count": sum(1 for l in all_lines if l["state"] == "included"),
            "upgrade_count": sum(1 for l in all_lines if l["state"] == "upgrade"),
            "upgrade_total": upgrade_total,
            "colour_total": colour_total,
            "grand_total": upgrade_total + colour_total,
        },
        "in_review_count": len(review_items),
        "in_review": _lines(review_items, request),
        "colour_todo": colour_todo,
    }


class ClientCartView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        _release_reopened_approvals(project)
        return Response(build_cart(project, request))


class ClientCartAddView(APIView):
    """One-click add. Body: {catalog_product, variant?, colour_finish?, quantity?, phase?}.

    Adding another product to a category that already holds an unapproved choice replaces
    it (one product per category/subcategory) - the response says what was replaced.

    Quiet: no office email. Email only on checkout / stage submit.
    Returns a light payload by default; pass ?full=1 for the full cart (slower).
    """

    permission_classes = [IsAuthenticated]

    @with_pricing_memo  # an add never changes contract/price data, so read each once
    def post(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        _release_reopened_approvals(project)
        if not isinstance(request.data, dict) or not (
            request.data.get("catalog_product") or request.data.get("catalog_product_id")
        ):
            return Response({"detail": "catalog_product is required."}, status=status.HTTP_400_BAD_REQUEST)

        open_lines = SelectionCategoryItem.objects.filter(project=project, selection_status__in=CART_STATUSES)
        before = dict(open_lines.values_list("id", "name"))
        view = ClientProjectSelectionsView()
        view.request = request
        try:
            with transaction.atomic():
                item = view._create_item(project, dict(request.data))
        except SubcategoryLocked as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        except UnavailableForPackage as exc:
            return Response({"detail": str(exc)}, status=422)
        except ProductNotAvailable as exc:
            code = 403 if isinstance(exc, (ContractRequired, PhaseClosed)) else 422
            return Response({"detail": str(exc)}, status=code)
        if item is None:
            return Response({"detail": "Could not add this product."}, status=status.HTTP_400_BAD_REQUEST)

        after = set(open_lines.all().values_list("id", flat=True))
        replaced = [name for iid, name in before.items() if iid not in after]

        # Light response by default — full cart only when ?full=1
        want_full = str(request.query_params.get("full") or "").lower() in ("1", "true", "yes")

        row = SelectionCategoryItemSerializer(item, context={"request": request}).data
        unit = _d(item.unit_price)
        state = (item.price_state or "").lower()
        if item.unit_price is None:
            state = "quote"
        elif state not in ("included", "upgrade"):
            state = "upgrade" if unit > 0 else "included"
        row = dict(row)
        row["state"] = state
        row["line_total"] = float(unit * _d(item.quantity)) if state == "upgrade" else 0.0
        row["colour_swatch"] = item.colour_finish.swatch if item.colour_finish_id else ""
        row["is_quote"] = bool(item.is_custom_item)

        body = {"added": row, "replaced": replaced}
        if want_full:
            body["cart"] = build_cart(project, request)
        return Response(body, status=status.HTTP_201_CREATED)


class ClientCartItemView(APIView):
    permission_classes = [IsAuthenticated]

    def _item(self, request, pk, item_id):
        project = _get_client_project(request.user, pk)
        if not project:
            return None, None, Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        item = SelectionCategoryItem.objects.filter(project=project, pk=item_id).first()
        if not item:
            return project, None, Response({"detail": "Line not found."}, status=status.HTTP_404_NOT_FOUND)
        if item.is_approved or (item.selection_status or "draft") not in CART_STATUSES:
            return project, None, Response(
                {"detail": "This line is already with the office. Ask for changes to edit it."},
                status=status.HTTP_409_CONFLICT,
            )
        return project, item, None

    def patch(self, request, pk, item_id):
        return Response({"detail": "Quantities are set by the office from your plans."},
                        status=status.HTTP_403_FORBIDDEN)

    def delete(self, request, pk, item_id):
        project, item, err = self._item(request, pk, item_id)
        if err:
            return err
        phase = item.phase or "internal"
        item.delete()
        try:
            from apps.projects.selection_lifecycle import refresh_upgrade_flags
            run = SelectionPhaseRun.objects.filter(project=project, phase=phase).first()
            if run:
                refresh_upgrade_flags(run)
        except Exception:
            pass
        return Response(build_cart(project, request))


class ClientCartCheckoutView(APIView):
    """Submit every open phase in the cart with one click."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        from apps.projects.selection_lifecycle import submit_phase

        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        _release_reopened_approvals(project)
        wanted = request.data.get("phases") if isinstance(request.data, dict) else None
        cart = build_cart(project, request)
        submitted, errors = [], []
        for p in cart["phases"]:
            ph = p["phase"]
            if wanted and ph not in wanted:
                continue
            if p["needs_colour"]:
                names = ", ".join(c["group_name"] for c in p["needs_colour"])
                errors.append({"phase": ph, "detail": f"Pick your colour first: {names}.", "fix": "/client/colours"})
                continue
            reason = _closed_phase_reason(project, ph)
            if reason:
                errors.append({"phase": ph, "detail": reason})
                continue
            try:
                run = submit_phase(project, ph, actor=request.user, send_email=False)
            except ValueError as exc:
                errors.append({"phase": ph, "detail": str(exc)})
                continue
            submitted.append({
                "phase": ph,
                "status": run.status,
                "has_upgrades": run.has_upgrades,
                "skip_invoice": run.skip_invoice,
            })
        if submitted:
            email_utils.notify_selections_submitted(
                project, [s["phase"] for s in submitted], actor=request.user)
        body = {"submitted": submitted, "errors": errors, "cart": build_cart(project, request)}
        if not submitted:
            body["detail"] = " ".join(e["detail"] for e in errors) or "There is nothing new to submit."
        return Response(body, status=status.HTTP_200_OK if submitted else status.HTTP_400_BAD_REQUEST)


class ClientInclusionsView(APIView):
    """What the client has been approved for, by phase, plus what is still in review."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        from apps.projects.pricing import active_contract, project_confirmed_colours, project_package

        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        contract = active_contract(project)
        items = list(_items_qs(project))
        runs = _runs(project)

        def bucket(it):
            st = it.selection_status or "draft"
            if it.is_approved or st in APPROVED_STATUSES:
                return "approved"
            if st in IN_REVIEW_STATUSES:
                return "in_review"
            if st == "cancelled":
                return "cancelled"
            return "draft"

        phases: dict[str, dict] = {}
        for it, row in zip(items, _lines(items, request)):
            b = bucket(it)
            if b in ("draft", "cancelled"):
                continue
            ph = _phase_of(row)
            slot = phases.setdefault(ph, {
                "phase": ph,
                "label": PHASE_LABEL.get(ph, ph.title()),
                "run_status": runs[ph].status if ph in runs else "",
                "approved": [],
                "in_review": [],
            })
            slot[b].append(row)

        out = []
        for ph in sorted(phases, key=lambda x: 0 if x == "sof" else 1):
            slot = phases[ph]
            slot["approved_included"] = sum(1 for l in slot["approved"] if l["state"] == "included")
            slot["approved_upgrade"] = sum(1 for l in slot["approved"] if l["state"] == "upgrade")
            slot["upgrade_total"] = float(sum(_d(l["line_total"]) for l in slot["approved"] if l["state"] == "upgrade"))
            out.append(slot)

        pkg = contract.inclusion_package if contract else None
        approved_all = [l for s in out for l in s["approved"]]
        return Response({
            "package": (
                {"code": pkg.code, "name": pkg.name, "theme_color": pkg.theme_color} if pkg else None
            ) or ({"code": project_package(project)} if project_package(project) else None),
            "contract": (
                {"ref": contract.contract_ref, "version": contract.version,
                 "signed_at": contract.signed_at, "status": contract.status}
                if contract else None
            ),
            "colours": project_confirmed_colours(project),
            "phases": out,
            "summary": {
                "approved_count": len(approved_all),
                "approved_included": sum(1 for l in approved_all if l["state"] == "included"),
                "approved_upgrade": sum(1 for l in approved_all if l["state"] == "upgrade"),
                "upgrade_total": float(sum(_d(l["line_total"]) for l in approved_all if l["state"] == "upgrade")),
                "in_review_count": sum(len(s["in_review"]) for s in out),
            },
        })
