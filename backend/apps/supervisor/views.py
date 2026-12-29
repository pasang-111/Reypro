"""
Supervisor Command Center API.
"""
import os
from apps.accounts.credentials import send_credentials, temp_password
from apps.accounts.signals import no_welcome_email
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db.models import Q, Count
from django.utils import timezone
from apps.projects.notify import notify_client
from rest_framework import status, viewsets, generics
from rest_framework import serializers as drf_serializers
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework.filters import SearchFilter, OrderingFilter

from apps.accounts.permissions import IsSiteSupervisor, CanAccessProject, HasProjectScope, IsSuperAdmin
from apps.accounts.models import UserProfile, Role
from apps.brands.models import CompanyBrand
from apps.brands.serializers import CompanyBrandSerializer

User = get_user_model()
from apps.projects.models import (
    ReyproProject,
    ApprovalStage,
    VariationOrder,
    ProjectStage,
    ProjectDocument,
    SelectionCategory,
    SelectionCategoryItem,
    SelectionImage,
    StageUpdate,
    STAGE_ORDER,
    ACTIVE_STAGE_ORDER,
)
from apps.projects.serializers import (
    ReyproProjectListSerializer,
    ReyproProjectDetailSerializer,
    ApprovalStageSerializer,
    VariationOrderSerializer,
    ProjectDocumentSerializer,
    SelectionCategorySerializer,
    SelectionCategoryItemSerializer,
    SelectionImageSerializer,
    StageUpdateSerializer,
)
from apps.core import email_utils
from apps.core.email_utils import (
    notify_stage_progress,
    notify_revision_requested,
    notify_variation_sent,
    notify_supervisor_new_submission,
    notify_document_uploaded,
)
from .models import SiteLogAndQA, AuditLog
from .serializers import SiteLogAndQASerializer, AuditLogSerializer


class BrandListView(APIView):
    """GET/POST /api/supervisor/brands/ — list and create brands."""
    permission_classes = [IsAuthenticated, IsSiteSupervisor]

    def get(self, request):
        profile = getattr(request.user, "profile", None)
        if request.user.is_superuser or (
            profile and profile.role in ("admin", "SUPER_ADMIN", "office")
        ):
            qs = CompanyBrand.objects.filter(is_active=True)
        else:
            qs = (
                profile.brands.filter(is_active=True)
                if profile
                else CompanyBrand.objects.none()
            )
        data = CompanyBrandSerializer(qs, many=True).data
        for item in data:
            item["project_count"] = ReyproProject.objects.filter(
                brand_id=item["id"], is_active=True
            ).count()
        return Response(data)

    def post(self, request):
        profile = getattr(request.user, "profile", None)
        if not (
            request.user.is_superuser
            or (profile and profile.role in ("admin", "SUPER_ADMIN", "office"))
        ):
            return Response(
                {"detail": "Only admin/office can create brands."},
                status=status.HTTP_403_FORBIDDEN,
            )

        payload = {
            "name": (request.data.get("name") or "").strip(),
            "slug": (request.data.get("slug") or "").strip(),
            "primary_color": (request.data.get("primary_color") or "#1A1A1A").strip(),
            "secondary_color": (request.data.get("secondary_color") or "#C9A227").strip(),
            "accent_color": (request.data.get("accent_color") or "#64748B").strip(),
            "logo_url": request.data.get("logo_url") or "",
            "dark_logo_url": request.data.get("dark_logo_url") or "",
            "abn_or_license": request.data.get("abn_or_license") or "",
            "support_email": request.data.get("support_email") or "",
            "website_url": request.data.get("website_url") or "",
            "is_active": request.data.get("is_active", True),
        }
        ser = CompanyBrandSerializer(data=payload)
        if not ser.is_valid():
            return Response(ser.errors, status=status.HTTP_400_BAD_REQUEST)

        brand = ser.save()
        if profile:
            profile.brands.add(brand)

        data = CompanyBrandSerializer(brand).data
        data["project_count"] = 0
        return Response(data, status=status.HTTP_201_CREATED)


class BrandDetailView(APIView):
    """GET/PATCH /api/supervisor/brands/<id>/ — update brand identity, logo URL, support email."""
    permission_classes = [IsAuthenticated, IsSiteSupervisor]

    def _can_manage(self, request):
        profile = getattr(request.user, "profile", None)
        return request.user.is_superuser or (
            profile and profile.role in ("admin", "SUPER_ADMIN", "office")
        )

    def get_object(self, pk):
        return CompanyBrand.objects.filter(pk=pk).first()

    def get(self, request, pk):
        brand = self.get_object(pk)
        if not brand:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        data = CompanyBrandSerializer(brand).data
        data["project_count"] = ReyproProject.objects.filter(brand_id=brand.id, is_active=True).count()
        return Response(data)

    def patch(self, request, pk):
        if not self._can_manage(request):
            return Response({"detail": "Only admin/office can update brands."}, status=status.HTTP_403_FORBIDDEN)
        brand = self.get_object(pk)
        if not brand:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        allowed = [
            "name", "slug", "primary_color", "secondary_color", "accent_color",
            "logo_url", "dark_logo_url", "abn_or_license", "support_email",
            "website_url", "is_active", "sort_order",
        ]
        data = {}
        for key in allowed:
            if key in request.data:
                data[key] = request.data.get(key)
        ser = CompanyBrandSerializer(brand, data=data, partial=True)
        if not ser.is_valid():
            return Response(ser.errors, status=status.HTTP_400_BAD_REQUEST)
        brand = ser.save()
        out = CompanyBrandSerializer(brand).data
        out["project_count"] = ReyproProject.objects.filter(brand_id=brand.id, is_active=True).count()
        return Response(out)


class SupervisorProjectViewSet(viewsets.ModelViewSet):
    """
    Full CRUD:
    GET/POST       /api/supervisor/projects/
    GET/PATCH/PUT/DELETE /api/supervisor/projects/{id}/
    Assign an existing client on create (do not create client here).
    """
    permission_classes = [IsAuthenticated, IsSiteSupervisor]
    filter_backends = [DjangoFilterBackend, SearchFilter, OrderingFilter]
    filterset_fields = ["brand", "current_stage", "site_supervisor", "is_bottleneck", "is_active", "client"]
    search_fields = ["title", "lot_number", "site_address", "client__email", "client__first_name", "client__last_name"]
    ordering_fields = ["updated_at", "progress_percent", "commencement_date", "created_at"]
    ordering = ["-updated_at"]

    def get_queryset(self):
        u = self.request.user
        profile = getattr(u, "profile", None)
        qs = ReyproProject.objects.select_related(
            "brand", "client", "site_supervisor", "selection_coordinator"
        ).prefetch_related("approval_stages")
        # The list only shows project + stage data; loading every selection, document and
        # variation for 25 projects made it needlessly slow.
        if self.action != "list":
            qs = qs.prefetch_related(
                "selection_items__images",
                "selection_items__selection_category",
                "selection_items__subcategory",
                "selection_items__catalog_product__gallery_images",
                "documents",
                "stage_updates",
                "variations",
            )

        if u.is_superuser or (profile and profile.role in ("admin", "SUPER_ADMIN", "office")):
            return qs

        brand_ids = list(profile.brands.values_list("id", flat=True)) if profile else []
        return qs.filter(
            Q(site_supervisor=u) |
            Q(selection_coordinator=u) |
            Q(brand_id__in=brand_ids)
        ).distinct()

    def get_serializer_class(self):
        if self.action == "retrieve":
            return ReyproProjectDetailSerializer
        return ReyproProjectListSerializer

    def perform_create(self, serializer):
        project = serializer.save()
        if hasattr(project, "ensure_approval_stages"):
            project.ensure_approval_stages()
        AuditLog.objects.create(
            actor=self.request.user,
            project=project,
            action="OTHER",
            new_state=f"Project created: {project.title}",
            metadata={"event": "project_create", "project_id": project.id},
        )

    def perform_update(self, serializer):
        project = serializer.save()
        AuditLog.objects.create(
            actor=self.request.user,
            project=project,
            action="OTHER",
            new_state=f"Project updated: {project.title}",
            metadata={"event": "project_update", "project_id": project.id},
        )

    def destroy(self, request, *args, **kwargs):
        """
        DELETE /projects/{id}/            -> permanently deletes the project
        DELETE /projects/{id}/?soft=true  -> only deactivates it (keeps history)
        """
        profile = getattr(request.user, "profile", None)
        if not (request.user.is_superuser or (profile and profile.role in ("admin", "office"))):
            return Response({"detail": "Only admin/office can delete projects."}, status=403)
        instance = self.get_object()
        soft = request.query_params.get("soft") in ("1", "true", "True")
        pid, title = instance.id, instance.title
        if soft:
            instance.is_active = False
            instance.save(update_fields=["is_active", "updated_at"])
            AuditLog.objects.create(
                actor=request.user,
                project=instance,
                action="OTHER",
                new_state=f"Project deactivated: {title}",
                metadata={"event": "project_deactivate", "project_id": pid},
            )
            return Response({"detail": "Project deactivated.", "id": pid, "is_active": False})
        instance.delete()
        AuditLog.objects.create(
            actor=request.user,
            project=None,
            action="OTHER",
            new_state=f"Project deleted: {title}",
            metadata={"event": "project_delete", "project_id": pid},
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=["get"])
    def kpis(self, request):
        """Dashboard KPIs — 2 aggregates + 30s cache instead of a dozen COUNT queries."""
        qs = self.get_queryset().filter(is_active=True)
        brand = request.query_params.get("brand")
        if brand:
            qs = qs.filter(brand__slug=brand)

        cache_key = "office:kpis:v2:brand=%s" % (brand or "all")
        hit = cache.get(cache_key)
        if hit is not None:
            return Response(hit)

        project_ids = list(qs.values_list("id", flat=True))

        proj = qs.aggregate(
            total_projects=Count("id"),
            stalled=Count("id", filter=Q(is_bottleneck=True)),
            ready_noc=Count(
                "id",
                filter=Q(current_stage__in=["approved_docs", "commencement_letter"]),
            ),
            active=Count(
                "id",
                filter=Q(
                    current_stage__in=[
                        "active_construction",
                        "sof_external",
                        "harvey_norman",
                        "window_selection",
                        "sit",
                        "approved_docs",
                    ]
                ),
            ),
        )

        if project_ids:
            stage = ApprovalStage.objects.filter(project_id__in=project_ids).aggregate(
                pending=Count("id", filter=Q(status__in=["submitted", "under_review"])),
                revision=Count("id", filter=Q(status="revision_requested")),
                approved_sel=Count(
                    "id",
                    filter=Q(
                        stage_key__in=["sof_external", "harvey_norman", "window_selection"],
                        status="approved",
                    ),
                ),
                in_progress=Count(
                    "id",
                    filter=Q(
                        stage_key__in=["sof_external", "harvey_norman", "window_selection"],
                        status__in=[
                            "pending",
                            "submitted",
                            "under_review",
                            "revision_requested",
                        ],
                    ),
                ),
                colour_outstanding=Count(
                    "id",
                    filter=Q(
                        stage_key="harvey_norman",
                        status__in=["pending", "revision_requested"],
                    ),
                ),
                awaiting_sig=Count("id", filter=Q(status="submitted")),
            )
        else:
            stage = {
                "pending": 0,
                "revision": 0,
                "approved_sel": 0,
                "in_progress": 0,
                "colour_outstanding": 0,
                "awaiting_sig": 0,
            }

        total = proj["total_projects"] or 0
        stalled = proj["stalled"] or 0
        pending = stage["pending"] or 0
        payload = {
            # legacy admin keys
            "active_builds": proj["active"] or 0,
            "pending_approvals": pending,
            "stalled_selections": stalled,
            "ready_for_noc_commencement": proj["ready_noc"] or 0,
            "total_projects": total,
            # office dashboard keys
            "active_projects": total,
            "selections_in_progress": stage["in_progress"] or 0,
            "outstanding_colour_selections": stage["colour_outstanding"] or 0,
            "waiting_for_approval": pending,
            "awaiting_signature": stage["awaiting_sig"] or 0,
            "overdue_selections": stalled,
            "unpaid_invoices": 0,
            "outstanding_payments": 0,
            "approved_selections": stage["approved_sel"] or 0,
            "pending_purchase_orders": 0,
            "revision_requested": stage["revision"] or 0,
        }
        cache.set(cache_key, payload, 30)
        return Response(payload)


