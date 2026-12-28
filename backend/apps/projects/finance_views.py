"""
M10 Deadlines, claim schedules, payments summary, notification templates (admin-configured).
"""
from __future__ import annotations

from decimal import Decimal
from django.db import models
from django.utils import timezone
from rest_framework import permissions, serializers, viewsets, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.decorators import action

from apps.projects.models import (
    ReyproProject, ProjectInvoice, ProjectInvoiceLine, SystemSetting, AuditLog,
)
from apps.projects.office_views import IsOffice
from apps.projects.pricing import gst_rate, variation_breakdown, generate_invoice_from_variation


# ---- Lightweight models stored via SystemSetting JSON when full models not migrated ----
# Full Deadline/ClaimSchedule models appended if not present; use settings JSON as fallback.

class DeadlineTemplateView(APIView):
    """CRUD-ish list of deadline templates stored in SystemSetting key deadline_templates."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    KEY = "deadline_templates"

    def get(self, request):
        from apps.projects.models import SystemSetting
        data = SystemSetting.get(self.KEY, default=[]) or []
        return Response({"templates": data})

    def put(self, request):
        from apps.projects.models import SystemSetting
        templates = request.data.get("templates")
        if not isinstance(templates, list):
            return Response({"detail": "templates must be a list"}, status=400)
        SystemSetting.set(self.KEY, templates, value_type="json", user=request.user)
        AuditLog.objects.create(
            actor=request.user, action="deadline_templates.update",
            entity_type="SystemSetting", entity_id=self.KEY,
            after={"count": len(templates)},
        )
        return Response({"templates": templates})


class ClaimScheduleView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]
    KEY = "claim_schedule_templates"

    def get(self, request):
        from apps.projects.models import SystemSetting
        data = SystemSetting.get(self.KEY, default=[]) or []
        return Response({"templates": data})

    def put(self, request):
        from apps.projects.models import SystemSetting
        templates = request.data.get("templates")
        if not isinstance(templates, list):
            return Response({"detail": "templates must be a list"}, status=400)
        # each: {name, stages: [{label, percent}]}
        for t in templates:
            stages = t.get("stages") or []
            total = sum(float(s.get("percent") or 0) for s in stages)
            if stages and abs(total - 100) > 0.01:
                return Response({"detail": f"Stages for '{t.get('name')}' must sum to 100% (got {total})"}, status=400)
        SystemSetting.set(self.KEY, templates, value_type="json", user=request.user)
        return Response({"templates": templates})


class NotificationTemplateView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]
    KEY = "notification_templates"

    def get(self, request):
        from apps.projects.models import SystemSetting
        data = SystemSetting.get(self.KEY, default={}) or {}
        return Response({"templates": data})

    def put(self, request):
        from apps.projects.models import SystemSetting
        templates = request.data.get("templates")
        if not isinstance(templates, dict):
            return Response({"detail": "templates must be an object keyed by event"}, status=400)
        SystemSetting.set(self.KEY, templates, value_type="json", user=request.user)
        return Response({"templates": templates})


class ProjectInvoicesView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request, pk):
        try:
            project = ReyproProject.objects.get(pk=pk)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        invs = ProjectInvoice.objects.filter(project=project).order_by("-id")
        return Response([
            {
                "id": i.id,
                "status": i.status,
                "total_incl_gst": float(getattr(i, "total_incl_gst", 0) or 0),
                "package_tier": getattr(i, "package_tier", ""),
                "created_at": getattr(i, "created_at", None),
            }
            for i in invs
        ])

    def post(self, request, pk):
        """Generate draft invoice from current variation snapshot."""
        try:
            project = ReyproProject.objects.get(pk=pk)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        if gst_rate() is None:
            return Response({"detail": "Set GST rate first"}, status=400)
        from apps.projects.invoicing import approved_docs_done, invoice_dict, open_invoice_for_phase
        if not approved_docs_done(project):
            return Response({"detail": "Approve the Approved Docs stage before invoicing."}, status=400)
        phase = (request.data.get("phase") or "internal") if isinstance(request.data, dict) else "internal"
        issue = bool(request.data.get("issue", True)) if isinstance(request.data, dict) else True
        from apps.projects.models import SelectionPhaseRun
        if SelectionPhaseRun.objects.filter(project=project, phase=phase, client_signed_at__isnull=True).exists():
            return Response({"detail": "The client has not signed this phase yet."}, status=400)
        try:
            inv = generate_invoice_from_variation(project, actor=request.user, stage_key=phase, issue=issue)
        except ValueError as e:
            return Response({"detail": str(e)}, status=400)
        from apps.projects.models import SelectionPhaseRun
        run = SelectionPhaseRun.objects.filter(project=project, phase=phase).first()
        if run and run.invoice_id is None and run.status == "approved":
            run.invoice = inv
            run.status = "awaiting_payment"
            run.save(update_fields=["invoice", "status", "updated_at"])
        return Response(invoice_dict(inv), status=201)


class XeroStatusView(APIView):
    """Xero connection status scaffold — see SETUP_XERO.md."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        from apps.projects.models import SystemSetting
        connected = bool(SystemSetting.get("xero_tenant_id"))
        return Response({
            "connected": connected,
            "tenant_id": SystemSetting.get("xero_tenant_id"),
            "last_sync": SystemSetting.get("xero_last_sync"),
            "setup_doc": "SETUP_XERO.md",
            "message": None if connected else "Connect Xero from Settings when credentials are configured.",
        })
