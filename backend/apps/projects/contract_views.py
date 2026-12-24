"""
M9 Contract tab: exceptions CRUD, amendment dry-run + apply, impact analysis.
"""
from __future__ import annotations

from decimal import Decimal
from django.db import transaction
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.projects.models import (
    ReyproProject, ProjectContract, ProjectContractException, InclusionPackage,
    PackageAvailability, SelectionCategoryItem, ProjectColourSelection, AuditLog,
)
from apps.projects.office_views import IsOffice
from apps.projects.pricing import resolve_selection, active_contract, variation_breakdown


class ContractExceptionsView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request, contract_id):
        try:
            c = ProjectContract.objects.get(pk=contract_id)
        except ProjectContract.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        rows = list(c.exceptions.all().order_by("-id"))
        return Response([
            {
                "id": e.id,
                "target_type": e.target_type,
                "target_id": e.target_id,
                "override": e.override,
                "custom_price_inc_gst": float(e.custom_price_inc_gst) if e.custom_price_inc_gst is not None else None,
                "reason": e.reason,
            }
            for e in rows
        ])

    def post(self, request, contract_id):
        try:
            c = ProjectContract.objects.get(pk=contract_id)
        except ProjectContract.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        data = request.data
        e = ProjectContractException.objects.create(
            contract=c,
            target_type=data.get("target_type"),
            target_id=int(data.get("target_id")),
            override=data.get("override"),
            custom_price_inc_gst=data.get("custom_price_inc_gst") or None,
            reason=data.get("reason") or "",
            approved_by=request.user,
        )
        AuditLog.objects.create(
            actor=request.user, action="contract.exception_add",
            entity_type="ProjectContractException", entity_id=str(e.id),
            project=c.project,
            after={"override": e.override, "target": f"{e.target_type}:{e.target_id}"},
        )
        return Response({"id": e.id}, status=201)

    def delete(self, request, contract_id):
        exc_id = request.query_params.get("id") or request.data.get("id")
        if not exc_id:
            return Response({"detail": "id required"}, status=400)
        deleted, _ = ProjectContractException.objects.filter(contract_id=contract_id, pk=exc_id).delete()
        return Response({"deleted": deleted})


class ContractAmendmentDryRunView(APIView):
    """
    POST { type, package_id?, reason, exceptions? } → impact report without applying.
    """
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def post(self, request, project_id):
        try:
            project = ReyproProject.objects.get(pk=project_id)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        contract = active_contract(project)
        if not contract:
            return Response({"detail": "No active contract"}, status=400)

        amend_type = request.data.get("type") or "package_change"
        reason = (request.data.get("reason") or "").strip()
        if not reason:
            return Response({"detail": "reason required"}, status=400)

        new_pkg = None
        if amend_type == "package_change":
            pkg_id = request.data.get("package_id")
            new_pkg = InclusionPackage.objects.filter(pk=pkg_id).first()
            if not new_pkg:
                return Response({"detail": "package_id required for package_change"}, status=400)

        impact = {
            "type": amend_type,
            "reason": reason,
            "from_package": contract.inclusion_package.code,
            "to_package": new_pkg.code if new_pkg else contract.inclusion_package.code,
            "from_version": contract.version,
            "to_version": contract.version + 1,
            "lines": [],
            "summary": {
                "unchanged": 0,
                "repriced": 0,
                "now_unavailable": 0,
                "now_included": 0,
                "approved_preserved": 0,
            },
        }

        # Analyse existing selection lines under new package by temporarily resolving
        # against a hypothetical package via PackageAvailability (not mutating contract)
        items = SelectionCategoryItem.objects.filter(project=project).select_related("catalog_product")
        for item in items:
            product = item.catalog_product
            if not product:
                continue
            old = resolve_selection(project, product=product)
            if new_pkg:
                row = PackageAvailability.objects.filter(
                    package=new_pkg, target_type="product", target_id=product.id
                ).first()
                if not row:
                    # check variants
                    from apps.projects.models import CatalogProductVariant
                    vids = list(CatalogProductVariant.objects.filter(product=product).values_list("id", flat=True))
                    vrow = PackageAvailability.objects.filter(
                        package=new_pkg, target_type="variant", target_id__in=vids, state__in=["included", "upgrade"]
                    ).first()
                    if vrow:
                        new_state = vrow.state
                        new_price = float(vrow.upgrade_price_inc_gst or 0) if vrow.state == "upgrade" else 0.0
                    else:
                        new_state = "unavailable"
                        new_price = None
                else:
                    new_state = row.state
                    new_price = float(row.upgrade_price_inc_gst or 0) if row.state == "upgrade" else 0.0
            else:
                new_state = old.get("state")
                new_price = old.get("unit_price_inc_gst")

            old_state = old.get("state")
            old_price = old.get("unit_price_inc_gst")
            change = "unchanged"
            if item.is_approved:
                change = "approved_preserved"
                impact["summary"]["approved_preserved"] += 1
            elif new_state == "unavailable" and old_state != "unavailable":
                change = "now_unavailable"
                impact["summary"]["now_unavailable"] += 1
            elif new_state == "included" and old_state == "upgrade":
                change = "now_included"
                impact["summary"]["now_included"] += 1
            elif new_price != old_price:
                change = "repriced"
                impact["summary"]["repriced"] += 1
            else:
                impact["summary"]["unchanged"] += 1

            impact["lines"].append({
                "selection_id": item.id,
                "name": item.name,
                "approved": bool(item.is_approved),
                "old_state": old_state,
                "old_price": old_price,
                "new_state": new_state,
                "new_price": new_price,
                "change": change,
            })

        before = variation_breakdown(project)
        impact["adjusted_contract_before"] = before.get("total_incl_gst")
        impact["requires_client_sign"] = amend_type in ("package_change", "price_adjustment", "scope_change")
        return Response(impact)