# ─── Staff users (admin creates supervisors / office / admin — NOT clients) ───

STAFF_ROLES = (
    Role.SUPERVISOR,
    Role.COORDINATOR,
    Role.OFFICE,
    Role.ADMIN,
)


class StaffUserSerializer(drf_serializers.ModelSerializer):
    role = drf_serializers.CharField(source="profile.role", required=False)
    phone = drf_serializers.CharField(source="profile.phone", required=False, allow_blank=True)
    notes = drf_serializers.CharField(source="profile.notes", required=False, allow_blank=True)
    password = drf_serializers.CharField(write_only=True, required=False, allow_blank=True)
    brand_ids = drf_serializers.PrimaryKeyRelatedField(
        source="profile.brands",
        many=True,
        queryset=CompanyBrand.objects.all(),
        required=False,
    )

    class Meta:
        model = User
        fields = [
            "id",
            "email",
            "first_name",
            "last_name",
            "is_active",
            "is_staff",
            "role",
            "phone",
            "notes",
            "brand_ids",
            "password",
            "date_joined",
            "last_login",
        ]
        read_only_fields = ("date_joined", "last_login", "is_staff")

    def validate_email(self, value):
        value = (value or "").strip().lower()
        if not value:
            raise drf_serializers.ValidationError("Email is required.")
        qs = User.objects.filter(email__iexact=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise drf_serializers.ValidationError("An account with this email already exists.")
        return value

    def validate_role(self, value):
        value = (value or "").strip().lower()
        allowed = {r.value for r in STAFF_ROLES}
        if value not in allowed:
            raise drf_serializers.ValidationError(
                f"Staff role must be one of: {', '.join(sorted(allowed))}. "
                "Create clients under /api/supervisor/clients/ instead."
            )
        return value

    def create(self, validated_data):
        profile_data = validated_data.pop("profile", {})
        brands = profile_data.pop("brands", [])
        # Blank = generate one; it is emailed to the new user
        password = validated_data.pop("password", None) or temp_password()
        email = validated_data["email"]
        role = profile_data.get("role") or Role.SUPERVISOR
        if role not in {r.value for r in STAFF_ROLES}:
            role = Role.SUPERVISOR

        with no_welcome_email():  # the login-details email replaces it
            user = User.objects.create_user(
                username=email.split("@")[0][:30] + str(User.objects.count()),
                email=email,
                password=password,
                first_name=validated_data.get("first_name", ""),
                last_name=validated_data.get("last_name", ""),
                is_active=validated_data.get("is_active", True),
                is_staff=True,  # staff portal access
            )
            profile, _ = UserProfile.objects.get_or_create(user=user)
            profile.role = role
            profile.is_client = False
            profile.is_reypro = True
            profile.phone = profile_data.get("phone", "") or ""
            profile.notes = profile_data.get("notes", "") or ""
            profile.save()
            if brands:
                profile.brands.set(brands)
        send_credentials(user, password)
        return user

    def update(self, instance, validated_data):
        profile_data = validated_data.pop("profile", {})
        brands = profile_data.pop("brands", None)
        password = validated_data.pop("password", None)

        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        if password:
            instance.set_password(password)
        instance.save()

        profile, _ = UserProfile.objects.get_or_create(user=instance)
        if "role" in profile_data:
            role = profile_data["role"]
            if role in {r.value for r in STAFF_ROLES}:
                profile.role = role
                profile.is_client = False
                instance.is_staff = True
                instance.save(update_fields=["is_staff"])
        if "phone" in profile_data:
            profile.phone = profile_data["phone"] or ""
        if "notes" in profile_data:
            profile.notes = profile_data["notes"] or ""
        profile.save()
        if brands is not None:
            profile.brands.set(brands)
        if password:
            send_credentials(instance, password)
        return instance


class StaffUserViewSet(viewsets.ModelViewSet):
    """
    Admin/office manage staff accounts (supervisor, coordinator, office, admin).
    Clients are managed separately at /api/supervisor/clients/.
    """
    permission_classes = [IsAuthenticated, IsSiteSupervisor]
    serializer_class = StaffUserSerializer
    search_fields = ["email", "first_name", "last_name"]
    ordering = ["email"]

    def get_permissions(self):
        # Staff may list colleagues; only admins may create or change accounts
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated(), IsSiteSupervisor()]
        return [IsAuthenticated(), IsSuperAdmin()]

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if obj.is_superuser and request.method not in ("GET", "HEAD", "OPTIONS") and not request.user.is_superuser:
            self.permission_denied(request, message="Only a superuser can change a superuser.")

    def get_queryset(self):
        qs = (
            User.objects.filter(
                Q(profile__role__in=[r.value for r in STAFF_ROLES])
                | Q(is_staff=True)
                | Q(is_superuser=True)
            )
            .exclude(Q(profile__role=Role.CLIENT) & Q(profile__is_client=True) & Q(is_staff=False))
            .select_related("profile")
            .prefetch_related("profile__brands")
            .distinct()
        )
        q = (self.request.query_params.get("search") or "").strip()
        if q:
            qs = qs.filter(
                Q(email__icontains=q)
                | Q(first_name__icontains=q)
                | Q(last_name__icontains=q)
            )
        role = (self.request.query_params.get("role") or "").strip().lower()
        if role:
            qs = qs.filter(profile__role=role)
        active = self.request.query_params.get("is_active")
        if active in ("1", "true", "True"):
            qs = qs.filter(is_active=True)
        elif active in ("0", "false", "False"):
            qs = qs.filter(is_active=False)
        return qs.order_by("email")

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.pk == request.user.pk:
            return Response({"detail": "You cannot delete your own account."}, status=400)
        if instance.is_superuser and not request.user.is_superuser:
            return Response({"detail": "Only a superuser can remove another superuser."}, status=403)
        instance.is_active = False
        instance.save(update_fields=["is_active"])
        return Response(
            {"detail": "Staff account deactivated.", "id": instance.id, "is_active": False},
            status=status.HTTP_200_OK,
        )


