"""
Office/admin portal API: packages, contracts, settings, readiness, pricing coverage.
Strictly portal-driven — no seeding.
"""
from decimal import Decimal, InvalidOperation

from django.db import transaction
from rest_framework import status, viewsets, permissions
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import Role
from apps.projects.models import (
    InclusionPackage, ProjectContract, ProjectContractException,
    PackageAvailability, SystemSetting, AuditLog, ReyproProject,
)
from apps.projects.pricing import pricing_coverage_report, active_contract, project_package


def _is_office(user):
    if not user or not user.is_authenticated:
        return False
    # is_staff is set on every staff account, so it must not grant office rights
    if user.is_superuser:
        return True
    profile = getattr(user, "profile", None)
    return bool(profile and profile.role in (Role.OFFICE, Role.ADMIN, Role.COORDINATOR))


class IsOffice(permissions.BasePermission):
    def has_permission(self, request, view):
        return _is_office(request.user)


class ReadinessView(APIView):
    """Permanent readiness checklist — dependency order, deep links, no auto-create."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        items = []

        def add(key, label, ok, href, detail=""):
            items.append({"key": key, "label": label, "ok": ok, "href": href, "detail": detail})

        brand_ok = False
        try:
            from apps.brands.models import CompanyBrand
            brand_ok = CompanyBrand.objects.filter(is_active=True).exists()
        except Exception:
            pass
        add("company", "Company / brand details", brand_ok, "/admin/brands")

        gst = SystemSetting.get("gst_rate")
        currency = SystemSetting.get("currency")
        add("gst", "GST rate", gst is not None, "/admin/settings", f"rate={gst}" if gst is not None else "not set")
        add("currency", "Currency", currency is not None, "/admin/settings", currency or "not set")

        pkg_count = InclusionPackage.objects.filter(is_active=True).count()
        add("packages", "Inclusion packages", pkg_count > 0, "/admin/packages", f"{pkg_count} active")

        from apps.projects.models import SelectionCategory, ColourGroup, ColourFinish, CatalogProduct, CatalogProductVariant
        cat_ok = SelectionCategory.objects.filter(is_active=True).exists()
        add("categories", "Categories / subcategories", cat_ok, "/admin/categories")

        colour_ok = ColourGroup.objects.filter(is_active=True).exists() and ColourFinish.objects.filter(is_active=True).exists()
        add("colours", "Colour groups + colours", colour_ok, "/admin/colours")

        try:
            from apps.projects.models import CatalogProduct  # suppliers may be on product
            prod_ok = CatalogProduct.objects.filter(is_active=True).exists()
        except Exception:
            prod_ok = False
        add("products", "Products + variants", prod_ok, "/admin/products")

        matrix_ok = PackageAvailability.objects.exists()
        add("matrix", "Package price / availability matrix", matrix_ok, "/admin/packages?tab=matrix")

        from apps.projects.models import WorkflowTemplate
        wf_ok = WorkflowTemplate.objects.filter(status="published").exists()
        add("workflow", "Published workflow template", wf_ok, "/admin/workflows")

        project_ok = ReyproProject.objects.filter(is_active=True).exists()
        add("project", "First project", project_ok, "/admin/projects")

        contract_ok = ProjectContract.objects.filter(status="active").exists()
        add("contract", "First active contract", contract_ok, "/admin/contracts")

        ready = all(i["ok"] for i in items)
        return Response({"ready": ready, "items": items})


class SystemSettingView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    KEYS = {
        "gst_rate": "decimal",
        "currency": "string",
        "company_name": "string",
        "company_abn": "string",
    }

    def get(self, request):
        out = {}
        for key, vtype in self.KEYS.items():
            out[key] = SystemSetting.get(key)
        return Response(out)

    def patch(self, request):
        data = request.data or {}
        updated = {}
        for key, vtype in self.KEYS.items():
            if key not in data:
                continue
            val = data[key]
            if key == "gst_rate" and val is not None and val != "":
                try:
                    val = Decimal(str(val))
                    if val < 0 or val > 1:
                        return Response({"detail": "gst_rate must be between 0 and 1 (e.g. 0.10)."}, status=400)
                except (InvalidOperation, TypeError):
                    return Response({"detail": "Invalid gst_rate."}, status=400)
            SystemSetting.set(key, val, value_type=vtype, user=request.user)
            updated[key] = SystemSetting.get(key)
            AuditLog.objects.create(
                actor=request.user, action="setting.update", entity_type="SystemSetting",
                entity_id=key, after={"value": str(val)},
            )
        return Response(updated)


class InclusionPackageViewSet(viewsets.ModelViewSet):
    permission_classes = [permissions.IsAuthenticated, IsOffice]
    queryset = InclusionPackage.objects.all()
    search_fields = ["code", "name"]
    ordering_fields = ["sort_order", "name", "created_at"]
    ordering = ["sort_order", "name"]

    def get_serializer_class(self):
        from rest_framework import serializers

        class S(serializers.ModelSerializer):
            class Meta:
                model = InclusionPackage
                fields = [
                    "id", "code", "name", "description", "theme_color",
                    "sort_order", "is_active", "created_at", "updated_at",
                ]
                read_only_fields = ["created_at", "updated_at"]
        return S

    def perform_create(self, serializer):
        obj = serializer.save()
        AuditLog.objects.create(
            actor=self.request.user, action="package.create",
            entity_type="InclusionPackage", entity_id=str(obj.id),
            after={"code": obj.code, "name": obj.name},
        )

    def perform_update(self, serializer):
        before = {"code": serializer.instance.code, "name": serializer.instance.name}
        obj = serializer.save()
        AuditLog.objects.create(
            actor=self.request.user, action="package.update",
            entity_type="InclusionPackage", entity_id=str(obj.id),
            before=before, after={"code": obj.code, "name": obj.name},
        )


class ProjectContractViewSet(viewsets.ModelViewSet):
    permission_classes = [permissions.IsAuthenticated, IsOffice]
    queryset = ProjectContract.objects.select_related("project", "inclusion_package").all()
    filterset_fields = ["project", "status", "inclusion_package"]
    ordering = ["-version"]

    def get_serializer_class(self):
        from rest_framework import serializers

        class S(serializers.ModelSerializer):
            package_code = serializers.CharField(source="inclusion_package.code", read_only=True)
            package_name = serializers.CharField(source="inclusion_package.name", read_only=True)

            class Meta:
                model = ProjectContract
                fields = [
                    "id", "project", "version", "status", "inclusion_package",
                    "package_code", "package_name", "contract_ref", "contract_date",
                    "signed_at", "base_contract_price", "gst_treatment", "gst_rate_override",
                    "notes",
                    "effective_from", "effective_to", "source_migrated",
                    "created_at", "updated_at",
                ]
                read_only_fields = ["version", "signed_at", "created_at", "updated_at"]
        return S

    def perform_create(self, serializer):
        project = serializer.validated_data["project"]
        last = ProjectContract.objects.filter(project=project).order_by("-version").first()
        version = (last.version + 1) if last else 1
        obj = serializer.save(version=version, created_by=self.request.user)
        AuditLog.objects.create(
            actor=self.request.user, action="contract.create",
            entity_type="ProjectContract", entity_id=str(obj.id),
            project=project, after={"version": version, "status": obj.status},
        )

    @action(detail=True, methods=["post"])
    def activate(self, request, pk=None):
        contract = self.get_object()
        if contract.status == "active":
            return Response({"detail": "Already active."})
        # Require GST: company default or this contract's override
        company_gst = SystemSetting.get("gst_rate")
        override = getattr(contract, "gst_rate_override", None)
        if company_gst is None and override is None:
            return Response(
                {
                    "detail": "Set company GST in Settings, or set gst_rate_override on this contract, before activating."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        with transaction.atomic():
            contract.activate(actor=request.user)
            AuditLog.objects.create(
                actor=request.user, action="contract.activate",
                entity_type="ProjectContract", entity_id=str(contract.id),
                project=contract.project,
                after={"status": "active", "package": contract.inclusion_package.code},
            )
            try:
                from apps.projects.notify import emit_contract_activated
                emit_contract_activated(contract.project, contract, actor=request.user)
            except Exception:
                pass
            # Auto-apply brand workflow when project has none
            try:
                from apps.projects.workflow_engine import resolve_template_for_project, apply_template
                from apps.projects.models import ProjectWorkflow
                project = contract.project
                if not ProjectWorkflow.objects.filter(project=project).exists():
                    tpl = resolve_template_for_project(project)
                    if tpl is not None:
                        apply_template(project, tpl, actor=request.user)
            except Exception:
                pass
        return Response({
            "id": contract.id,
            "status": contract.status,
            "package": contract.inclusion_package.code,
            "project_mirror": contract.project.inclusion_package,
        })


    @action(detail=False, methods=["post"], url_path="bulk-assign")
    def bulk_assign(self, request):
        """Assign (and activate) an inclusion package on many projects in one click.

        Body: {project_ids: [..], package_id, contract_ref?, contract_date?, activate?: true}
        A project already on an active contract with the same package is left alone.
        Anything else gets a new contract version that supersedes the old one.
        """
        ids = request.data.get("project_ids") or []
        pkg_id = request.data.get("package_id")
        if not isinstance(ids, list) or not ids or not pkg_id:
            return Response({"detail": "Provide project_ids (list) and package_id."}, status=400)
        pkg = InclusionPackage.objects.filter(pk=pkg_id, is_active=True).first()
        if not pkg:
            return Response({"detail": "Package not found."}, status=404)
        activate = str(request.data.get("activate", "true")).lower() in ("1", "true", "yes")
        if activate and SystemSetting.get("gst_rate") is None:
            return Response(
                {"detail": "Set company GST in Settings before activating contracts."}, status=400
            )
        ref = (request.data.get("contract_ref") or "").strip()
        cdate = request.data.get("contract_date") or None
        sync = str(request.data.get("sync_products", "true")).lower() in ("1", "true", "yes")
        from apps.projects.pricing import sync_package_products
        results = []
        for project in ReyproProject.objects.filter(pk__in=ids):
            current = ProjectContract.objects.filter(project=project, status="active").first()
            if current and current.inclusion_package_id == pkg.id and activate:
                added = sync_package_products(project, pkg) if sync else 0
                results.append({"project": project.id, "result": "unchanged", "version": current.version,
                                "products_added": added})
                continue
            try:
                with transaction.atomic():
                    last = ProjectContract.objects.filter(project=project).order_by("-version").first()
                    c = ProjectContract.objects.create(
                        project=project,
                        version=(last.version + 1) if last else 1,
                        inclusion_package=pkg,
                        status="draft",
                        contract_ref=ref,
                        contract_date=cdate,
                        created_by=request.user,
                    )
                    if activate:
                        c.activate(actor=request.user)
                    AuditLog.objects.create(
                        actor=request.user, action="contract.bulk_assign",
                        entity_type="ProjectContract", entity_id=str(c.id), project=project,
                        after={"package": pkg.code, "version": c.version, "active": activate},
                    )
                if activate:
                    try:
                        from apps.projects.notify import emit_contract_activated
                        emit_contract_activated(project, c, actor=request.user)
                    except Exception:
                        pass
                added = sync_package_products(project, pkg) if (sync and activate) else 0
                results.append({"project": project.id, "result": "activated" if activate else "draft",
                                "version": c.version, "products_added": added})
            except Exception as exc:  # keep going; report per project
                results.append({"project": project.id, "result": "error", "detail": str(exc)})
        ok = sum(1 for r in results if r["result"] in ("activated", "draft"))
        return Response({"package": pkg.code, "changed": ok,
                         "unchanged": sum(1 for r in results if r["result"] == "unchanged"),
                         "errors": sum(1 for r in results if r["result"] == "error"),
                         "products_added": sum(r.get("products_added", 0) for r in results),
                         "results": results})


class PackageAvailabilityViewSet(viewsets.ModelViewSet):
    permission_classes = [permissions.IsAuthenticated, IsOffice]
    queryset = PackageAvailability.objects.select_related("package").order_by("package_id", "target_type", "target_id")
    filterset_fields = ["package", "target_type", "state"]

    def get_serializer_class(self):
        from rest_framework import serializers

        class S(serializers.ModelSerializer):
            class Meta:
                model = PackageAvailability
                fields = [
                    "id", "package", "target_type", "target_id", "state",
                    "upgrade_price_inc_gst", "updated_at",
                ]
                read_only_fields = ["updated_at"]
        return S


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated, IsOffice])
def pricing_coverage(request):
    return Response(pricing_coverage_report())


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def project_contract_status(request, project_id):
    """Client/office: is marketplace unlocked for this project?"""
    try:
        project = ReyproProject.objects.get(pk=project_id)
    except ReyproProject.DoesNotExist:
        return Response({"detail": "Not found."}, status=404)
    contract = active_contract(project)
    return Response({
        "has_active_contract": contract is not None,
        "package": project_package(project),
        "package_mirror": project.inclusion_package or None,
        "marketplace_locked": contract is None,
        "message": None if contract else "Available once your contract is signed.",
        "contract_version": contract.version if contract else None,
    })
