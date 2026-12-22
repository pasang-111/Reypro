"""
M11 Dashboards, reports, audit viewer, Legacy Data Assistant.
"""
from __future__ import annotations

from django.db.models import Count, Q, Sum
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.projects.models import (
    ReyproProject, SelectionCategoryItem, ProjectInvoice, ProjectContract,
    VariationOrder, AuditLog, ProjectPhase, WorkflowEvent, InclusionPackage,
    SystemSetting, ApprovalStage,
)
from apps.projects.office_views import IsOffice
from apps.projects.models import ProjectStage, STAGE_ORDER


class OfficeDashboardView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        active_projects = ReyproProject.objects.filter(is_active=True).count()
        selections_in_progress = SelectionCategoryItem.objects.filter(is_approved=False).values("project").distinct().count()
        waiting_approval = 0
        try:
            waiting_approval = ApprovalStage.objects.filter(status__in=["submitted", "under_review"]).count()
        except Exception:
            pass
        unpaid = ProjectInvoice.objects.filter(status__in=["issued", "partially_paid", "overdue", "pending"]).count()
        active_contracts = ProjectContract.objects.filter(status="active").count()
        overdue_phases = ProjectPhase.objects.filter(
            status__in=["in_progress", "submitted"],
            planned_end__lt=timezone.now().date(),
        ).count() if hasattr(ProjectPhase, "objects") else 0

        return Response({
            "cards": [
                {"key": "active_projects", "label": "Active projects", "value": active_projects, "href": "/admin/projects"},
                {"key": "selections_in_progress", "label": "Selections in progress", "value": selections_in_progress, "href": "/admin/approvals"},
                {"key": "waiting_approval", "label": "Waiting for approval", "value": waiting_approval, "href": "/admin/approvals"},
                {"key": "unpaid_invoices", "label": "Unpaid invoices", "value": unpaid, "href": "/admin/invoices"},
                {"key": "active_contracts", "label": "Active contracts", "value": active_contracts, "href": "/admin/contracts"},
                {"key": "overdue_phases", "label": "Overdue phases (SLA)", "value": overdue_phases, "href": "/admin/workflows"},
            ],
            "empty": active_projects == 0,
        })


class ReportsView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        kind = request.query_params.get("kind", "overview")
        if kind == "selection_integrity":
            # One query for the Integrity page, which otherwise asked for each project in turn
            from apps.projects.phase_utils import normalize_phase

            rows = SelectionCategoryItem.objects.order_by("-project__updated_at", "id").values(
                "id", "project_id", "project__title", "name", "phase", "unit_price", "price_state",
                "price_source", "package_code", "is_approved", "is_custom_item", "catalog_product_id",
            )[:5000]
            lines = []
            for r in rows:
                r["project"] = r.pop("project_id")
                r["project_title"] = r.pop("project__title")
                r["catalog_product"] = r.pop("catalog_product_id")
                r["phase"] = normalize_phase(r["phase"])
                lines.append(r)
            return Response({"lines": lines})
        if kind == "selections_by_status":
            approved = SelectionCategoryItem.objects.filter(is_approved=True).count()
            pending = SelectionCategoryItem.objects.filter(is_approved=False).count()
            return Response({"approved": approved, "pending": pending})
        if kind == "upgrade_revenue":
            total = ProjectInvoice.objects.aggregate(s=Sum("total_incl_gst"))["s"] or 0
            return Response({"invoice_total_incl_gst": float(total)})
        if kind == "contracts_with_exceptions":
            from apps.projects.models import ProjectContractException
            ids = ProjectContractException.objects.values_list("contract_id", flat=True).distinct()
            return Response({"contract_ids": list(ids), "count": len(set(ids))})
        if kind == "time_in_phase":
            # simple counts from events
            events = WorkflowEvent.objects.order_by("-created_at")[:100]
            return Response({
                "recent_events": [
                    {"project_id": e.project_id, "action": e.action, "from": e.from_status, "to": e.to_status, "at": e.created_at}
                    for e in events
                ]
            })
        return Response({
            "kinds": ["selections_by_status", "upgrade_revenue", "contracts_with_exceptions", "time_in_phase"],
        })


class AuditLogView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        qs = AuditLog.objects.select_related("actor", "project").order_by("-created_at")
        entity = request.query_params.get("entity_type")
        project_id = request.query_params.get("project")
        if entity:
            qs = qs.filter(entity_type=entity)
        if project_id:
            qs = qs.filter(project_id=project_id)
        qs = qs[:100]
        return Response([
            {
                "id": a.id,
                "action": a.action,
                "entity_type": a.entity_type,
                "entity_id": a.entity_id,
                "project_id": a.project_id,
                "actor": getattr(a.actor, "email", None),
                "before": a.before,
                "after": a.after,
                "reason": a.reason,
                "created_at": a.created_at,
            }
            for a in qs
        ])