class StageReviewView(APIView):
    """
    POST /api/supervisor/stages/{id}/review/
    Body: { action: approve | reject | override | reopen, feedback? }

    Sequential staff approval:
      - approve  → lock stage, advance project.current_stage to next (unlocks client phase)
      - reject   → revision_requested + bottleneck (feedback required)
      - override → force-approve even if prior stages incomplete; still advances pipeline
      - reopen   → unlock approved stage, pull current_stage back for re-work
    """
    permission_classes = [IsAuthenticated, IsSiteSupervisor]

    # Map pipeline stage → client selection phase unlocked when this stage is approved
    STAGE_UNLOCKS_PHASE = {
        "sof_external": "sof",
        "harvey_norman": "internal",
        "window_selection": "windows",
    }

    def _ensure_stages(self, project):
        if hasattr(project, "ensure_approval_stages"):
            project.ensure_approval_stages()

    def _prior_approved(self, project, stage_key: str) -> tuple[bool, str | None]:
        """All stages before stage_key must be approved/overridden (sequential gate)."""
        try:
            idx = STAGE_ORDER.index(stage_key)
        except ValueError:
            return True, None
        if idx <= 0:
            return True, None
        prior_keys = [k for k in STAGE_ORDER[:idx] if k in ACTIVE_STAGE_ORDER]
        rows = {
            s.stage_key: s.status
            for s in ApprovalStage.objects.filter(project=project, stage_key__in=prior_keys)
        }
        for key in prior_keys:
            st = rows.get(key, "pending")
            if st not in ("approved", "overridden"):
                label = dict(ProjectStage.choices).get(key, key)
                return False, label
        return True, None

    def _next_stage(self, stage_key: str) -> str:
        try:
            idx = STAGE_ORDER.index(stage_key)
            later = [k for k in STAGE_ORDER[idx + 1:] if k in ACTIVE_STAGE_ORDER]
            if later:
                return later[0]
        except ValueError:
            pass
        return stage_key

    def _payload(self, stage, project, extra=None):
        data = ApprovalStageSerializer(stage).data
        data["project_current_stage"] = project.current_stage
        data["project_progress_percent"] = project.progress_percent
        data["unlocked_selection_phase"] = self.STAGE_UNLOCKS_PHASE.get(stage.stage_key)
        data["next_pipeline_stage"] = self._next_stage(stage.stage_key)
        if extra:
            data.update(extra)
        return data

    def _lock_or_reopen(self, request, stage, project, action, feedback, stage_label):
        """
        Admin override that works on ANY phase, in any order:
          lock   -> client can no longer edit / submit this phase
          unlock -> client can edit / submit again (also opens it out of sequence)
          reopen -> same as unlock (kept for older buttons)
        An approved phase is moved back to "under_review" so it must be re-approved.
        """
        actor = request.user
        prev = stage.status

        if action == "lock":
            stage.is_locked = True
            stage.lock_override = "" if prev in ("approved", "overridden") else "locked"
            stage.reopen_requested_at = None
            stage.reopen_request_note = ""
            stage.save()
            AuditLog.objects.create(
                actor=actor,
                project=project,
                action="OTHER",
                previous_state=prev,
                new_state="locked",
                metadata={"event": "stage_lock", "stage_key": stage.stage_key},
            )
            notify_client(
                project,
                stage.stage_key,
                f"{stage_label} locked",
                body=feedback or "Your team locked this step.",
                kind="PHASE_LOCKED",
            )
            return Response(
                self._payload(stage, project, {"detail": f"{stage_label} locked. Client cannot change it."})
            )

        # unlock / reopen
        had_request = stage.reopen_requested_at is not None
        stage.is_locked = False
        stage.lock_override = "unlocked"
        stage.reopen_requested_at = None
        stage.reopen_request_note = ""
        if prev in ("approved", "overridden"):
            stage.status = "under_review"
            stage.reviewed_at = None
            stage.reviewed_by = None
        note = feedback or "[Reopened by staff]"
        existing = (stage.feedback or "").strip()
        stage.feedback = (existing + "\n" + note).strip() if existing and not feedback else note
        stage.save()
        # Re-open the actual selection lines for editing.
        _unapprove_phase_items(project, stage.stage_key)

        if prev in ("approved", "overridden"):
            try:
                idx = STAGE_ORDER.index(stage.stage_key)
                cur_idx = (
                    STAGE_ORDER.index(project.current_stage)
                    if project.current_stage in STAGE_ORDER
                    else -1
                )
                if cur_idx > idx:
                    project.current_stage = stage.stage_key
                    project.progress_percent = min(
                        100, int((idx + 1) / len(STAGE_ORDER) * 100)
                    )
            except ValueError:
                pass
            project.is_bottleneck = True
            project.bottleneck_reason = f"Reopened for re-approval: {stage_label}"
            project.stalled_since = timezone.now()
            project.save(
                update_fields=[
                    "current_stage",
                    "progress_percent",
                    "is_bottleneck",
                    "bottleneck_reason",
                    "stalled_since",
                    "updated_at",
                ]
            )

        AuditLog.objects.create(
            actor=actor,
            project=project,
            action="STAGE_REOPEN",
            previous_state=prev,
            new_state=stage.status,
            metadata={"feedback": feedback, "event": "stage_unlock", "answered_client_request": had_request},
        )
        notify_client(
            project,
            stage.stage_key,
            f"{stage_label} reopened",
            body=feedback or "Your team reopened this step. You can update your selections and submit again.",
            kind="PHASE_REOPENED",
        )
        return Response(
            self._payload(
                stage,
                project,
                {"detail": f"{stage_label} unlocked. Client can edit and re-submit; staff must approve again."},
            )
        )

    def _payment_gate(self, request, stage, project):
        """Block Commencement Letter (and anything past it) while upgrades are unpaid.

        An admin can allow an agreed exception by sending exception_reason.
        """
        gate = STAGE_ORDER.index("commencement_letter")
        if STAGE_ORDER.index(stage.stage_key) < gate or ApprovalStage.objects.filter(
                project=project, stage_key="commencement_letter",
                status__in=("approved", "overridden")).exists():
            return None

        from apps.projects.invoicing import outstanding_upgrade_items
        items = outstanding_upgrade_items(project)
        if not items:
            return None

        user = request.user
        is_admin = user.is_superuser or getattr(getattr(user, "profile", None), "role", "") == "admin"
        reason = str(request.data.get("exception_reason") or "").strip()[:500]
        if is_admin and reason:
            AuditLog.objects.create(
                actor=user, project=project, action="UNPAID_EXCEPTION",
                previous_state=stage.stage_key, new_state="allowed",
                metadata={"reason": reason, "outstanding": items},
            )
            return None

        return Response(
            {
                "detail": f"Payment outstanding: {'; '.join(items)}. "
                          + ("You can allow an exception with a reason." if is_admin
                             else "Record the payment, or ask an admin to allow an exception."),
                "code": "unpaid_upgrades",
                "can_override": is_admin,
            },
            status=400,
        )

    def post(self, request, pk):
        try:
            stage = ApprovalStage.objects.select_related(
                "project", "project__brand", "project__client"
            ).get(pk=pk)
        except ApprovalStage.DoesNotExist:
            return Response({"detail": "Stage not found."}, status=404)

        perm = CanAccessProject()
        if not perm.has_object_permission(request, self, stage.project):
            return Response({"detail": "Not allowed."}, status=403)

        action = (request.data.get("action") or "").lower().strip()
        feedback = (request.data.get("feedback") or "").strip()
        actor = request.user
        project = stage.project
        self._ensure_stages(project)
        stage.refresh_from_db()
        stage_label = stage.get_stage_key_display()

        if action not in ("approve", "reject", "override", "reopen", "unlock", "lock"):
            return Response(
                {"detail": "action must be approve | reject | override | reopen | unlock | lock"},
                status=400,
            )

        # ── LOCK / UNLOCK / REOPEN: admin override, no sequential gate ──────
        if action in ("reopen", "unlock", "lock"):
            return self._lock_or_reopen(request, stage, project, action, feedback, stage_label)

        # ── APPROVE ──────────────────────────────────────────────
        if action == "approve":
            if stage.status in ("approved", "overridden"):
                return Response(
                    {"detail": "Stage is already approved. Use reopen to unlock again."},
                    status=400,
                )
            ok, blocking = self._prior_approved(project, stage.stage_key)
            if not ok:
                return Response(
                    {
                        "detail": (
                            f"Cannot approve yet. Complete and approve "
                            f"“{blocking}” first (sequential path)."
                        ),
                        "blocked_by": blocking,
                    },
                    status=400,
                )

            blocked = self._payment_gate(request, stage, project)
            if blocked:
                return blocked

            from apps.projects.phase_utils import STAGE_TO_PHASE, phase_filter_values
            review_phase = STAGE_TO_PHASE.get(stage.stage_key)
            if review_phase:
                unpriced = list(project.selection_items.filter(
                    phase__in=phase_filter_values(review_phase), unit_price__isnull=True,
                ).exclude(selection_status="cancelled").values_list("name", flat=True)[:5])
                if unpriced:
                    return Response(
                        {"detail": f"Set a price first (Admin → Pricing) for: {', '.join(unpriced)}"},
                        status=400)

                from apps.projects.colour_rules import assert_consistent
                from apps.projects.invoicing import open_invoice_for_phase
                from apps.projects.selection_lifecycle import get_or_create_run, refresh_upgrade_flags
                try:
                    assert_consistent(project, project.selection_items.filter(
                        phase__in=phase_filter_values(review_phase), is_approved=False,
                    ).exclude(selection_status="cancelled"))
                except ValueError as exc:
                    return Response({"detail": str(exc)}, status=400)
                run = refresh_upgrade_flags(get_or_create_run(project, review_phase))
                unsigned = (run.has_upgrades and not run.client_signed_at
                            and not open_invoice_for_phase(project, review_phase))
                if unsigned or run.status in ("submitted", "awaiting_signature"):
                    return Response(
                        {"detail": "The client has to sign the priced selections first "
                                   "(Admin → Pricing → Approve and send to client)."},
                        status=400)

            stage.status = "approved"
            stage.reviewed_at = timezone.now()
            stage.reviewed_by = actor
            stage.is_locked = True
            stage.lock_override = ""
            stage.reopen_requested_at = None
            stage.reopen_request_note = ""
            stage.feedback = feedback
            stage.save()
            _approve_phase_items(project, stage.stage_key, actor)

            next_stage = self._next_stage(stage.stage_key)
            advanced = False
            # Advance if this is the current stage, or if pipeline is behind this approval
            try:
                cur_idx = (
                    STAGE_ORDER.index(project.current_stage)
                    if project.current_stage in STAGE_ORDER
                    else -1
                )
                this_idx = STAGE_ORDER.index(stage.stage_key)
            except ValueError:
                cur_idx, this_idx = -1, -1

            if project.current_stage == stage.stage_key or (
                this_idx >= 0 and cur_idx <= this_idx
            ):
                project.advance_stage(next_stage, actor=actor)
                advanced = True
            # Always recompute progress from ALL approved stages so the bar is never
            # stuck at seed ~42% when everything has been approved.
            project.recompute_progress_from_stages(save=True)
            if project.is_bottleneck:
                project.is_bottleneck = False
                project.bottleneck_reason = ""
                project.stalled_since = None
                project.save(
                    update_fields=[
                        "is_bottleneck",
                        "bottleneck_reason",
                        "stalled_since",
                        "updated_at",
                    ]
                )

            AuditLog.objects.create(
                actor=actor,
                project=project,
                action="STAGE_ADVANCE",
                previous_state=stage.stage_key,
                new_state="approved",
                metadata={
                    "next_stage": next_stage if advanced else project.current_stage,
                    "unlocked_phase": self.STAGE_UNLOCKS_PHASE.get(stage.stage_key),
                },
            )
            notify_client(
                project,
                stage.stage_key,
                f"{stage_label} approved",
                body=feedback or "Your team approved this step.",
                kind="SELECTION_APPROVED",
            )
            # Auto-generate selection schedule PDF and attach to project documents
            pdf_doc_id = None
            try:
                from apps.projects.selection_pdf import generate_and_attach
                from apps.projects.phase_utils import STAGE_TO_PHASE

                phase = STAGE_TO_PHASE.get(stage.stage_key)
                if phase:
                    mode = f"phase:{phase}"
                    title = f"Selection Schedule — {phase.upper()} (approved)"
                elif stage.stage_key == "sit":
                    mode = "consolidated"
                    title = "SIT Consolidated Selections (approved)"
                else:
                    mode = f"stage:{stage.stage_key}"
                    title = f"Selection Schedule — {stage_label} (approved)"
                with email_utils.muted():  # the approval sends its own single email
                    _, document = generate_and_attach(
                        project,
                        mode=mode,
                        uploaded_by=actor,
                        is_client_visible=True,
                        title=title,
                        stage_key=stage.stage_key,
                    )
                pdf_doc_id = document.id
            except Exception as exc:
                # Approval still succeeds if PDF fails; log via audit metadata
                pdf_doc_id = None
                AuditLog.objects.create(
                    actor=actor,
                    project=project,
                    action="SELECTION_PDF_FAILED",
                    previous_state=stage.stage_key,
                    new_state="approved",
                    metadata={"error": str(exc)[:300]},
                )

            # Lock colour selections for this project on selection-phase approval
            if review_phase or stage.stage_key == "sit":
                from apps.projects.models import ProjectColourSelection
                ProjectColourSelection.objects.filter(project=project, is_locked=False).update(is_locked=True)

            from apps.projects.invoicing import invoice_signed_phases, open_invoice_for_phase
            if review_phase:
                from apps.projects.selection_lifecycle import sync_run_after_stage_approval
                sync_run_after_stage_approval(project, review_phase, open_invoice_for_phase(project, review_phase))

            # Back-stop for anything signed earlier that has no invoice yet
            invoice_id = None
            if stage.stage_key == "approved_docs":
                created = invoice_signed_phases(project, actor=actor)
                invoice_id = created[0].id if created else None
            if not invoice_id:  # otherwise the invoice email is the one email
                notify_stage_progress(project, stage, actor=actor)

            return Response(
                self._payload(
                    stage,
                    project,
                    {
                        "advanced": advanced,
                        "selection_pdf_document_id": pdf_doc_id,
                        "invoice_id": invoice_id,
                        "detail": (
                            f"Approved. Pipeline → {project.current_stage}. "
                            f"Client phase unlock: {self.STAGE_UNLOCKS_PHASE.get(stage.stage_key) or '—'}"
                            + (f". Selection PDF attached (doc #{pdf_doc_id})." if pdf_doc_id else "")
                        ),
                    },
                )
            )

        # ── REJECT (request revision) ────────────────────────────
        if action == "reject":
            if not feedback:
                return Response(
                    {"detail": "Feedback is required when requesting revision."},
                    status=400,
                )
            stage.status = "revision_requested"
            stage.reviewed_at = timezone.now()
            stage.reviewed_by = actor
            stage.feedback = feedback
            stage.is_locked = False
            stage.save()
            # Revision requested -> the client must be able to change their picks.
            _unapprove_phase_items(project, stage.stage_key)
            project.is_bottleneck = True
            project.bottleneck_reason = f"Revision requested on {stage_label}"
            project.stalled_since = timezone.now()
            # Keep client on this stage so they can rework
            if project.current_stage != stage.stage_key:
                try:
                    cur_idx = STAGE_ORDER.index(project.current_stage)
                    this_idx = STAGE_ORDER.index(stage.stage_key)
                    if cur_idx > this_idx:
                        project.current_stage = stage.stage_key
                except ValueError:
                    pass
            project.save(
                update_fields=[
                    "is_bottleneck",
                    "bottleneck_reason",
                    "stalled_since",
                    "current_stage",
                    "updated_at",
                ]
            )
            AuditLog.objects.create(
                actor=actor,
                project=project,
                action="STAGE_REJECT",
                previous_state=stage.stage_key,
                new_state=feedback[:500],
            )
            notify_revision_requested(
                project, stage_label, feedback, actor.get_full_name() or actor.email
            )
            notify_client(
                project,
                stage.stage_key,
                f"Changes requested: {stage_label}",
                body=feedback,
                kind="REAPPROVAL_REQUESTED",
            )
            return Response(
                self._payload(
                    stage,
                    project,
                    {"detail": "Revision requested. Client flagged with bottleneck."},
                )
            )

        # ── OVERRIDE (force advance, skips sequential gate) ──────
        if action == "override":
            blocked = self._payment_gate(request, stage, project)
            if blocked:
                return blocked
            from apps.projects.invoicing import invoice_signed_phases
            stage.status = "overridden"
            stage.reviewed_at = timezone.now()
            stage.reviewed_by = actor
            stage.is_locked = True
            stage.lock_override = ""
            stage.reopen_requested_at = None
            stage.reopen_request_note = ""
            stage.feedback = feedback or "Force advanced by supervisor"
            stage.save()
            _approve_phase_items(project, stage.stage_key, actor)

            next_stage = self._next_stage(stage.stage_key)
            # Auto-approve any incomplete prior stages so path stays consistent
            try:
                this_idx = STAGE_ORDER.index(stage.stage_key)
                prior_keys = STAGE_ORDER[:this_idx]
            except ValueError:
                prior_keys = []
            for key in prior_keys:
                prior = ApprovalStage.objects.filter(
                    project=project, stage_key=key
                ).first()
                if prior and prior.status not in ("approved", "overridden"):
                    prior.status = "overridden"
                    prior.is_locked = True
                    prior.reviewed_at = timezone.now()
                    prior.reviewed_by = actor
                    prior.feedback = (prior.feedback or "") + "\n[Auto-overridden with force advance]"
                    prior.save()
                    _approve_phase_items(project, prior.stage_key, actor)

            project.advance_stage(next_stage, actor=actor)
            project.recompute_progress_from_stages(save=True)
            invoice_signed_phases(project, actor=actor)
            AuditLog.objects.create(
                actor=actor,
                project=project,
                action="STAGE_OVERRIDE",
                previous_state=stage.stage_key,
                new_state="overridden",
                metadata={"feedback": feedback, "next_stage": next_stage},
            )
            notify_stage_progress(
                project,
                f"{stage_label} (override)",
                actor.get_full_name() or actor.email,
            )
            notify_client(
                project,
                stage.stage_key,
                f"{stage_label} approved",
                body="Your team advanced this step.",
                kind="SELECTION_APPROVED",
            )
            return Response(
                self._payload(
                    stage,
                    project,
                    {
                        "advanced": True,
                        "detail": f"Force advanced. Pipeline → {next_stage}.",
                    },
                )
            )

        return Response(
            {"detail": "action must be approve | reject | override | reopen | unlock | lock"},
            status=400,
        )