class ContractAmendmentApplyView(APIView):
    """Atomic apply after dry-run. Creates new contract version, supersedes old."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def post(self, request, project_id):
        try:
            project = ReyproProject.objects.get(pk=project_id)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        contract = active_contract(project)
        if not contract:
            return Response({"detail": "No active contract"}, status=400)

        reason = (request.data.get("reason") or "").strip()
        if not reason:
            return Response({"detail": "reason required"}, status=400)
        amend_type = request.data.get("type") or "package_change"
        new_pkg = contract.inclusion_package
        if amend_type == "package_change":
            pkg_id = request.data.get("package_id")
            new_pkg = InclusionPackage.objects.filter(pk=pkg_id).first()
            if not new_pkg:
                return Response({"detail": "package_id required"}, status=400)

        client_ack = request.data.get("client_acknowledgement") or {}
        if amend_type in ("package_change", "price_adjustment", "scope_change"):
            if not (client_ack.get("typed_name") and request.data.get("builder_countersigned")):
                return Response({
                    "detail": "Package/price amendments require client typed_name acknowledgement and builder_countersigned=true",
                }, status=400)

        with transaction.atomic():
            contract.status = "superseded"
            contract.save(update_fields=["status", "updated_at"])
            new_c = ProjectContract.objects.create(
                project=project,
                version=contract.version + 1,
                status="active",
                inclusion_package=new_pkg,
                contract_ref=contract.contract_ref,
                base_contract_price=contract.base_contract_price,
                gst_treatment=contract.gst_treatment,
                notes=f"Amendment from v{contract.version}: {reason}",
                signed_at=timezone.now(),
                created_by=request.user,
            )
            project.inclusion_package = new_pkg.code
            project.save(update_fields=["inclusion_package", "updated_at"])

            # Flag newly unavailable draft selections
            flagged = []
            for item in SelectionCategoryItem.objects.filter(project=project, is_approved=False):
                if item.catalog_product_id:
                    r = resolve_selection(project, product=item.catalog_product)
                    if r.get("state") == "unavailable":
                        flagged.append(item.id)
                        item.line_notes = (item.line_notes or "") + " [FLAGGED: unavailable after amendment]"
                        item.save(update_fields=["line_notes"])
                    elif r.get("unit_price_inc_gst") is not None and item.price_source != "manual":
                        item.unit_price = r["unit_price_inc_gst"]
                        item.save(update_fields=["unit_price"])

            AuditLog.objects.create(
                actor=request.user, action="contract.amend_apply",
                entity_type="ProjectContract", entity_id=str(new_c.id),
                project=project,
                before={"version": contract.version, "package": contract.inclusion_package.code},
                after={
                    "version": new_c.version,
                    "package": new_pkg.code,
                    "reason": reason,
                    "flagged_selection_ids": flagged,
                    "client_ack": client_ack,
                },
            )

        return Response({
            "contract_id": new_c.id,
            "version": new_c.version,
            "package": new_pkg.code,
            "flagged_unavailable": flagged,
            "status": "active",
        })