class LegacyDataAssistantView(APIView):
    """
    Map legacy stage keys / package strings without inventing content.
    Steps are dry-run by default; commit only when unmapped == 0 or force.
    """
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        # Step 1: legacy stage keys found
        stage_keys = list(
            ReyproProject.objects.exclude(current_stage="")
            .values_list("current_stage", flat=True)
            .distinct()
        )
        try:
            stage_keys += list(ApprovalStage.objects.values_list("stage_key", flat=True).distinct())
        except Exception:
            pass
        stage_keys = sorted(set(stage_keys))

        packages = list(
            ReyproProject.objects.exclude(inclusion_package="")
            .values_list("inclusion_package", flat=True)
            .distinct()
        )
        admin_packages = list(InclusionPackage.objects.filter(is_active=True).values("id", "code", "name"))

        return Response({
            "step1_legacy_stage_keys": stage_keys,
            "step2_legacy_package_strings": packages,
            "admin_packages": admin_packages,
            "published_workflows": list(
                __import__("apps.projects.models", fromlist=["WorkflowTemplate"])
                .WorkflowTemplate.objects.filter(status="published")
                .values("id", "name", "version")
            ),
            "hint": "Provide mappings in POST; unmapped items are listed never dropped.",
        })

    def post(self, request):
        stage_map = request.data.get("stage_map") or {}  # legacy_key -> phase_key
        package_map = request.data.get("package_map") or {}  # legacy_string -> package_code
        dry_run = str(request.data.get("dry_run", "true")).lower() in ("1", "true", "yes")

        unmapped_stages = []
        unmapped_packages = []
        mapped_projects = []

        for p in ReyproProject.objects.all():
            info = {"project_id": p.id, "title": p.title}
            if p.current_stage and p.current_stage not in stage_map:
                unmapped_stages.append(p.current_stage)
            if p.inclusion_package and p.inclusion_package not in package_map and p.inclusion_package:
                # if already a real package code, ok
                if not InclusionPackage.objects.filter(code=p.inclusion_package).exists():
                    unmapped_packages.append(p.inclusion_package)
            info["mapped_stage"] = stage_map.get(p.current_stage)
            info["mapped_package"] = package_map.get(p.inclusion_package) or (
                p.inclusion_package if InclusionPackage.objects.filter(code=p.inclusion_package).exists() else None
            )
            mapped_projects.append(info)

        unmapped_stages = sorted(set(unmapped_stages))
        unmapped_packages = sorted(set(unmapped_packages))
        report = {
            "dry_run": dry_run,
            "project_count": len(mapped_projects),
            "unmapped_stages": unmapped_stages,
            "unmapped_packages": unmapped_packages,
            "projects": mapped_projects[:50],
        }

        if dry_run:
            return Response(report)

        if unmapped_stages or unmapped_packages:
            if not request.data.get("force"):
                return Response({
                    **report,
                    "detail": "Unmapped items remain. Map them or pass force=true (still will not invent content for unmapped).",
                }, status=400)

        # Commit: create draft contracts marked migrated for mapped packages only
        from apps.projects.models import ProjectContract
        created = 0
        for p in ReyproProject.objects.all():
            code = package_map.get(p.inclusion_package) or (
                p.inclusion_package if InclusionPackage.objects.filter(code=p.inclusion_package).exists() else None
            )
            if not code:
                continue
            pkg = InclusionPackage.objects.filter(code=code).first()
            if not pkg:
                continue
            if ProjectContract.objects.filter(project=p, status="active").exists():
                continue
            if ProjectContract.objects.filter(project=p, source_migrated=True).exists():
                continue
            ProjectContract.objects.create(
                project=p,
                version=1,
                status="draft",
                inclusion_package=pkg,
                source_migrated=True,
                notes="migrated - verify",
                created_by=request.user,
            )
            created += 1
            AuditLog.objects.create(
                actor=request.user, action="legacy.migrate_contract",
                entity_type="ProjectContract", entity_id=str(p.id),
                project=p, after={"package": code, "status": "draft"},
            )

        report["contracts_created_draft"] = created
        report["dry_run"] = False
        return Response(report)


class ConfidentialityCrawlerMetaView(APIView):
    """Documents client endpoint field policy for tests."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    FORBIDDEN_KEY_RE = r"supplier|cost|margin|other_package|internal"
    CLIENT_PRODUCT_WHITELIST = [
        "id", "name", "brand", "description", "images", "state", "badge",
        "price_inc_gst", "unit_price", "inclusion", "is_upgrade", "package_tier",
        "variant_id", "is_available", "colour", "finish", "specs", "wels",
    ]

    def get(self, request):
        return Response({
            "forbidden_key_pattern": self.FORBIDDEN_KEY_RE,
            "client_product_whitelist": self.CLIENT_PRODUCT_WHITELIST,
            "note": "Client serializers must use explicit whitelists; crawler tests fail on forbidden keys.",
        })