class VariationCreateView(APIView):
    """POST /api/supervisor/projects/{id}/variations/"""
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def post(self, request, pk):
        try:
            project = ReyproProject.objects.select_related("brand", "client").get(pk=pk)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Project not found."}, status=404)

        data = request.data.copy()
        data["project"] = project.id
        data["created_by"] = request.user.id
        ser = VariationOrderSerializer(data=data)
        ser.is_valid(raise_exception=True)
        vo = ser.save()

        send = request.data.get("send_to_client", False)
        if send:
            vo.status = "SENT_TO_CLIENT"
            vo.save(update_fields=["status", "updated_at"])
            notify_variation_sent(vo)
            AuditLog.objects.create(
                actor=request.user, project=project, action="VARIATION_SENT",
                new_state=str(vo.id),
            )
        else:
            AuditLog.objects.create(
                actor=request.user, project=project, action="VARIATION_CREATED",
                new_state=str(vo.id),
            )
        return Response(VariationOrderSerializer(vo).data, status=201)


class SiteLogCreateView(APIView):
    """POST /api/supervisor/projects/{id}/site-logs/"""
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def post(self, request, pk):
        try:
            project = ReyproProject.objects.get(pk=pk)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Project not found."}, status=404)

        data = request.data.copy()
        data["project"] = project.id
        ser = SiteLogAndQASerializer(data=data)
        ser.is_valid(raise_exception=True)
        log = ser.save(created_by=request.user)
        AuditLog.objects.create(
            actor=request.user, project=project, action="SITE_LOG",
            new_state=log.log_type,
        )
        return Response(SiteLogAndQASerializer(log).data, status=201)

    def get(self, request, pk):
        logs = SiteLogAndQA.objects.filter(project_id=pk).select_related("created_by")
        # clients only see client-visible
        profile = getattr(request.user, "profile", None)
        if profile and profile.role == "CLIENT":
            logs = logs.filter(is_client_visible=True)
        return Response(SiteLogAndQASerializer(logs, many=True).data)


class ProjectAuditTrailView(APIView):
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def get(self, request, pk):
        logs = AuditLog.objects.filter(project_id=pk).select_related("actor")[:200]
        return Response(AuditLogSerializer(logs, many=True).data)


class MasterSpecPDFView(APIView):
    """GET /api/supervisor/projects/{id}/master-spec-pdf/ — full branded selection PDF (reportlab)."""
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def get(self, request, pk):
        from django.http import HttpResponse
        from apps.projects.selection_pdf import build_selection_pdf_bytes, generate_and_attach

        try:
            project = ReyproProject.objects.select_related(
                "brand", "client", "site_supervisor", "client__profile"
            ).prefetch_related("selection_items", "approval_stages").get(pk=pk)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)

        mode, mode_err = _pdf_mode_from_request(request.query_params)
        if mode_err:
            return Response({"detail": mode_err}, status=400)
        attach = request.query_params.get("attach") in ("1", "true", "yes")
        status_filter = request.query_params.get("status")  # approved | pending | None

        title = request.query_params.get("title") or None
        pdf_bytes = build_selection_pdf_bytes(
            project, mode=mode, status_filter=status_filter, title=title
        )

        if attach:
            _, document = generate_and_attach(
                project,
                mode=mode,
                uploaded_by=request.user,
                is_client_visible=True,
                title=title,
            )
            # still return the PDF file; document id in header
            response = HttpResponse(pdf_bytes, content_type="application/pdf")
            response["Content-Disposition"] = (
                f'attachment; filename="selections_{project.id}.pdf"'
            )
            response["X-Document-Id"] = str(document.id)
            return response

        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = (
            f'inline; filename="selections_{project.id}.pdf"'
        )
        return response


from apps.projects.document_phases import pdf_mode_from_params as _pdf_mode_from_request  # noqa: E402


class ProjectSelectionPDFView(APIView):
    """
    GET  /api/supervisor/projects/{id}/selections-pdf/
         ?phase=sof|internal|windows  &mode=by_phase|consolidated  &attach=1  &status=approved
    POST /api/supervisor/projects/{id}/selections-pdf/  — generate and attach to documents
    """
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def _project(self, pk):
        try:
            return ReyproProject.objects.select_related(
                "brand", "client", "site_supervisor", "client__profile"
            ).prefetch_related("selection_items", "approval_stages").get(pk=pk)
        except ReyproProject.DoesNotExist:
            return None

    def get(self, request, pk):
        from django.http import HttpResponse
        from apps.projects.selection_pdf import build_selection_pdf_bytes, generate_and_attach
        from apps.projects.phase_utils import normalize_phase

        project = self._project(pk)
        if not project:
            return Response({"detail": "Not found."}, status=404)

        mode, mode_err = _pdf_mode_from_request(request.query_params)
        if mode_err:
            return Response({"detail": mode_err}, status=400)
        status_filter = request.query_params.get("status")
        attach = request.query_params.get("attach") in ("1", "true", "yes")
        title = request.query_params.get("title")

        if attach:
            pdf_bytes, document = generate_and_attach(
                project,
                mode=mode,
                uploaded_by=request.user,
                is_client_visible=True,
                title=title,
            )
            response = HttpResponse(pdf_bytes, content_type="application/pdf")
            response["Content-Disposition"] = (
                f'attachment; filename="selections_{project.id}.pdf"'
            )
            response["X-Document-Id"] = str(document.id)
            return response

        pdf_bytes = build_selection_pdf_bytes(
            project, mode=mode, status_filter=status_filter, title=title
        )
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = (
            f'inline; filename="selections_{project.id}.pdf"'
        )
        return response

    def post(self, request, pk):
        from apps.projects.selection_pdf import generate_and_attach
        from apps.projects.phase_utils import normalize_phase
        from apps.projects.serializers import ProjectDocumentSerializer

        project = self._project(pk)
        if not project:
            return Response({"detail": "Not found."}, status=404)

        mode, mode_err = _pdf_mode_from_request(request.data)
        if mode_err:
            return Response({"detail": mode_err}, status=400)
        title = request.data.get("title")
        visible = request.data.get("is_client_visible", True)
        if isinstance(visible, str):
            visible = visible.lower() in ("1", "true", "yes", "on")

        pdf_bytes, document = generate_and_attach(
            project,
            mode=mode,
            uploaded_by=request.user,
            is_client_visible=bool(visible),
            title=title,
        )
        return Response(
            {
                "document": ProjectDocumentSerializer(
                    document, context={"request": request}
                ).data,
                "bytes": len(pdf_bytes),
                "mode": mode,
            },
            status=201,
        )


class SitSelectionsPDFView(APIView):
    """GET /api/supervisor/projects/{id}/sit-selections-pdf/ — consolidated SIT PDF + attach."""
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def get(self, request, pk):
        from django.http import HttpResponse
        from apps.projects.selection_pdf import generate_and_attach
        from apps.projects.workflow import can_enter_sit

        try:
            project = ReyproProject.objects.select_related(
                "brand", "client", "site_supervisor", "client__profile"
            ).get(pk=pk)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)

        ok, reason = can_enter_sit(project)
        # Allow PDF even if not fully approved (staff may preview), but warn via header
        pdf_bytes, document = generate_and_attach(
            project,
            mode="consolidated",
            uploaded_by=request.user,
            is_client_visible=True,
            title="SIT Consolidated Selections",
            stage_key="sit",
        )
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = (
            f'attachment; filename="sit_selections_{project.id}.pdf"'
        )
        response["X-Document-Id"] = str(document.id)
        response["X-Sit-Ready"] = "1" if ok else "0"
        if not ok:
            response["X-Sit-Reason"] = reason[:200]
        return response


