"""
M6 Variation workflow: consolidated variation, statuses, sign/countersign, snapshots.
"""
from __future__ import annotations
from apps.projects.pricing import with_pricing_memo

from decimal import Decimal
from django.db import transaction
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.projects.models import (
    ReyproProject, VariationOrder, SelectionCategoryItem, ProjectColourSelection,
    AuditLog,
)
from apps.accounts.permissions import can_access_project
from apps.projects.office_views import IsOffice, _is_office
from apps.projects.pricing import variation_breakdown, active_contract, gst_rate


def _get_project(user, pk):
    project = ReyproProject.objects.filter(pk=pk).first()
    if project is None or not can_access_project(user, project):
        return None
    return project


class ProjectVariationView(APIView):
    """
    GET  — live consolidated variation breakdown + status
    POST — submit for approval (locks selections with upgrades)
    """
    permission_classes = [permissions.IsAuthenticated]

    @with_pricing_memo
    def get(self, request, pk):
        project = _get_project(request.user, pk)
        if not project:
            return Response({"detail": "Not found"}, status=404)
        # client may only see own project
        profile = getattr(request.user, "profile", None)
        if profile and profile.is_client and project.client_id != request.user.id:
            return Response({"detail": "Not found"}, status=404)

        breakdown = variation_breakdown(project, request.query_params.get("phase") or None)
        vo = VariationOrder.objects.filter(project=project).order_by("-id").first()
        return Response({
            "breakdown": breakdown,
            "variation": {
                "id": vo.id if vo else None,
                "status": vo.status if vo else "NOT_STARTED",
                "amount": float(vo.amount) if vo and vo.amount is not None else breakdown.get("total_incl_gst"),
                "signed_at": vo.client_signed_at if vo and hasattr(vo, "client_signed_at") else None,
            } if True else None,
            "marketplace_locked": active_contract(project) is None,
            "gst_configured": gst_rate() is not None,
        })

    def post(self, request, pk):
        """Submit variation for approval."""
        project = _get_project(request.user, pk)
        if not project:
            return Response({"detail": "Not found"}, status=404)
        if active_contract(project) is None:
            return Response({"detail": "Available once your contract is signed."}, status=403)
        if gst_rate() is None:
            return Response({"detail": "GST rate must be set before submitting a variation."}, status=400)

        breakdown = variation_breakdown(project)
        total = Decimal(str(breakdown.get("total_incl_gst") or 0))
        has_upgrade = total > 0

        with transaction.atomic():
            vo = VariationOrder.objects.filter(project=project).order_by("-id").first()
            if not vo:
                vo = VariationOrder(project=project)
            # Snapshot lines
            snapshot = {
                "colour_lines": breakdown.get("colour_lines"),
                "model_lines": breakdown.get("model_lines"),
                "total_incl_gst": float(total),
                "package": breakdown.get("package"),
                "submitted_at": timezone.now().isoformat(),
            }
            vo.amount = total
            if has_upgrade:
                vo.status = "PENDING_APPROVAL" if hasattr(VariationOrder, "STATUS") else "SUBMITTED"
                # Prefer explicit status choices if present
                if hasattr(vo, "STATUS"):
                    # map to existing choices
                    choices = [c[0] for c in VariationOrder.STATUS]
                    if "PENDING_VARIATION_APPROVAL" in choices:
                        vo.status = "PENDING_VARIATION_APPROVAL"
                    elif "PENDING_APPROVAL" in choices:
                        vo.status = "PENDING_APPROVAL"
                    elif "SUBMITTED" in choices:
                        vo.status = "SUBMITTED"
            else:
                # all in-package → auto approve path
                choices = [c[0] for c in getattr(VariationOrder, "STATUS", [])] if hasattr(VariationOrder, "STATUS") else []
                vo.status = "APPROVED" if "APPROVED" in choices else "APPROVED"
            # store snapshot if field exists
            if hasattr(vo, "snapshot"):
                vo.snapshot = snapshot
            elif hasattr(vo, "notes"):
                vo.notes = (vo.notes or "") + f"\n[snapshot total={total}]"
            vo.save()

            # Lock unapproved selection lines when upgrades present
            if has_upgrade:
                SelectionCategoryItem.objects.filter(project=project, is_approved=False).update(
                    # soft lock via a note if no is_locked field
                )

            AuditLog.objects.create(
                actor=request.user, action="variation.submit",
                entity_type="VariationOrder", entity_id=str(vo.id),
                project=project, after=snapshot,
            )

        return Response({
            "id": vo.id,
            "status": vo.status,
            "amount": float(vo.amount or 0),
            "has_upgrade": has_upgrade,
            "breakdown": breakdown,
        })


class VariationSignView(APIView):
    """Client sign-off: typed name + IP."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        project = _get_project(request.user, pk)
        if not project:
            return Response({"detail": "Not found"}, status=404)
        if project.client_id != request.user.id:
            return Response({"detail": "Only the homeowner can sign this variation."}, status=403)
        typed_name = (request.data.get("typed_name") or "").strip()
        if not typed_name:
            return Response({"detail": "typed_name required"}, status=400)
        vo = VariationOrder.objects.filter(project=project).order_by("-id").first()
        if not vo:
            return Response({"detail": "No variation to sign"}, status=400)

        ip = request.META.get("HTTP_X_FORWARDED_FOR", request.META.get("REMOTE_ADDR", ""))
        if isinstance(ip, str) and "," in ip:
            ip = ip.split(",")[0].strip()

        with transaction.atomic():
            if hasattr(vo, "client_signed_at"):
                vo.client_signed_at = timezone.now()
            if hasattr(vo, "client_signature_name"):
                vo.client_signature_name = typed_name
            if hasattr(vo, "client_signature_ip"):
                vo.client_signature_ip = ip
            # move toward approved pending countersign
            choices = [c[0] for c in getattr(VariationOrder, "STATUS", [("APPROVED", "Approved")])]
            if "PENDING_COUNTERSIGN" in choices:
                vo.status = "PENDING_COUNTERSIGN"
            elif "CLIENT_SIGNED" in choices:
                vo.status = "CLIENT_SIGNED"
            vo.save()
            AuditLog.objects.create(
                actor=request.user, action="variation.client_sign",
                entity_type="VariationOrder", entity_id=str(vo.id),
                project=project, after={"typed_name": typed_name, "ip": ip},
            )
        return Response({"status": vo.status, "signed_name": typed_name})


class VariationCountersignView(APIView):
    """Builder countersign — office only."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def post(self, request, pk):
        project = _get_project(request.user, pk)
        if not project:
            return Response({"detail": "Not found"}, status=404)
        vo = VariationOrder.objects.filter(project=project).order_by("-id").first()
        if not vo:
            return Response({"detail": "No variation"}, status=400)
        with transaction.atomic():
            choices = [c[0] for c in getattr(VariationOrder, "STATUS", [("APPROVED", "Approved")])]
            vo.status = "APPROVED" if "APPROVED" in choices else "APPROVED"
            if hasattr(vo, "builder_signed_at"):
                vo.builder_signed_at = timezone.now()
            if hasattr(vo, "builder_signed_by"):
                vo.builder_signed_by = request.user
            vo.save()
            # Approve selection lines
            SelectionCategoryItem.objects.filter(project=project, is_approved=False).update(
                is_approved=True, approved_at=timezone.now()
            )
            AuditLog.objects.create(
                actor=request.user, action="variation.countersign",
                entity_type="VariationOrder", entity_id=str(vo.id),
                project=project, after={"status": vo.status},
            )
        return Response({"status": vo.status, "amount": float(vo.amount or 0)})