class ProjectDocumentView(APIView):
    """
    GET  /api/supervisor/projects/{id}/documents/  — list
    POST /api/supervisor/projects/{id}/documents/  — upload (multipart or URL)
    """

    permission_classes = [IsAuthenticated, HasProjectScope]

    def get_project(self, pk, request):
        try:
            project = ReyproProject.objects.select_related("brand", "client").get(pk=pk)
        except ReyproProject.DoesNotExist:
            return None, Response({"detail": "Project not found."}, status=404)

        u = request.user
        profile = getattr(u, "profile", None)
        is_staff = u.is_superuser or (
            profile and profile.role in ("admin", "supervisor", "coordinator", "office")
        )
        is_owner = project.client_id == u.id
        if not (is_staff or is_owner):
            return None, Response({"detail": "Not allowed."}, status=403)
        return project, None

    def get(self, request, pk):
        project, err = self.get_project(pk, request)
        if err:
            return err
        qs = project.documents.select_related("uploaded_by").all()
        profile = getattr(request.user, "profile", None)
        is_client = profile and profile.role == "CLIENT" and not request.user.is_staff
        if is_client or project.client_id == request.user.id:
            # clients only see client-visible docs
            if not (request.user.is_superuser or (profile and profile.is_supervisor_or_above)):
                qs = qs.filter(is_client_visible=True)
        from apps.projects.document_phases import (
            doc_visible_stages, normalize_stage_key, visibility_context,
        )

        # Cumulative visibility across the 12 phases (approved / locked logic for clients).
        ctx = visibility_context(project, request.user)
        docs = [d for d in qs if doc_visible_stages(d, ctx)]
        # ?stage=<any phase key or sof|internal|windows>  → what that phase shows, incl. carried-forward docs
        stage = (request.query_params.get("stage") or request.query_params.get("phase") or "").strip()
        if stage:
            key = normalize_stage_key(stage)
            docs = [d for d in docs if key and key in doc_visible_stages(d, ctx)]
        return Response(
            ProjectDocumentSerializer(
                docs, many=True, context={"request": request, "doc_vis": ctx}
            ).data
        )

    def post(self, request, pk):
        project, err = self.get_project(pk, request)
        if err:
            return err

        profile = getattr(request.user, "profile", None)
        is_staff = request.user.is_superuser or (
            profile and profile.role in ("admin", "supervisor", "coordinator", "office")
        )
        # Clients can upload but force client_visible=True
        data = {
            "project": project.id,
            "title": request.data.get("title") or request.data.get("file_name") or "Untitled",
            "category": request.data.get("category") or "other",
            "stage_key": request.data.get("stage_key") or request.data.get("stage") or "",
            "phase": request.data.get("phase") or "",
            "description": request.data.get("description") or "",
            "is_client_visible": True if not is_staff else request.data.get("is_client_visible", True),
            "file_url": request.data.get("file_url") or "",
        }
        # Boolean from form-data may be string
        vis = data["is_client_visible"]
        if isinstance(vis, str):
            data["is_client_visible"] = vis.lower() in ("1", "true", "yes", "on")

        ser = ProjectDocumentSerializer(data=data, context={"request": request})
        ser.is_valid(raise_exception=True)
        if not is_staff:
            from apps.projects.document_phases import visibility_context

            ctx = visibility_context(project, request.user)
            if ser.validated_data["stage_key"] not in ctx["accessible"]:
                return Response(
                    {"detail": "That phase is not open yet — choose a phase that is open to you."},
                    status=400,
                )
        doc = ser.save(uploaded_by=request.user)

        upload = request.FILES.get("file")
        if upload:
            doc.file = upload
            doc.file_name = upload.name
            doc.file_size = upload.size
            doc.mime_type = getattr(upload, "content_type", "") or ""
            doc.save()

        # Best-effort in-app notification. (Previously this called a stub with the wrong
        # signature, which raised TypeError and turned every upload into a 500.)
        try:
            from apps.projects.notify import notify_staff
            from apps.projects.document_phases import STAGE_LABELS
            where = STAGE_LABELS.get(doc.stage_key, "")
            body = f"{doc.title}" + (f" · {where}" if where else "")
            if is_staff and doc.is_client_visible:
                notify_client(project, doc.stage_key or "", "New document shared with you", body, kind="document")
            elif not is_staff:
                notify_staff(project, "Client uploaded a document", body, kind="document")
        except Exception:  # never fail an upload because a notification failed
            import logging
            logging.getLogger(__name__).exception("document upload notification failed")
        AuditLog.objects.create(
            actor=request.user,
            project=project,
            action="OTHER",
            new_state=f"document:{doc.id}:{doc.title}",
            metadata={"event": "document_upload"},
        )
        return Response(
            ProjectDocumentSerializer(doc, context={"request": request}).data,
            status=201,
        )


def _doc_project_access(request, pk):
    """Return (project, is_staff, error_response). Staff, or the project's own client."""
    try:
        project = ReyproProject.objects.select_related("brand", "client").get(pk=pk)
    except ReyproProject.DoesNotExist:
        return None, False, Response({"detail": "Project not found."}, status=404)
    u = request.user
    profile = getattr(u, "profile", None)
    is_staff = bool(
        u.is_superuser or (profile and profile.role in ("admin", "supervisor", "coordinator", "office"))
    )
    if not (is_staff or project.client_id == u.id):
        return None, False, Response({"detail": "Not allowed."}, status=403)
    return project, is_staff, None


class ProjectDocumentDetailView(APIView):
    """
    PATCH  /api/supervisor/projects/{project_id}/documents/{doc_id}/  — retitle, re-phase, toggle visibility
    DELETE /api/supervisor/projects/{project_id}/documents/{doc_id}/
    """

    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def _get(self, pk, doc_id):
        try:
            return ProjectDocument.objects.select_related("project").get(pk=doc_id, project_id=pk)
        except ProjectDocument.DoesNotExist:
            return None

    def patch(self, request, pk, doc_id):
        doc = self._get(pk, doc_id)
        if not doc:
            return Response({"detail": "Document not found."}, status=404)
        allowed = {k: request.data[k] for k in ("title", "category", "phase", "description", "is_client_visible", "stage_key") if k in request.data}
        vis = allowed.get("is_client_visible")
        if isinstance(vis, str):
            allowed["is_client_visible"] = vis.lower() in ("1", "true", "yes", "on")
        ser = ProjectDocumentSerializer(doc, data=allowed, partial=True, context={"request": request})
        ser.is_valid(raise_exception=True)
        old_phase = doc.stage_key
        doc = ser.save()
        AuditLog.objects.create(
            actor=request.user,
            project_id=pk,
            action="OTHER",
            previous_state=f"document:{doc.id}:phase={old_phase or '-'}",
            new_state=f"document:{doc.id}:phase={doc.stage_key or '-'}",
            metadata={"event": "document_update"},
        )
        return Response(ProjectDocumentSerializer(doc, context={"request": request}).data)

    def delete(self, request, pk, doc_id):
        doc = self._get(pk, doc_id)
        if not doc:
            return Response({"detail": "Document not found."}, status=404)
        title = doc.title
        try:
            if doc.file:
                doc.file.delete(save=False)
        except Exception:
            pass
        doc.delete()
        AuditLog.objects.create(
            actor=request.user,
            project_id=pk,
            action="OTHER",
            previous_state=f"document:{doc_id}:{title}",
            new_state="deleted",
        )
        return Response(status=204)


class ProjectDocumentFileView(APIView):
    """
    GET /api/supervisor/projects/{project_id}/documents/{doc_id}/file/?download=1

    Streams the stored file with the right Content-Type. Defaults to Content-Disposition: inline so
    PDFs/images render in <iframe>/<img> (via blob in the frontend); ?download=1 forces a download.
    Works for staff *and* the owning client (client only sees client-visible docs).
    """

    permission_classes = [IsAuthenticated, HasProjectScope]

    def get(self, request, pk, doc_id):
        import mimetypes
        from django.http import FileResponse, HttpResponseRedirect

        project, is_staff, err = _doc_project_access(request, pk)
        if err:
            return err
        try:
            doc = project.documents.get(pk=doc_id)
        except ProjectDocument.DoesNotExist:
            return Response({"detail": "Document not found."}, status=404)
        if not is_staff and not doc.is_client_visible:
            return Response({"detail": "Not allowed."}, status=403)
        if not is_staff:
            from apps.projects.document_phases import doc_visible_stages, visibility_context

            if not doc_visible_stages(doc, visibility_context(project, request.user)):
                return Response({"detail": "This document is not released yet."}, status=403)

        if not doc.file:
            if doc.file_url:
                return HttpResponseRedirect(doc.file_url)
            return Response({"detail": "This document has no file attached."}, status=404)
        try:
            fh = doc.file.open("rb")
        except FileNotFoundError:
            return Response({"detail": "File is missing from storage."}, status=404)

        name = doc.file_name or os.path.basename(doc.file.name)
        ctype = doc.mime_type or mimetypes.guess_type(name)[0] or "application/octet-stream"
        if name.lower().endswith(".pdf"):
            ctype = "application/pdf"
        as_download = request.query_params.get("download") in ("1", "true", "yes")
        resp = FileResponse(fh, content_type=ctype, as_attachment=as_download, filename=name)
        resp["X-Content-Type-Options"] = "nosniff"
        resp["Cache-Control"] = "private, max-age=300"
        return resp


def _unapprove_phase_items(project, stage_key):
    """Reopened / sent back: put the phase's lines back in the client's bag so they
    can be changed and re-submitted. Goods already ordered are left alone."""
    from apps.projects.models import SelectionPhaseRun
    from apps.projects.phase_utils import STAGE_TO_PHASE, phase_filter_values

    phase = STAGE_TO_PHASE.get(stage_key)
    if not phase:
        return 0
    SelectionPhaseRun.objects.filter(project=project, phase=phase).update(status="changes_required")
    return project.selection_items.filter(phase__in=phase_filter_values(phase)).exclude(
        selection_status__in=["cancelled", "ordered", "delivered", "installed", "completed"]
    ).update(is_approved=False, approved_at=None, approved_by=None, selection_status="changes_required")


def _approve_phase_items(project, stage_key, actor=None):
    """When a selection stage is approved (or force-advanced), approve every line in
    its phase so line status never contradicts the stage status."""
    from django.utils import timezone as _tz
    from apps.projects.phase_utils import STAGE_TO_PHASE, phase_filter_values

    phase = STAGE_TO_PHASE.get(stage_key)
    if not phase:
        return 0
    return project.selection_items.filter(
        phase__in=phase_filter_values(phase), is_approved=False
    ).update(is_approved=True, approved_at=_tz.now(), approved_by=actor)


class SelectionCategoryListCreateView(APIView):
    """GET/POST /api/supervisor/selection-categories/ — manage categories (with images on items)."""

    permission_classes = [IsAuthenticated, IsSiteSupervisor]

    def get(self, request):
        from django.db.models import Q
        from apps.projects.phase_utils import phase_filter_values, normalize_phase

        brand = request.query_params.get("brand")
        phase = request.query_params.get("phase")
        include_inactive = request.query_params.get("include_inactive") in ("1", "true", "yes")
        qs = SelectionCategory.objects.all() if include_inactive else SelectionCategory.objects.filter(is_active=True)
        if brand:
            qs = qs.filter(Q(brand__isnull=True) | Q(brand__slug=brand) | Q(brand_id=brand))
        if phase:
            qs = qs.filter(phase__in=phase_filter_values(phase))
        project_id = request.query_params.get("project")
        if project_id and str(project_id).isdigit():
            from apps.projects.client_views import _categories_for_project

            proj = ReyproProject.objects.filter(pk=int(project_id)).first()
            if proj:
                qs = _categories_for_project(qs, proj)
        data = SelectionCategorySerializer(qs.order_by("sort_order", "label"), many=True).data
        # Normalize phase in response for UI grouping.
        # Categories keyed "sof" with blank/legacy phase still count as SOF.
        for row in data:
            raw = row.get("phase") or ""
            key = (row.get("key") or "").lower()
            if not raw and key in ("sof", "sof_external", "external"):
                row["phase"] = "sof"
            elif not raw and ("window" in key):
                row["phase"] = "windows"
            elif raw:
                row["phase"] = normalize_phase(raw) or raw
            else:
                row["phase"] = normalize_phase(raw) or "internal"
        return Response(data)

    def post(self, request):
        from apps.projects.phase_utils import normalize_phase

        data = request.data.copy() if hasattr(request.data, "copy") else dict(request.data)
        # auto key from label if missing
        if not data.get("key") and data.get("label"):
            from django.utils.text import slugify
            data["key"] = slugify(data["label"])[:40]
        if data.get("phase"):
            data["phase"] = normalize_phase(data["phase"])
        ser = SelectionCategorySerializer(data=data)
        ser.is_valid(raise_exception=True)
        cat = ser.save()
        out = SelectionCategorySerializer(cat).data
        out["phase"] = normalize_phase(out.get("phase"))
        return Response(out, status=201)


class SelectionCategoryDetailView(APIView):
    """GET/PATCH/DELETE /api/supervisor/selection-categories/{id}/"""

    permission_classes = [IsAuthenticated, IsSiteSupervisor]

    def get_object(self, pk):
        try:
            return SelectionCategory.objects.get(pk=pk)
        except SelectionCategory.DoesNotExist:
            return None

    def get(self, request, pk):
        from apps.projects.phase_utils import normalize_phase

        cat = self.get_object(pk)
        if not cat:
            return Response({"detail": "Not found."}, status=404)
        data = SelectionCategorySerializer(cat).data
        data["phase"] = normalize_phase(data.get("phase"))
        return Response(data)

    def patch(self, request, pk):
        from apps.projects.phase_utils import normalize_phase

        cat = self.get_object(pk)
        if not cat:
            return Response({"detail": "Not found."}, status=404)
        data = request.data.copy() if hasattr(request.data, "copy") else dict(request.data)
        if data.get("phase"):
            data["phase"] = normalize_phase(data["phase"])
        ser = SelectionCategorySerializer(cat, data=data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        out = SelectionCategorySerializer(cat).data
        out["phase"] = normalize_phase(out.get("phase"))
        return Response(out)

    def delete(self, request, pk):
        cat = self.get_object(pk)
        if not cat:
            return Response({"detail": "Not found."}, status=404)
        # Soft-delete so existing selections keep their FK label
        cat.is_active = False
        cat.save(update_fields=["is_active"])
        return Response(status=204)



class ProjectSelectionListCreateView(APIView):
    """
    GET  /api/supervisor/projects/{id}/selections/
    POST /api/supervisor/projects/{id}/selections/  (multipart: image + fields)
    """

    permission_classes = [IsAuthenticated, HasProjectScope]

    def _project(self, pk, request):
        try:
            project = ReyproProject.objects.select_related("brand").get(pk=pk)
        except ReyproProject.DoesNotExist:
            return None, Response({"detail": "Project not found."}, status=404)
        u = request.user
        profile = getattr(u, "profile", None)
        is_staff = u.is_superuser or (
            profile and profile.role in ("admin", "supervisor", "coordinator", "office")
        )
        is_owner = project.client_id == u.id
        if not (is_staff or is_owner):
            return None, Response({"detail": "Not allowed."}, status=403)
        return project, None

    def get(self, request, pk):
        project, err = self._project(pk, request)
        if err:
            return err
        qs = project.selection_items.select_related(
            "selection_category", "subcategory", "catalog_product"
        ).prefetch_related("images", "catalog_product__gallery_images")
        # Owner client sees all their lines (pending + approved) so the portal isn't empty.
        # Other non-staff users get approved-only.
        profile = getattr(request.user, "profile", None)
        is_staff = request.user.is_superuser or (
            profile and profile.role in ("admin", "supervisor", "coordinator", "office")
        )
        is_owner = project.client_id == request.user.id
        if not is_staff and not is_owner:
            qs = qs.filter(is_approved=True)
        # optional phase filter (sof / internal / windows + legacy aliases)
        from apps.projects.phase_utils import normalize_phase, phase_filter_values

        phase = (request.query_params.get("phase") or "").strip()
        if phase:
            allowed = set(phase_filter_values(phase))
            allowed.add(normalize_phase(phase))
            # The item's own (stored) phase wins; fall back to its category only
            # when the item has no phase, so a line never shows under two phases.
            items = [
                i
                for i in qs
                if (
                    normalize_phase(i.phase) in allowed
                    if (i.phase or "").strip()
                    else bool(
                        i.selection_category_id
                        and normalize_phase(i.selection_category.phase) in allowed
                    )
                )
            ]
            return Response(
                SelectionCategoryItemSerializer(items, many=True, context={"request": request}).data
            )
        return Response(
            SelectionCategoryItemSerializer(qs, many=True, context={"request": request}).data
        )

    def post(self, request, pk):
        project, err = self._project(pk, request)
        if err:
            return err
        profile = getattr(request.user, "profile", None)
        is_staff = request.user.is_superuser or (
            profile and profile.role in ("admin", "supervisor", "coordinator", "office")
        )
        if not is_staff:
            return Response({"detail": "Only staff can add selections."}, status=403)

        # Resolve name from catalogue when only catalog_product is sent
        catalog_raw = request.data.get("catalog_product") or request.data.get("catalog_product_id")
        name = (request.data.get("name") or "").strip()
        if not name and catalog_raw not in (None, ""):
            try:
                from apps.projects.models import CatalogProduct
                name = CatalogProduct.objects.get(pk=int(catalog_raw)).name
            except Exception:
                pass

        data = {
            "project": project.id,
            "name": name,
            "category": request.data.get("category") or "other",
            "description": request.data.get("description") or "",
            "supplier": request.data.get("supplier") or "",
            "product_code": request.data.get("product_code") or request.data.get("sku") or "",
            "colour": request.data.get("colour") or "",
            "finish": request.data.get("finish") or "",
            "image_url": request.data.get("image_url") or "",
            "line_notes": request.data.get("line_notes") or request.data.get("notes") or "",
            "unit": request.data.get("unit") or "ea",
            "sort_order": request.data.get("sort_order") or 0,
        }
        if catalog_raw not in (None, ""):
            try:
                data["catalog_product"] = int(catalog_raw)
            except (TypeError, ValueError):
                pass
        sub = request.data.get("subcategory") or request.data.get("subcategory_id")
        if sub not in (None, ""):
            try:
                data["subcategory"] = int(sub)
            except (TypeError, ValueError):
                pass
        # pricing / qty
        for num_field in ("unit_price", "quantity"):
            raw = request.data.get(num_field)
            if raw is not None and raw != "":
                try:
                    data[num_field] = float(raw)
                except (TypeError, ValueError):
                    pass
        sc = request.data.get("selection_category")
        if sc:
            data["selection_category"] = sc
        # resolve category by phase if not provided (canonical + legacy)
        from apps.projects.phase_utils import normalize_phase, phase_filter_values

        phase = (request.data.get("phase") or "").strip()
        if not sc and phase:
            from apps.projects.models import SelectionCategory

            qs = SelectionCategory.objects.filter(
                is_active=True, phase__in=phase_filter_values(phase)
            )
            cat = qs.filter(brand_id=project.brand_id).first() or qs.filter(brand__isnull=True).first()
            if cat:
                data["selection_category"] = cat.id
            canon = normalize_phase(phase)
            if not data.get("category") or data.get("category") == "other":
                data["category"] = (
                    "sof" if canon == "sof" else "windows" if canon == "windows" else "other"
                )
        # approve flag
        approved = request.data.get("is_approved", False)
        if isinstance(approved, str):
            approved = approved.lower() in ("1", "true", "yes", "on")
        data["is_approved"] = approved

        ser = SelectionCategoryItemSerializer(data=data, context={"request": request})
        ser.is_valid(raise_exception=True)
        item = ser.save()
        if approved:
            from django.utils import timezone as tz
            item.approved_at = tz.now()
            item.approved_by = request.user
            item.save(update_fields=["approved_at", "approved_by"])

        upload = request.FILES.get("image")
        if upload:
            item.image = upload
            item.save(update_fields=["image"])
            SelectionImage.objects.create(
                selection=item,
                image=upload,
                colour_label=request.data.get("colour") or request.data.get("colour_label") or "",
                is_primary=True,
                sort_order=0,
            )

        # Multiple colour images at create: images[] + colour_labels[]
        extra_files = request.FILES.getlist("images")
        colour_labels = []
        if hasattr(request.data, "getlist"):
            colour_labels = request.data.getlist("colour_labels") or []
        if not colour_labels:
            raw = request.data.get("colour_labels") or ""
            if isinstance(raw, str) and raw:
                colour_labels = [c.strip() for c in raw.split(",") if c.strip()]
        for idx, f in enumerate(extra_files):
            # skip if same as single upload already handled
            if upload and f.name == upload.name and idx == 0:
                continue
            label = colour_labels[idx] if idx < len(colour_labels) else ""
            SelectionImage.objects.create(
                selection=item,
                image=f,
                colour_label=label,
                is_primary=not item.images.filter(is_primary=True).exists() and idx == 0,
                sort_order=idx + 1,
            )

        return Response(
            SelectionCategoryItemSerializer(item, context={"request": request}).data,
            status=201,
        )


class ProjectSelectionDetailView(APIView):
    """PATCH/DELETE /api/supervisor/projects/{project_id}/selections/{item_id}/"""

    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def patch(self, request, pk, item_id):
        try:
            item = SelectionCategoryItem.objects.select_related("project").get(
                pk=item_id, project_id=pk
            )
        except SelectionCategoryItem.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)

        for field in (
            "name", "category", "description", "supplier", "product_code",
            "colour", "finish", "image_url", "line_notes", "unit",
            "sort_order", "selection_category",
        ):
            if field in request.data:
                setattr(item, field, request.data.get(field))
        for num_field in ("unit_price", "quantity"):
            if num_field in request.data and request.data.get(num_field) not in (None, ""):
                try:
                    setattr(item, num_field, float(request.data.get(num_field)))
                except (TypeError, ValueError):
                    pass

        if "is_approved" in request.data:
            val = request.data.get("is_approved")
            if isinstance(val, str):
                val = val.lower() in ("1", "true", "yes", "on")
            item.is_approved = bool(val)
            if item.is_approved and not item.approved_at:
                from django.utils import timezone as tz
                item.approved_at = tz.now()
                item.approved_by = request.user

        upload = request.FILES.get("image")
        if upload:
            item.image = upload

        item.save()
        return Response(
            SelectionCategoryItemSerializer(item, context={"request": request}).data
        )

    def delete(self, request, pk, item_id):
        deleted, _ = SelectionCategoryItem.objects.filter(pk=item_id, project_id=pk).delete()
        if not deleted:
            return Response({"detail": "Not found."}, status=404)
        return Response(status=204)


class SelectionImageListCreateView(APIView):
    """
    GET  /api/supervisor/projects/{pk}/selections/{item_id}/images/
    POST /api/supervisor/projects/{pk}/selections/{item_id}/images/
         multipart: image, colour_label, is_primary, sort_order
         OR multiple files under key "images" with optional colour_labels[] 
    """

    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def get(self, request, pk, item_id):
        qs = SelectionImage.objects.filter(selection_id=item_id, selection__project_id=pk)
        return Response(SelectionImageSerializer(qs, many=True, context={"request": request}).data)

    def post(self, request, pk, item_id):
        try:
            item = SelectionCategoryItem.objects.get(pk=item_id, project_id=pk)
        except SelectionCategoryItem.DoesNotExist:
            return Response({"detail": "Selection not found."}, status=404)

        # Batch: images (multiple files) + colour_labels (list or comma-separated)
        files = request.FILES.getlist("images") or []
        single = request.FILES.get("image")
        if single and not files:
            files = [single]

        colour_labels = request.data.getlist("colour_labels") if hasattr(request.data, "getlist") else []
        if not colour_labels:
            raw = request.data.get("colour_labels") or request.data.get("colour_label") or ""
            if isinstance(raw, str) and raw:
                colour_labels = [c.strip() for c in raw.split(",")]
            elif isinstance(raw, list):
                colour_labels = raw

        created = []
        if files:
            for idx, f in enumerate(files):
                label = colour_labels[idx] if idx < len(colour_labels) else (
                    request.data.get("colour_label") or ""
                )
                img = SelectionImage.objects.create(
                    selection=item,
                    image=f,
                    colour_label=label or "",
                    is_primary=bool(request.data.get("is_primary")) and idx == 0,
                    sort_order=idx,
                )
                created.append(img)
        else:
            # URL-only entry
            url = request.data.get("image_url") or ""
            if not url:
                return Response({"detail": "Provide image file(s) or image_url."}, status=400)
            img = SelectionImage.objects.create(
                selection=item,
                image_url=url,
                colour_label=request.data.get("colour_label") or "",
                is_primary=bool(request.data.get("is_primary")),
            )
            created.append(img)

        # Keep legacy primary fields in sync with first/primary image
        primary = next((c for c in created if c.is_primary), created[0])
        if primary.image and not item.image:
            item.image = primary.image
            item.save(update_fields=["image"])
        elif primary.image_url and not item.image_url:
            item.image_url = primary.image_url
            item.save(update_fields=["image_url"])

        return Response(
            SelectionImageSerializer(created, many=True, context={"request": request}).data,
            status=201,
        )


class SelectionImageDetailView(APIView):
    """PATCH/DELETE a single colour image."""

    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def patch(self, request, pk, item_id, image_id):
        try:
            img = SelectionImage.objects.get(
                pk=image_id, selection_id=item_id, selection__project_id=pk
            )
        except SelectionImage.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)
        if "colour_label" in request.data:
            img.colour_label = request.data.get("colour_label") or ""
        if "is_primary" in request.data:
            val = request.data.get("is_primary")
            if isinstance(val, str):
                val = val.lower() in ("1", "true", "yes", "on")
            img.is_primary = bool(val)
            if img.is_primary:
                SelectionImage.objects.filter(selection_id=item_id).exclude(pk=img.pk).update(is_primary=False)
        if "sort_order" in request.data:
            img.sort_order = int(request.data.get("sort_order") or 0)
        upload = request.FILES.get("image")
        if upload:
            img.image = upload
        if "image_url" in request.data:
            img.image_url = request.data.get("image_url") or ""
        img.save()
        return Response(SelectionImageSerializer(img, context={"request": request}).data)

    def delete(self, request, pk, item_id, image_id):
        deleted, _ = SelectionImage.objects.filter(
            pk=image_id, selection_id=item_id, selection__project_id=pk
        ).delete()
        if not deleted:
            return Response({"detail": "Not found."}, status=404)
        return Response(status=204)


# ---- Catalog product CRUD ----
from rest_framework import viewsets, parsers
from apps.projects.models import CatalogProduct
from apps.projects.serializers import CatalogProductSerializer as _ProjectsCatalogProductSerializer
from rest_framework import serializers


class CatalogProductSerializer(_ProjectsCatalogProductSerializer):
    """Staff serializer — includes image upload field + gallery with colour labels."""

    image = serializers.ImageField(required=False, allow_null=True)

    class Meta(_ProjectsCatalogProductSerializer.Meta):
        fields = list(_ProjectsCatalogProductSerializer.Meta.fields) + ["image"]


from apps.projects.product_sync import sync_product_colours_and_matrix

class CatalogProductViewSet(viewsets.ModelViewSet):
    """
    /api/supervisor/catalog-products/
    """
    serializer_class = CatalogProductSerializer
    permission_classes = [IsAuthenticated, IsSiteSupervisor]
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]
    queryset = (
        CatalogProduct.objects.filter(is_active=True)
        .select_related("selection_category", "subcategory")
        .prefetch_related("gallery_images", "projects")
    )

    @staticmethod
    def _sync_colours(product):
        """Keep ColourFinish / variants / package availability in step with the product's colours."""
        colours = list(getattr(product, "colour_options", None) or [])
        sync_product_colours_and_matrix(product, colours, None)

    @action(detail=False, methods=["get"], url_path="colour-finishes")
    def colour_finishes(self, request):
        """Real catalogue colours/finishes, for tagging each product photo with the colour it shows."""
        from apps.projects.models import ColourFinish

        rows = ColourFinish.objects.filter(is_active=True).select_related("group")
        return Response([
            {
                "id": f.id,
                "name": f.name,
                "slug": f.slug,
                "swatch": f.swatch or "",
                "group": f.group.name if f.group_id else "",
            }
            for f in rows
        ])

    def list(self, request, *args, **kwargs):
        qs = self.filter_queryset(self.get_queryset())
        products = list(qs)
        data = list(self.get_serializer(products, many=True).data)
        project_id = request.query_params.get("project")
        if project_id and str(project_id).isdigit():
            proj = ReyproProject.objects.filter(pk=int(project_id)).first()
            if proj is not None:
                # Exact catalogue colours/finishes + live package prices (constant queries)
                from apps.projects.pricing_bulk import annotate_catalog_rows

                annotate_catalog_rows(proj, products, data, phase=request.query_params.get("phase"))
        return Response(data)

    def get_queryset(self):
        from apps.projects.phase_utils import phase_filter_values

        qs = super().get_queryset()
        if self.action != "list" or self.request.query_params.get("include_inactive") in ("1", "true", "yes"):
            qs = (
                CatalogProduct.objects.all()
                .select_related("selection_category", "subcategory")
                .prefetch_related("gallery_images", "projects")
            )
        phase = self.request.query_params.get("phase")
        if phase:
            vals = phase_filter_values(phase)
            # Match product.phase OR linked category/subcategory phase so SOF
            # products with legacy/blank phase still appear under the SOF tab.
            qs = qs.filter(
                Q(phase__in=vals)
                | Q(selection_category__phase__in=vals)
                | Q(subcategory__phase__in=vals)
            ).distinct()
        brand = self.request.query_params.get("brand")
        if brand:
            qs = qs.filter(Q(brand_id=brand) | Q(brand__isnull=True))
        project_id = self.request.query_params.get("project")
        if project_id and str(project_id).isdigit():
            from apps.projects.client_views import _products_for_project

            proj = ReyproProject.objects.filter(pk=int(project_id)).first()
            if proj:
                qs = _products_for_project(qs, proj)
        return qs

    @staticmethod
    def _matrix_snapshot(product):
        """The only product fields the colour/price-matrix sync depends on."""
        return (
            tuple(str(c) for c in (product.colour_options or [])),
            bool(product.is_upgrade),
            str(product.unit_price),
        )

    def perform_create(self, serializer):
        from apps.projects.phase_utils import storage_phase

        phase = serializer.validated_data.get("phase")
        # store canonical when possible; keep legacy-compatible storage
        product = serializer.save(phase=storage_phase(phase)) if phase else serializer.save()
        self._sync_colours(product)

    def perform_update(self, serializer):
        from apps.projects.phase_utils import storage_phase

        # save() edits the same instance in place, so take the "before" picture first.
        before = self._matrix_snapshot(serializer.instance)
        phase = serializer.validated_data.get("phase")
        product = serializer.save(phase=storage_phase(phase)) if phase else serializer.save()
        # Re-building the price matrix is the slowest part of a save. Skip it when nothing that
        # feeds it changed (renaming, toggling active, editing the description, reordering photos...).
        if self._matrix_snapshot(product) != before:
            self._sync_colours(product)

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["request"] = self.request
        return ctx

class ProjectSelectionBulkView(APIView):
    """POST /api/supervisor/projects/{pk}/selections/bulk/ — submit cart lines from Selection Studio."""
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def _resolve_selection_category(self, line, project):
        """Resolve SelectionCategory from explicit id, phase, or category key."""
        from apps.projects.phase_utils import normalize_phase, phase_filter_values

        sc_id = line.get("selection_category") or line.get("selection_category_id")
        if sc_id:
            try:
                return SelectionCategory.objects.get(pk=sc_id)
            except (SelectionCategory.DoesNotExist, ValueError, TypeError):
                pass

        phase_raw = (line.get("phase") or "").strip()
        cat_key = (line.get("category") or "").strip().lower()
        if not phase_raw:
            if cat_key in ("sof", "sof_external"):
                phase_raw = "sof"
            elif cat_key in ("windows", "window", "window_selection"):
                phase_raw = "windows"
            else:
                phase_raw = "internal"
        phase = normalize_phase(phase_raw)

        # Prefer brand-scoped category, then global — match any alias of the phase
        qs = SelectionCategory.objects.filter(is_active=True, phase__in=phase_filter_values(phase))
        brand_id = getattr(project, "brand_id", None)
        if brand_id:
            sc = qs.filter(brand_id=brand_id).first()
            if sc:
                return sc
        return qs.filter(brand__isnull=True).first() or qs.first()


    def post(self, request, pk):
        """Create selection lines with required phase. No silent best-effort fallback."""
        from django.db import transaction
        from apps.projects.phase_utils import normalize_phase, UnknownPhase, validate_phase
        from apps.projects.models import SelectionCategoryItem, SelectionCategory

        try:
            project = ReyproProject.objects.select_related("brand").get(pk=pk)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Project not found."}, status=404)

        lines = request.data.get("lines") or request.data.get("items") or []
        if not isinstance(lines, list) or not lines:
            return Response({"detail": "Provide non-empty 'lines' array."}, status=400)

        created = []
        errors = []
        from apps.projects.pricing_bulk import PriceContext

        price_ctx = PriceContext(project)  # one-time load; resolves every line in memory
        with transaction.atomic():
            for idx, line in enumerate(lines):
                if not isinstance(line, dict):
                    errors.append({"index": idx, "detail": "Each line must be an object."})
                    continue
                try:
                    phase = None
                    if line.get("phase"):
                        phase = validate_phase(line.get("phase"))
                    sc = self._resolve_selection_category(line, project)
                    if not phase and sc:
                        phase = validate_phase(sc.phase)
                    catalog_id = line.get("catalog_product") or line.get("product_id") or line.get("catalog_product_id")
                    if not phase and catalog_id:
                        from apps.projects.models import CatalogProduct
                        try:
                            cp = CatalogProduct.objects.get(pk=catalog_id)
                            phase = validate_phase(cp.phase)
                        except CatalogProduct.DoesNotExist:
                            pass
                    if not phase:
                        raise UnknownPhase(
                            "phase is required (sof | internal | windows); provide phase, selection_category, or catalog_product"
                        )
                    name = (line.get("name") or "").strip()
                    if not name and catalog_id:
                        from apps.projects.models import CatalogProduct
                        try:
                            name = CatalogProduct.objects.get(pk=catalog_id).name
                        except CatalogProduct.DoesNotExist:
                            pass
                    if not name:
                        errors.append({"index": idx, "detail": "name is required"})
                        continue

                    cat = (line.get("category") or "").strip().lower() or (
                        "sof" if phase == "sof" else "windows" if phase == "windows" else "other"
                    )
                    item = SelectionCategoryItem(
                        project=project,
                        selection_category=sc,
                        phase=phase,
                        name=name,
                        description=line.get("description") or "",
                        supplier=line.get("supplier") or "",
                        product_code=line.get("product_code") or line.get("sku") or "",
                        colour=line.get("colour") or "",
                        finish=line.get("finish") or "",
                        unit_price=line.get("unit_price"),
                        quantity=line.get("quantity") or 1,
                        unit=line.get("unit") or "ea",
                        category=cat if cat in dict(SelectionCategoryItem.CATEGORY) else "other",
                        image_url=line.get("image_url") or "",
                        line_notes=line.get("line_notes") or line.get("notes") or "",
                    )
                    if catalog_id:
                        item.catalog_product_id = catalog_id
                    if line.get("subcategory"):
                        item.subcategory_id = line.get("subcategory")

                    # Re-price on the server from the price matrix; never trust client unit_price.
                    # Colour/finish must be a real catalogue finish for this product.
                    if catalog_id and price_ctx is not None and price_ctx.active:  # contract needed for Internal pricing
                        from apps.projects.models import CatalogProduct as _CP, CatalogProductVariant, ColourFinish
                        from apps.projects.pricing import apply_resolved_price, phase_pricing_mode

                        pid = int(catalog_id)
                        variant_obj = colour_obj = None
                        vid = line.get("variant") or line.get("catalog_variant") or line.get("variant_id")
                        cid = line.get("colour_finish") or line.get("colour_finish_id")
                        if vid:
                            variant_obj = CatalogProductVariant.objects.filter(pk=vid, product_id=pid).first()
                        if cid:
                            colour_obj = ColourFinish.objects.filter(pk=cid).first()
                        if variant_obj is None and colour_obj is None and (line.get("colour") or "").strip():
                            variant_obj, colour_obj = price_ctx.match_colour(pid, line.get("colour"))
                            if colour_obj is None and variant_obj is None:
                                raise ValueError(
                                    f"Colour '{line.get('colour')}' is not a catalogue finish for this product."
                                )
                        force_zero = phase_pricing_mode(project, phase) != "package_priced"
                        upgrade = None
                        if force_zero:
                            found = price_ctx.resolve(pid, variant=variant_obj, colour=colour_obj)
                            upgrade = found if found.get("state") == "upgrade" else None
                        if upgrade:
                            resolved = upgrade
                        elif force_zero:
                            # SOF: every product, colour and finish is open, free unless an upgrade.
                            resolved = {
                                "state": "included", "unit_price_inc_gst": 0.0, "ex_gst": 0.0, "gst": 0.0,
                                "source": "phase_included", "rule_id": None,
                                "contract_version": price_ctx.contract.version,
                            }
                        else:
                            resolved = price_ctx.resolve(pid, variant=variant_obj, colour=colour_obj)
                            if resolved.get("state") == "unavailable":
                                raise ValueError(resolved.get("message") or "Not part of this project's package.")
                        if colour_obj is not None:
                            item.colour_finish = colour_obj
                            item.colour = colour_obj.name
                        if variant_obj is not None:
                            item.catalog_variant = variant_obj
                        apply_resolved_price(
                            item, resolved, package_code=price_ctx.package_code or "", force_zero=force_zero
                        )
                    item.save()  # sets phase via model.save
                    created.append(item.id)
                except UnknownPhase as e:
                    errors.append({"index": idx, "detail": str(e)})
                except Exception as e:
                    errors.append({"index": idx, "detail": str(e)})

            if errors and not created:
                transaction.set_rollback(True)
                return Response({"detail": "Validation failed", "errors": errors}, status=400)

        return Response({"created": len(created), "ids": created, "errors": errors}, status=201)



class StageUpdateListCreateView(APIView):
    """
    GET  /api/supervisor/projects/{pk}/stages/{stage_key}/updates/
    POST /api/supervisor/projects/{pk}/stages/{stage_key}/updates/
    Staff can list and create multiple client-visible (or internal) notes per process.
    """
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def get_project(self, pk):
        try:
            return ReyproProject.objects.get(pk=pk), None
        except ReyproProject.DoesNotExist:
            return None, Response({"detail": "Project not found."}, status=404)

    def get(self, request, pk, stage_key):
        project, err = self.get_project(pk)
        if err:
            return err
        if stage_key not in STAGE_ORDER:
            return Response({"detail": f"Invalid stage_key: {stage_key}"}, status=400)
        qs = StageUpdate.objects.filter(project=project, stage_key=stage_key).select_related("created_by")
        return Response(StageUpdateSerializer(qs, many=True, context={"request": request}).data)

    def post(self, request, pk, stage_key):
        project, err = self.get_project(pk)
        if err:
            return err
        if stage_key not in STAGE_ORDER:
            return Response({"detail": f"Invalid stage_key: {stage_key}"}, status=400)

        body = (request.data.get("body") or "").strip()
        if not body:
            return Response({"detail": "body is required."}, status=400)

        vis = request.data.get("is_client_visible", False)
        if isinstance(vis, str):
            vis = vis.lower() in ("1", "true", "yes", "on")

        update = StageUpdate.objects.create(
            project=project,
            stage_key=stage_key,
            title=(request.data.get("title") or "").strip(),
            body=body,
            is_client_visible=bool(vis),
            created_by=request.user,
        )
        AuditLog.objects.create(
            actor=request.user,
            project=project,
            action="OTHER",
            new_state=f"stage_update:{update.id}",
            metadata={
                "event": "stage_update_created",
                "stage_key": stage_key,
                "is_client_visible": update.is_client_visible,
            },
        )
        return Response(
            StageUpdateSerializer(update, context={"request": request}).data,
            status=201,
        )


class StageUpdateDetailView(APIView):
    """
    PATCH /api/supervisor/projects/{pk}/stages/{stage_key}/updates/{update_id}/
    DELETE same path
    Toggle visibility, edit body/title, or delete.
    """
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def get_object(self, pk, stage_key, update_id):
        try:
            project = ReyproProject.objects.get(pk=pk)
        except ReyproProject.DoesNotExist:
            return None, None, Response({"detail": "Project not found."}, status=404)
        try:
            update = StageUpdate.objects.get(pk=update_id, project=project, stage_key=stage_key)
        except StageUpdate.DoesNotExist:
            return None, None, Response({"detail": "Update not found."}, status=404)
        return project, update, None

    def patch(self, request, pk, stage_key, update_id):
        project, update, err = self.get_object(pk, stage_key, update_id)
        if err:
            return err

        if "title" in request.data:
            update.title = (request.data.get("title") or "").strip()
        if "body" in request.data:
            body = (request.data.get("body") or "").strip()
            if body:
                update.body = body
        if "is_client_visible" in request.data:
            vis = request.data.get("is_client_visible")
            if isinstance(vis, str):
                vis = vis.lower() in ("1", "true", "yes", "on")
            update.is_client_visible = bool(vis)
        update.save()
        return Response(StageUpdateSerializer(update, context={"request": request}).data)

    def delete(self, request, pk, stage_key, update_id):
        project, update, err = self.get_object(pk, stage_key, update_id)
        if err:
            return err
        update.delete()
        return Response(status=204)


class ProjectSelectionSummaryView(APIView):
    """GET /api/supervisor/projects/{pk}/selection-summary/"""
    permission_classes = [IsAuthenticated, IsSiteSupervisor, HasProjectScope]

    def get(self, request, pk):
        try:
            project = ReyproProject.objects.get(pk=pk)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)
        from apps.projects.selection_summary import build_selection_summary, build_consolidated_by_subcategory
        if request.query_params.get("consolidated") in ("1", "true", "yes"):
            return Response(build_consolidated_by_subcategory(project))
        return Response(build_selection_summary(project))


class ApprovalsQueueView(APIView):
    """GET /api/supervisor/approvals/?phase=&status=&brand=&q="""
    permission_classes = [IsAuthenticated, IsSiteSupervisor]

    def get(self, request):
        from django.db.models import Count, Q, Sum, F
        from apps.projects.phase_utils import normalize_phase, phase_filter_values
        from apps.projects.models import ApprovalStage, SelectionCategoryItem
        from django.utils import timezone
        from datetime import timedelta

        status_f = request.query_params.get("status") or ""
        phase = request.query_params.get("phase")
        brand = request.query_params.get("brand")
        q = (request.query_params.get("q") or "").strip()

        stage_qs = ApprovalStage.objects.select_related(
            "project", "project__client", "project__brand"
        ).prefetch_related("project__selection_items").filter(
            stage_key__in=["sof_external", "harvey_norman", "window_selection"]
        )
        if status_f == "all":
            pass
        elif status_f == "reopen_requested":
            stage_qs = stage_qs.filter(reopen_requested_at__isnull=False)
        elif status_f:
            stage_qs = stage_qs.filter(status=status_f)
        else:
            stage_qs = stage_qs.filter(
                Q(status__in=["submitted", "under_review", "revision_requested"])
                | Q(reopen_requested_at__isnull=False)
            )
        if brand:
            stage_qs = stage_qs.filter(
                Q(project__brand_id=brand) | Q(project__brand__slug=brand)
            )
        if q:
            stage_qs = stage_qs.filter(
                Q(project__title__icontains=q)
                | Q(project__client__email__icontains=q)
                | Q(project__client__first_name__icontains=q)
            )

        rows = []
        for stage in stage_qs.order_by("-updated_at")[:100]:
            stage_phase = {
                "sof_external": "sof",
                "harvey_norman": "internal",
                "window_selection": "windows",
            }.get(stage.stage_key)
            # Filter the prefetched lines in Python: no extra queries per row
            items = [it for it in stage.project.selection_items.all() if it.phase == stage_phase]
            pending = sum(1 for it in items if not it.is_approved)
            total = len(items)
            amount = sum(
                float(it.unit_price) * float(it.quantity or 1) for it in items if it.unit_price is not None
            )
            client = stage.project.client
            rows.append({
                "stage_id": stage.id,
                "stage_key": stage.stage_key,
                "phase": stage_phase,
                "status": stage.status,
                "project_id": stage.project_id,
                "project_title": stage.project.title,
                "client_name": f"{client.first_name} {client.last_name}".strip() or client.email,
                "client_email": client.email,
                "item_count": total,
                "pending_count": pending,
                "total_amount": amount,
                "submitted_at": stage.submitted_at.isoformat() if stage.submitted_at else None,
                "last_activity_at": stage.updated_at.isoformat() if stage.updated_at else None,
                "is_locked": bool(stage.is_locked),
                "lock_override": stage.lock_override,
                "reopen_requested_at": stage.reopen_requested_at.isoformat() if stage.reopen_requested_at else None,
                "reopen_request_note": stage.reopen_request_note,
            })

        week_ago = timezone.now() - timedelta(days=7)
        counters = {
            "awaiting_review": ApprovalStage.objects.filter(
                status__in=["submitted", "under_review"],
                stage_key__in=["sof_external", "harvey_norman", "window_selection"],
            ).count(),
            "changes_requested": ApprovalStage.objects.filter(
                status="revision_requested",
                stage_key__in=["sof_external", "harvey_norman", "window_selection"],
            ).count(),
            "reopen_requests": ApprovalStage.objects.filter(
                reopen_requested_at__isnull=False,
                stage_key__in=["sof_external", "harvey_norman", "window_selection"],
            ).count(),
            "approved_this_week": ApprovalStage.objects.filter(
                status="approved",
                reviewed_at__gte=week_ago,
                stage_key__in=["sof_external", "harvey_norman", "window_selection"],
            ).count(),
        }
        return Response({"results": rows, "counters": counters})

# ---- In-app notifications ----
from apps.projects.models import Notification as ProjectNotification


class NotificationListView(APIView):
    """GET list / POST mark-read for the current staff user."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = ProjectNotification.objects.filter(user=request.user).order_by("-created_at")[:50]
        unread = ProjectNotification.objects.filter(user=request.user, is_read=False).count()
        data = [
            {
                "id": n.id,
                "title": n.title,
                "body": n.body,
                "kind": n.kind,
                "link": n.link,
                "is_read": n.is_read,
                "created_at": n.created_at.isoformat() if n.created_at else "",
                "project_id": n.project_id,
            }
            for n in qs
        ]
        return Response({"unread": unread, "results": data})

    def post(self, request):
        ids = request.data.get("ids") if isinstance(request.data, dict) else None
        qs = ProjectNotification.objects.filter(user=request.user, is_read=False)
        if ids:
            qs = qs.filter(id__in=ids)
        updated = qs.update(is_read=True)
        return Response({"marked": updated})
