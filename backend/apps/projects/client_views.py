import logging
"""
Staff CRUD for clients (role=client users).
Mounted at /api/supervisor/clients/
"""
from apps.projects.pricing import with_pricing_memo
from apps.accounts.credentials import send_credentials, temp_password
from apps.accounts.signals import no_welcome_email
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Count, Q
from rest_framework import status, viewsets
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework import serializers

from apps.accounts.models import UserProfile, Role
from apps.accounts.permissions import IsSiteSupervisor
from apps.brands.models import CompanyBrand
from apps.projects.serializers import (
    ReyproProjectListSerializer,
    ClientReyproProjectDetailSerializer,
    ApprovalStageSerializer,
    CatalogProductSerializer,
    CatalogProductListSerializer,
    SelectionCategorySerializer,
    SelectionCategoryItemSerializer,
)

User = get_user_model()


class ClientSerializer(serializers.ModelSerializer):
    role = serializers.CharField(source="profile.role", read_only=True)
    phone = serializers.CharField(source="profile.phone", required=False, allow_blank=True)
    notes = serializers.CharField(source="profile.notes", required=False, allow_blank=True)
    is_client = serializers.BooleanField(source="profile.is_client", read_only=True)
    brand_ids = serializers.PrimaryKeyRelatedField(
        source="profile.brands",
        many=True,
        queryset=CompanyBrand.objects.all(),
        required=False,
    )
    brand_names = serializers.SerializerMethodField()
    project_count = serializers.IntegerField(read_only=True, required=False)
    password = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = User
        fields = [
            "id",
            "email",
            "first_name",
            "last_name",
            "is_active",
            "role",
            "phone",
            "notes",
            "is_client",
            "brand_ids",
            "brand_names",
            "project_count",
            "password",
            "date_joined",
            "last_login",
        ]
        read_only_fields = ("date_joined", "last_login")

    def get_brand_names(self, obj):
        profile = getattr(obj, "profile", None)
        if not profile:
            return []
        return [b.name for b in profile.brands.all()]  # prefetched

    def validate_email(self, value):
        value = (value or "").strip().lower()
        if not value:
            raise serializers.ValidationError("Email is required.")
        qs = User.objects.filter(email__iexact=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return value

    def create(self, validated_data):
        profile_data = validated_data.pop("profile", {})
        brands = profile_data.pop("brands", [])
        # Blank = generate one; it is emailed to the new user
        password = validated_data.pop("password", None) or temp_password()
        email = validated_data["email"]

        with no_welcome_email():  # the login-details email replaces it
            user = User.objects.create_user(
                username=email.split("@")[0][:30] + str(User.objects.count()),
                email=email,
                password=password,
                first_name=validated_data.get("first_name", ""),
                last_name=validated_data.get("last_name", ""),
                is_active=validated_data.get("is_active", True),
            )
            profile, _ = UserProfile.objects.get_or_create(
                user=user,
                defaults={
                    "role": Role.CLIENT,
                    "phone": profile_data.get("phone", ""),
                    "notes": profile_data.get("notes", ""),
                    "is_client": True,
                    "is_reypro": True,
                },
            )
            # Force client role for this endpoint
            profile.role = Role.CLIENT
            profile.is_client = True
            profile.phone = profile_data.get("phone", profile.phone)
            profile.notes = profile_data.get("notes", profile.notes)
            profile.save()
            if brands:
                profile.brands.set(brands)
        send_credentials(user, password)
        return user

    def update(self, instance, validated_data):
        profile_data = validated_data.pop("profile", {})
        brands = profile_data.pop("brands", None)
        password = validated_data.pop("password", None)

        for attr in ("email", "first_name", "last_name", "is_active"):
            if attr in validated_data:
                setattr(instance, attr, validated_data[attr])
        if password:
            instance.set_password(password)
        instance.save()

        profile = getattr(instance, "profile", None)
        if profile is None:
            profile = UserProfile.objects.create(
                user=instance, role=Role.CLIENT, is_client=True
            )
        if "phone" in profile_data:
            profile.phone = profile_data["phone"]
        if "notes" in profile_data:
            profile.notes = profile_data["notes"]
        # Keep as client on this endpoint
        profile.role = Role.CLIENT
        profile.is_client = True
        profile.save()
        if brands is not None:
            profile.brands.set(brands)
        if password:
            send_credentials(instance, password)
        return instance


class ClientViewSet(viewsets.ModelViewSet):
    """
    GET    /api/supervisor/clients/
    POST   /api/supervisor/clients/
    GET    /api/supervisor/clients/{id}/
    PATCH  /api/supervisor/clients/{id}/
    PUT    /api/supervisor/clients/{id}/
    DELETE /api/supervisor/clients/{id}/  (soft-deactivate if projects exist)
    """
    permission_classes = [IsAuthenticated, IsSiteSupervisor]
    serializer_class = ClientSerializer
    search_fields = ["email", "first_name", "last_name", "profile__phone"]
    ordering = ["email"]

    def get_queryset(self):
        qs = (
            User.objects.filter(
                Q(profile__role=Role.CLIENT) | Q(profile__is_client=True),
                is_staff=False,
                is_superuser=False,
            )
            .select_related("profile")
            .prefetch_related("profile__brands")
            .annotate(project_count=Count("reypro_projects", distinct=True))
        )
        q = (self.request.query_params.get("search") or "").strip()
        if q:
            qs = qs.filter(
                Q(email__icontains=q)
                | Q(first_name__icontains=q)
                | Q(last_name__icontains=q)
                | Q(profile__phone__icontains=q)
            )
        active = self.request.query_params.get("is_active")
        if active in ("1", "true", "True"):
            qs = qs.filter(is_active=True)
        elif active in ("0", "false", "False"):
            qs = qs.filter(is_active=False)
        return qs.order_by("email")

    def destroy(self, request, *args, **kwargs):
        """
        DELETE /clients/{id}/            -> permanently deletes the client AND their projects
        DELETE /clients/{id}/?soft=true  -> only deactivates the account
        """
        profile = getattr(request.user, "profile", None)
        if not (request.user.is_superuser or (profile and profile.role in ("admin", "office"))):
            return Response({"detail": "Only admin/office can delete clients."}, status=403)
        instance = self.get_object()
        if instance.pk == request.user.pk:
            return Response({"detail": "You cannot delete your own account."}, status=400)
        if request.query_params.get("soft") in ("1", "true", "True"):
            instance.is_active = False
            instance.save(update_fields=["is_active"])
            return Response({"detail": "Client deactivated.", "id": instance.id, "is_active": False})
        UserProfile.objects.filter(user=instance).delete()
        instance.delete()  # projects cascade via ReyproProject.client
        return Response(status=status.HTTP_204_NO_CONTENT)


# ─────────────────────────────────────────────────────────────────────────────
# Client portal API (mounted at /api/client/)
# Used by apps.projects.urls — separate from staff ClientViewSet above.
# ─────────────────────────────────────────────────────────────────────────────
from django.utils import timezone
from rest_framework.views import APIView

from apps.projects.models import (
    ReyproProject,
    ApprovalStage,
    SelectionCategory,
    SelectionCategoryItem,
    CatalogProduct,
)
from apps.projects.serializers import (
    ReyproProjectListSerializer,
    ClientReyproProjectDetailSerializer,
    ApprovalStageSerializer,
    CatalogProductSerializer,
    SelectionCategorySerializer,
    SelectionCategoryItemSerializer,
)


def _client_projects_qs(user):
    """Projects owned by this client user."""
    return ReyproProject.objects.filter(client=user, is_active=True).select_related(
        "brand", "client", "site_supervisor", "selection_coordinator"
    )


def _get_client_project(user, pk):
    try:
        return _client_projects_qs(user).get(pk=pk)
    except ReyproProject.DoesNotExist:
        return None


class ClientMyProjectsView(APIView):
    """GET /api/client/projects/ — list projects for the authenticated client."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = _client_projects_qs(request.user).prefetch_related("approval_stages").order_by("-updated_at")
        data = ReyproProjectListSerializer(qs, many=True, context={"request": request}).data
        return Response(data)


class ClientProjectDetailView(APIView):
    """GET /api/client/projects/<pk>/ — client-safe project detail.

    Pass ?light=1 for a faster payload (stages only, no selection images /
    documents / variations). Use the full response on progress/detail screens.
    """

    permission_classes = [IsAuthenticated]

    @with_pricing_memo
    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)

        light = str(request.query_params.get("light") or "").lower() in ("1", "true", "yes")

        qs = (
            ReyproProject.objects.filter(pk=project.pk)
            .select_related("brand", "client", "site_supervisor")
        )
        if light:
            qs = qs.prefetch_related("approval_stages")
        else:
            qs = qs.prefetch_related(
                "approval_stages",
                "selection_items__selection_category",
                "selection_items__subcategory",
                "selection_items__catalog_product",
                "selection_items__images",
                "documents",
                "stage_updates",
                "variations",
            )
        project = qs.first()
        data = ClientReyproProjectDetailSerializer(project, context={"request": request}).data
        return Response(data)


class ClientHomeBootstrapView(APIView):
    """GET /api/client/bootstrap/

    One round-trip for the client landing page: active project (light detail),
    project list, and selection count. Cuts the post-login waterfall.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        from django.core.cache import cache

        cache_key = "client:bootstrap:v1:u%s" % request.user.pk
        hit = cache.get(cache_key)
        if hit is not None:
            return Response(hit)

        qs = _client_projects_qs(request.user).prefetch_related("approval_stages").order_by("-updated_at")
        projects = list(qs[:20])
        context = {"request": request}
        project_list = ReyproProjectListSerializer(projects, many=True, context=context).data

        primary = projects[0] if projects else None
        detail = None
        selection_count = 0
        if primary is not None:
            full = (
                ReyproProject.objects.filter(pk=primary.pk)
                .select_related("brand", "client", "site_supervisor")
                .prefetch_related("approval_stages")
                .first()
            )
            detail = ClientReyproProjectDetailSerializer(full, context=context).data
            selection_count = full.selection_items.count() if full else 0

        payload = {
            "projects": project_list,
            "project": detail,
            "selection_count": selection_count,
        }
        cache.set(cache_key, payload, 20)
        return Response(payload)


class ClientStageDetailView(APIView):
    """GET /api/client/projects/<pk>/stages/<stage_key>/"""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk, stage_key):
        from django.db.models import Q
        from apps.projects.serializers import StageUpdateSerializer, ProjectDocumentSerializer

        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        try:
            stage = project.approval_stages.get(stage_key=stage_key)
        except ApprovalStage.DoesNotExist:
            return Response({"detail": "Stage not found."}, status=status.HTTP_404_NOT_FOUND)
        updates = project.stage_updates.filter(
            stage_key=stage_key, is_client_visible=True
        ).order_by("-created_at")
        from apps.projects.phase_utils import STAGE_TO_PHASE, phase_filter_values

        # Documents pile up through the pipeline: this phase's own documents plus those carried
        # forward from earlier APPROVED phases. A locked phase shows nothing yet.
        from apps.projects.document_phases import documents_visible_in_stage, visibility_context

        documents, phase_open = documents_visible_in_stage(project, stage_key, request.user)
        doc_ctx = visibility_context(project, request.user)
        from apps.projects.serializers import SelectionCategoryItemSerializer

        selection_items = []
        stage_phase = STAGE_TO_PHASE.get(stage_key)
        if stage_phase:
            sel_qs = (
                project.selection_items.filter(phase__in=phase_filter_values(stage_phase))
                .select_related("selection_category", "catalog_product")
                .prefetch_related("images")
            )
            selection_items = SelectionCategoryItemSerializer(
                sel_qs, many=True, context={"request": request}
            ).data
        return Response(
            {
                "stage": ApprovalStageSerializer(stage).data,
                "status": stage.status,
                "feedback": stage.feedback,
                "selection_items": selection_items,
                "updates": StageUpdateSerializer(updates, many=True, context={"request": request}).data,
                "documents": ProjectDocumentSerializer(
                    documents, many=True, context={"request": request, "doc_vis": doc_ctx}
                ).data,
                "documents_phase_open": phase_open,
                "project_id": project.id,
                "stage_key": stage_key,
            }
        )


class ClientSubmitStageView(APIView):
    """POST /api/client/projects/<pk>/stages/<stage_key>/submit/"""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk, stage_key):
        from apps.projects.notify import notify_staff

        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        try:
            stage = project.approval_stages.get(stage_key=stage_key)
        except ApprovalStage.DoesNotExist:
            return Response({"detail": "Stage not found."}, status=status.HTTP_404_NOT_FOUND)

        if stage.is_locked:
            return Response(
                {"detail": "This stage is locked and cannot be submitted."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if stage.status in ("approved", "overridden"):
            return Response(
                {"detail": "This stage is already approved."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        note = (request.data.get("note") or request.data.get("feedback") or "").strip()
        if note:
            stage.feedback = note
            stage.save(update_fields=["feedback", "updated_at"])

        from apps.projects.phase_utils import STAGE_TO_PHASE
        from apps.projects.selection_lifecycle import submit_phase
        phase = STAGE_TO_PHASE.get(stage_key) or stage_key
        try:
            run = submit_phase(project, phase, actor=request.user)
        except ValueError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)

        stage.refresh_from_db()
        data = ApprovalStageSerializer(stage).data
        data["selection_phase_status"] = run.status
        data["skip_invoice"] = run.skip_invoice
        data["has_upgrades"] = run.has_upgrades
        return Response(data)


class ClientRequestChangesView(APIView):
    """
    POST /api/client/projects/<pk>/stages/<stage_key>/request-changes/

    - Phase approved / locked: the client NOTIFIES staff that they want it reopened.
      Nothing unlocks automatically; an admin reopens/unlocks it.
    - Phase still open: sends it back as "revision_requested" (message required).
    """

    permission_classes = [IsAuthenticated]

    def post(self, request, pk, stage_key):
        from apps.projects.models import StageMessage
        from apps.projects.notify import notify_staff
        from apps.supervisor.models import AuditLog

        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        try:
            stage = project.approval_stages.get(stage_key=stage_key)
        except ApprovalStage.DoesNotExist:
            return Response({"detail": "Stage not found."}, status=status.HTTP_404_NOT_FOUND)

        message = (
            request.data.get("message")
            or request.data.get("feedback")
            or request.data.get("note")
            or ""
        ).strip()

        locked_or_approved = stage.is_locked or stage.status in ("approved", "overridden")
        if locked_or_approved:
            if stage.reopen_requested_at:
                data = ApprovalStageSerializer(stage).data
                data["reopen_requested"] = True
                data["detail"] = "Your request is already with the team. We will notify you when it is reopened."
                return Response(data)

            stage.reopen_requested_at = timezone.now()
            stage.reopen_request_note = message
            stage.save(update_fields=["reopen_requested_at", "reopen_request_note", "updated_at"])

            label = stage.get_stage_key_display()
            client_name = request.user.get_full_name() or request.user.email
            StageMessage.objects.create(
                stage=stage,
                author=request.user,
                role="client",
                body=message or "Client asked to reopen this phase.",
                kind="request_changes",
            )
            notify_staff(
                project,
                f"Reopen requested: {label}",
                body=f"{client_name} asked to reopen {label} on {project.title}."
                + (f" Note: {message}" if message else ""),
                kind="REOPEN_REQUESTED",
                exclude=request.user,
            )
            AuditLog.objects.create(
                actor=request.user,
                project=project,
                action="OTHER",
                previous_state=stage.status,
                new_state="reopen_requested",
                metadata={"event": "reopen_request", "stage_key": stage.stage_key, "note": message},
            )
            data = ApprovalStageSerializer(stage).data
            data["reopen_requested"] = True
            data["detail"] = "Request sent. Our team will reopen this phase and notify you."
            return Response(data)

        if not message:
            return Response(
                {"detail": "A message is required when requesting changes."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        stage.status = "revision_requested"
        stage.feedback = message
        stage.save(update_fields=["status", "feedback", "updated_at"])
        label = stage.get_stage_key_display()
        notify_staff(
            project,
            f"Client requested changes: {label}",
            body=message,
            kind="REVISION_REQUESTED",
            exclude=request.user,
        )
        return Response(ApprovalStageSerializer(stage).data)


class ClientNotificationListView(APIView):
    """
    GET  /api/client/notifications/   -> { unread, results: [...] }
    POST /api/client/notifications/   -> mark read (body: { ids: [..] } or empty = all)
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        from apps.projects.models import Notification

        qs = Notification.objects.filter(user=request.user).order_by("-created_at")[:50]
        unread = Notification.objects.filter(user=request.user, is_read=False).count()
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
        from apps.projects.models import Notification

        ids = request.data.get("ids") if isinstance(request.data, dict) else None
        qs = Notification.objects.filter(user=request.user, is_read=False)
        if ids:
            qs = qs.filter(id__in=ids)
        return Response({"marked": qs.update(is_read=True)})


class SubcategoryLocked(Exception):
    """Raised when a subcategory already has an approved selection."""


class ProductNotAvailable(Exception):
    """Raised when a product is not offered to the project."""


class ContractRequired(ProductNotAvailable):
    """No active contract — marketplace locked."""


class UnavailableForPackage(ProductNotAvailable):
    """Product/variant/colour is UNAVAILABLE for the contract package."""


class PhaseClosed(ProductNotAvailable):
    """Raised when the selection step is still locked (previous step not approved)."""


def _closed_phase_reason(project, phase_raw):
    """Return a message if ``phase_raw`` is currently locked for the client, else None.

    Mirrors the client journey: Internal opens only after SOF is approved and
    Windows only after Internal is approved (unless an admin unlocked it).
    """
    from apps.projects.phase_utils import normalize_phase
    from apps.projects.workflow import phase_access_for_project

    canon = normalize_phase(phase_raw)
    if not canon:
        return None
    states = getattr(project, "_phase_access_cache", None)
    if states is None:
        states = {r["phase"]: r for r in phase_access_for_project(project)}
        project._phase_access_cache = states
    row = states.get(canon)
    if row and row.get("state") == "locked":
        return row.get("reason") or "This step is locked until the previous step is approved."
    return None


def _scope_from_request(request):
    """Resolve the project (and its brand) a catalogue request is scoped to.

    ``?project=<id>`` is validated against the caller's own projects. Returns
    ``(project_or_None, brand_id_or_None, error_response_or_None)``.
    """
    project_id = request.query_params.get("project") or request.query_params.get("project_id")
    if project_id and str(project_id).isdigit():
        project = _get_client_project(request.user, int(project_id))
        if not project:
            return None, None, Response(
                {"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND
            )
        return project, project.brand_id, None
    brand_id = request.query_params.get("brand") or request.query_params.get("brand_id")
    return None, brand_id or None, None


def _categories_for_project(qs, project):
    """Categories this project may see.

    A category is visible when it has no project restriction (empty M2M) or
    explicitly lists this project. Subcategories also require a visible parent.

    Note: do NOT use projects__isnull=True on M2M — it is unreliable. Count
    related projects instead so global categories (including SOF) always show.
    """
    if project is None:
        return qs
    from django.db.models import Count

    qs = qs.annotate(_project_count=Count("projects", distinct=True))
    own = Q(_project_count=0) | Q(projects=project)
    # Parent restricted to other projects only → hide children
    parent_restricted_ids = list(
        SelectionCategory.objects.annotate(_pc=Count("projects", distinct=True))
        .filter(_pc__gt=0)
        .exclude(projects=project)
        .values_list("id", flat=True)
    )
    frontier = parent_restricted_ids
    while frontier:  # hide every level below a restricted category
        frontier = list(SelectionCategory.objects.filter(parent_id__in=frontier)
                        .exclude(id__in=parent_restricted_ids).values_list("id", flat=True))
        parent_restricted_ids += frontier
    parent_ok = Q(parent__isnull=True) | ~Q(parent_id__in=parent_restricted_ids)
    return qs.filter(own).filter(parent_ok).distinct()


def _products_for_project(qs, project):
    """Products this project may see / select: ONLY those explicitly assigned.

    A product is available to a project when the project is in the product's
    ``projects`` M2M. Assignment is authoritative: it is NOT additionally
    gated on the product's category / subcategory being project-scoped (that
    previously rejected assigned products whose folder was restricted to a
    different project, producing "This product is not available for this
    project").
    """
    if project is None:
        return qs
    return qs.filter(projects=project).distinct()


def _categories_with_assigned_products(project):
    """IDs of categories (folders) that hold >=1 active product assigned to
    ``project`` -- directly, via subcategory, or as the parent of a
    subcategory that does."""
    ids = set()
    rows = CatalogProduct.objects.filter(is_active=True, projects=project).values_list(
        "selection_category_id", "subcategory_id"
    )
    sub_ids = set()
    for cat_id, sub_id in rows:
        if cat_id:
            ids.add(cat_id)
        if sub_id:
            ids.add(sub_id)
            sub_ids.add(sub_id)
    for node in SelectionCategory.objects.filter(pk__in=sub_ids):
        ids.update(c.pk for c in node.lineage())
    return ids


EDITABLE_STATUSES = ("draft", "changes_required")


def _release_reopened_approvals(project):
    """Self-heal: a phase that staff reopened / sent back for revision must be
    editable, so any line still flagged approved there is stale -> clear it.

    A phase counts as reopened when its stage is explicitly unlocked by an admin
    (lock_override == "unlocked", cleared again on re-approval) or is in
    "revision_requested". Genuinely approved phases are never touched.
    """
    from apps.projects.phase_utils import STAGE_TO_PHASE, phase_filter_values

    released = 0
    for st in project.approval_stages.all():
        phase = STAGE_TO_PHASE.get(st.stage_key)
        if not phase:
            continue
        if st.status in ("approved", "overridden"):
            continue
        unlocked = (getattr(st, "lock_override", "") or "") == "unlocked"
        sent_back = st.status == "revision_requested"
        if not (sent_back or (unlocked and st.status != "submitted")):
            continue
        lines = project.selection_items.filter(phase__in=phase_filter_values(phase))
        released += lines.filter(is_approved=True).update(
            is_approved=False, approved_at=None, approved_by=None, selection_status="changes_required")
        if sent_back:  # older data: rejected lines stuck as "submitted" never showed in the bag
            released += lines.filter(selection_status__in=["submitted", "awaiting_signature"]).update(
                selection_status="changes_required")
    return released


class ClientCatalogProductsView(APIView):
    """GET /api/client/catalog-products/ — slim catalogue for client marketplace."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        from apps.projects.catalog_cache import cached_get

        return cached_get(request, "client-products-v2", lambda: self._build(request))

    def _build(self, request):
        from apps.projects.serializers import CatalogProductListSerializer

        qs = CatalogProduct.objects.filter(is_active=True).select_related(
            "brand", "selection_category__parent", "subcategory"
        )
        project, brand_id, err = _scope_from_request(request)
        if err:
            return err
        phase = request.query_params.get("phase")
        category = request.query_params.get("category") or request.query_params.get(
            "selection_category"
        )
        if brand_id:
            qs = qs.filter(Q(brand_id=brand_id) | Q(brand__isnull=True))
        if phase:
            from apps.projects.phase_utils import phase_filter_values

            vals = phase_filter_values(phase)
            qs = qs.filter(
                Q(phase__in=vals)
                | Q(selection_category__phase__in=vals)
                | Q(subcategory__phase__in=vals)
            ).distinct()
        if category:
            if str(category).isdigit():
                qs = qs.filter(selection_category_id=category)
            else:
                qs = qs.filter(selection_category__key=category)
        subcategory = request.query_params.get("subcategory")
        if subcategory and str(subcategory).isdigit():
            qs = qs.filter(subcategory_id=subcategory)

        qs = _products_for_project(qs, project)
        # Only primary-ish gallery rows; keep prefetch tight
        qs = (
            qs.order_by("sort_order", "name")
            .prefetch_related("gallery_images")
        )
        # Hard safety cap so a bad catalogue can't melt the worker
        products = list(qs[:500])
        data = CatalogProductListSerializer(
            products, many=True, context={"request": request}
        ).data

        if project is not None:
            from apps.projects.pricing_bulk import annotate_catalog_rows

            colour = (request.query_params.get("colour") or "").strip() or None
            data = list(data)
            if not annotate_catalog_rows(
                project,
                products,
                data,
                colour=colour,
                phase=request.query_params.get("phase"),
            ):
                resp = Response(
                    {
                        "results": [],
                        "marketplace_locked": True,
                        "message": "Available once your contract is signed.",
                        "package": None,
                    }
                )
                resp["Cache-Control"] = "private, max-age=30"
                return resp

        resp = Response(data)
        # Browser can reuse for 60s; still authenticated so private
        resp["Cache-Control"] = "private, max-age=60"
        return resp


class ClientCatalogCountsView(APIView):
    """GET /api/client/catalog-counts/?project=<id> - numbers for the Marketplace hub cards.

    Counts in the database instead of making the page download and price both catalogues.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        from apps.projects.phase_utils import phase_filter_values

        project, brand_id, err = _scope_from_request(request)
        if err:
            return err
        if project is None:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)

        products = CatalogProduct.objects.filter(is_active=True)
        if brand_id:
            products = products.filter(Q(brand_id=brand_id) | Q(brand__isnull=True))
        products = _products_for_project(products, project)

        payload = {}
        for phase in ("sof", "internal"):
            values = phase_filter_values(phase)
            payload[phase] = {
                "products": products.filter(
                    Q(phase__in=values)
                    | Q(selection_category__phase__in=values)
                    | Q(subcategory__phase__in=values)
                ).distinct().count(),
                "selected": project.selection_items.filter(phase__in=values).count(),
            }
        return Response(payload)


class ClientMarketplaceBootstrapView(APIView):
    """GET /api/client/marketplace-bootstrap/?phase=<phase>[&project=<id>]

    Everything the marketplace needs in one request: project, categories,
    products, existing selections and phase access. Applies the same scoping
    rules as the individual catalogue / category / selection endpoints.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        project, _, err = _scope_from_request(request)
        if err:
            return err
        if project is None:
            project = _client_projects_qs(request.user).order_by("-updated_at").first()

        payload = {
            "project": None,
            "categories": [],
            "products": [],
            "selections": [],
            "phase_access": [],
            "marketplace_locked": False,
            "message": None,
        }
        if project is None:
            payload["message"] = "No project found for your account"
            return Response(payload)

        from apps.projects.phase_utils import phase_filter_values
        from apps.projects.pricing_bulk import annotate_catalog_rows
        from apps.projects.serializers import CatalogProductListSerializer
        from apps.projects.workflow import phase_access_for_project

        context = {"request": request}
        phase = request.query_params.get("phase")
        brand_q = Q(brand_id=project.brand_id) | Q(brand__isnull=True)

        payload["project"] = ReyproProjectListSerializer(project, context=context).data
        payload["phase_access"] = phase_access_for_project(project)

        categories = SelectionCategory.objects.filter(
            brand_q, is_active=True, pk__in=_categories_with_assigned_products(project)
        )
        products_qs = CatalogProduct.objects.filter(brand_q, is_active=True).select_related(
            "brand", "selection_category", "subcategory"
        )
        selections = project.selection_items.select_related(
            "selection_category", "subcategory", "catalog_product"
        ).prefetch_related("images", "catalog_product__gallery_images")

        if phase:
            values = phase_filter_values(phase)
            categories = categories.filter(phase__in=values)
            products_qs = products_qs.filter(
                Q(phase__in=values)
                | Q(selection_category__phase__in=values)
                | Q(subcategory__phase__in=values)
            )
            selections = selections.filter(phase__in=values)

        products = list(
            _products_for_project(products_qs, project)
            .order_by("sort_order", "name")
            .prefetch_related("gallery_images")[:500]
        )
        rows = list(CatalogProductListSerializer(products, many=True, context=context).data)
        if products and not annotate_catalog_rows(project, products, rows, phase=phase):
            payload["marketplace_locked"] = True
            payload["message"] = "Available once your contract is signed."
            return Response(payload)

        payload["categories"] = SelectionCategorySerializer(
            categories.order_by("sort_order", "label"), many=True
        ).data
        payload["products"] = rows
        payload["selections"] = SelectionCategoryItemSerializer(
            selections, many=True, context=context
        ).data
        return Response(payload)


class ClientSelectionCategoriesView(APIView):
    """GET /api/client/selection-categories/"""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        from django.db.models import Q

        from apps.projects.phase_utils import phase_filter_values

        qs = SelectionCategory.objects.filter(is_active=True)
        project, brand_id, err = _scope_from_request(request)
        if err:
            return err
        if brand_id:
            qs = qs.filter(Q(brand_id=brand_id) | Q(brand__isnull=True))
        phase = request.query_params.get("phase")
        if phase:
            qs = qs.filter(phase__in=phase_filter_values(phase))
        if project is not None:
            # Show only folders that contain a product assigned to this project.
            qs = qs.filter(pk__in=_categories_with_assigned_products(project))
        qs = qs.order_by("sort_order", "label")
        data = SelectionCategorySerializer(qs, many=True).data
        return Response(data)


class ClientProjectSelectionsView(APIView):
    """
    GET  /api/client/projects/<pk>/selections/
    POST /api/client/projects/<pk>/selections/  (single)
    POST /api/client/projects/<pk>/selections/bulk/  (list)
    """

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        qs = project.selection_items.select_related(
            "selection_category", "subcategory", "catalog_product"
        ).prefetch_related("images", "catalog_product__gallery_images")
        phase = request.query_params.get("phase")
        if phase:
            from apps.projects.phase_utils import phase_filter_values

            qs = qs.filter(phase__in=phase_filter_values(phase))
        data = SelectionCategoryItemSerializer(qs, many=True, context={"request": request}).data
        return Response(data)

    @with_pricing_memo  # saving lines never changes contract/price data, so read each once
    def post(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        _release_reopened_approvals(project)

        # Accepted shapes:
        #   [ {...}, ... ]
        #   { "items": [ ... ] }
        #   { "lines": [ ... ], "phase": "sof", "replace": true }  ← SelectionPicker / Studio
        #   { single selection fields }
        payload = request.data
        items_data = None
        replace = False
        bulk_phase = None
        if isinstance(payload, list):
            items_data = payload
        elif isinstance(payload, dict):
            if "items" in payload or "lines" in payload:
                items_data = payload.get("items") or payload.get("lines") or []
                replace = bool(payload.get("replace"))
                bulk_phase = (payload.get("phase") or "").strip() or None
            # else: single-item dict

        if items_data is not None:
            if not isinstance(items_data, list):
                return Response(
                    {"detail": "Provide 'lines' or 'items' as a list of selections."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if len(items_data) == 0:
                return Response(
                    {"detail": "Provide a non-empty 'lines' or 'items' array."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # Everything below runs in one transaction: if any line is rejected
            # (locked / not assigned) the "replace" delete is rolled back too, so
            # a failed save never wipes the client's existing selections.
            created = []
            errors = []
            with transaction.atomic():
                # Optional replace: drop unapproved lines for this phase before inserting
                if replace:
                    from apps.projects.phase_utils import phase_filter_values, normalize_phase
                    qs = project.selection_items.filter(
                        is_approved=False, selection_status__in=EDITABLE_STATUSES)
                    phase = bulk_phase or (items_data[0].get("phase") if isinstance(items_data[0], dict) else None)
                    if phase:
                        qs = qs.filter(phase__in=phase_filter_values(phase))
                    qs.delete()

                for idx, item in enumerate(items_data):
                    if not isinstance(item, dict):
                        errors.append({"index": idx, "detail": "Each line must be an object."})
                        continue
                    # Inherit bulk phase when line omits it
                    if bulk_phase and not item.get("phase"):
                        item = {**item, "phase": bulk_phase}
                    try:
                        obj = self._create_item(project, item)
                    except SubcategoryLocked as exc:
                        transaction.set_rollback(True)
                        return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
                    except UnavailableForPackage as exc:
                        transaction.set_rollback(True)
                        return Response({"detail": str(exc)}, status=422)
                    except ProductNotAvailable as exc:
                        transaction.set_rollback(True)
                        code = 403 if isinstance(exc, (ContractRequired, PhaseClosed)) else 422
                        return Response({"detail": str(exc)}, status=code)
                    if obj:
                        created.append(obj)
                    else:
                        errors.append({
                            "index": idx,
                            "detail": "Need a product name or valid catalog_product id.",
                        })

            if not created and errors:
                return Response(
                    {"detail": "Invalid selection payload.", "errors": errors},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            data = SelectionCategoryItemSerializer(
                created, many=True, context={"request": request}
            ).data
            return Response(
                {"created": len(created), "items": data, "errors": errors},
                status=status.HTTP_201_CREATED,
            )

        if not isinstance(payload, dict):
            return Response(
                {"detail": "Invalid selection payload. Send a JSON object or { lines: [...] }."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            obj = self._create_item(project, payload)
        except SubcategoryLocked as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        except UnavailableForPackage as exc:
            return Response({"detail": str(exc)}, status=422)
        except ProductNotAvailable as exc:
            code = 403 if isinstance(exc, (ContractRequired, PhaseClosed)) else 422
            return Response({"detail": str(exc)}, status=code)
        if not obj:
            return Response(
                {
                    "detail": "Invalid selection payload. Provide name and/or catalog_product.",
                    "received_keys": sorted([str(k) for k in payload.keys()]),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            SelectionCategoryItemSerializer(obj, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


    def delete(self, request, pk):
        """
        DELETE /api/client/projects/<pk>/selections/?catalog_product=<id>
        or body: { "catalog_product": id } | { "selection_id": id }
        Unselects an unapproved selection line. Approved lines cannot be removed by the client.
        """
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        _release_reopened_approvals(project)

        data = request.data if isinstance(request.data, dict) else {}
        catalog_id = (
            request.query_params.get("catalog_product")
            or data.get("catalog_product")
        )
        selection_id = (
            request.query_params.get("selection_id")
            or data.get("selection_id")
            or data.get("id")
        )
        sub_id = request.query_params.get("subcategory") or data.get("subcategory")
        cat_id = request.query_params.get("selection_category") or data.get("selection_category")

        qs = project.selection_items.all()
        if selection_id:
            qs = qs.filter(pk=selection_id)
        elif catalog_id:
            qs = qs.filter(catalog_product_id=catalog_id)
        elif sub_id:
            qs = qs.filter(subcategory_id=sub_id)
        elif cat_id:
            qs = qs.filter(selection_category_id=cat_id, subcategory__isnull=True)
        else:
            return Response(
                {"detail": "Provide catalog_product, selection_id, subcategory, or selection_category."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        locked = qs.filter(is_approved=True)
        if locked.exists() and not qs.filter(is_approved=False).exists():
            return Response(
                {"detail": "This selection has been approved and can no longer be changed."},
                status=status.HTTP_409_CONFLICT,
            )
        editable = qs.filter(is_approved=False, selection_status__in=EDITABLE_STATUSES)
        removed = editable.count()
        if not removed and qs.exists():
            return Response(
                {"detail": "This choice is with the office. Ask for changes to edit it."},
                status=status.HTTP_409_CONFLICT,
            )
        editable.delete()
        return Response({"removed": removed, "detail": "Selection removed." if removed else "Nothing to remove."})

    def patch(self, request, pk):
        """
        PATCH /api/client/projects/<pk>/selections/
        Body: { "catalog_product": id, "quantity": n, "colour": "...", "variant": id }
        Updates quantity/colour on an unapproved selection and re-resolves package price.
        Client-sent unit_price / supplier / product_code are ignored.
        """
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        _release_reopened_approvals(project)
        data = request.data if isinstance(request.data, dict) else {}
        catalog_id = data.get("catalog_product")
        selection_id = data.get("selection_id") or data.get("id")
        qs = project.selection_items.filter(is_approved=False)
        if selection_id:
            item = qs.filter(pk=selection_id).first()
        elif catalog_id:
            item = qs.filter(catalog_product_id=catalog_id).first()
        else:
            return Response({"detail": "Provide catalog_product or selection_id."}, status=400)
        if not item:
            return Response({"detail": "Selection not found or already approved."}, status=404)

        closed = _closed_phase_reason(project, item.phase or (item.selection_category.phase if item.selection_category_id else None))
        if closed:
            return Response({"detail": f"This step is locked. {closed}"}, status=403)

        if "colour" in data:
            item.colour = data.get("colour") or ""
        if "finish" in data:
            item.finish = data.get("finish") or ""
        if data.get("image_url"):
            item.image_url = data.get("image_url")

        # Re-resolve server-side price; never trust client unit_price
        from apps.projects.pricing import (
            active_contract, resolve_selection, apply_resolved_price,
            phase_pricing_mode, project_package,
        )
        if active_contract(project) is None:
            return Response({"detail": "Available once your contract is signed."}, status=403)

        product = item.catalog_product
        variant = None
        colour = None
        variant_id = data.get("variant") or data.get("catalog_variant") or data.get("variant_id")
        if variant_id:
            from apps.projects.models import CatalogProductVariant
            variant = CatalogProductVariant.objects.filter(pk=variant_id).first()
            if variant:
                item.catalog_variant = variant
        elif item.catalog_variant_id:
            variant = item.catalog_variant

        colour_id = data.get("colour_finish") or data.get("colour_finish_id")
        if colour_id:
            from apps.projects.models import ColourFinish
            colour = ColourFinish.objects.filter(pk=colour_id).first()
            if colour:
                item.colour_finish = colour
                item.colour = colour.name
        elif item.colour_finish_id:
            colour = item.colour_finish

        if product and not getattr(item, "is_custom_item", False):
            resolved = resolve_selection(
                project, product=product, variant=variant, colour=colour,
                qty=item.quantity or 1,
            )
            if resolved.get("state") == "unavailable":
                return Response(
                    {"detail": resolved.get("message") or "This item is not part of your inclusions."},
                    status=422,
                )
            force_zero = phase_pricing_mode(project, item.phase) != "package_priced"
            apply_resolved_price(
                item, resolved,
                package_code=project_package(project) or "",
                force_zero=force_zero,
            )
        item.save()
        return Response(
            SelectionCategoryItemSerializer(item, context={"request": request}).data
        )

    def _create_item(self, project, data):
        if not isinstance(data, dict):
            return None
        # Accept catalog_product or catalog_product_id
        catalog_raw = data.get("catalog_product") or data.get("catalog_product_id")
        name = (data.get("name") or data.get("product_name") or "").strip()
        if not name and catalog_raw not in (None, ""):
            try:
                cp = CatalogProduct.objects.get(pk=int(catalog_raw))
                name = cp.name
            except (CatalogProduct.DoesNotExist, TypeError, ValueError):
                pass
        if not name:
            return None
        # Normalise id for rest of method
        if catalog_raw not in (None, "") and not data.get("catalog_product"):
            data = {**data, "catalog_product": catalog_raw}

        category = data.get("category") or "other"
        sel_cat_id = data.get("selection_category")
        catalog_id = data.get("catalog_product")
        # Sequential journey: refuse writes into a phase that is still locked.
        phase_hint = data.get("phase")
        if not phase_hint and catalog_id:
            _cp = CatalogProduct.objects.filter(pk=catalog_id).only("phase").first()
            phase_hint = _cp.phase if _cp else None
        closed = _closed_phase_reason(project, phase_hint)
        if closed:
            raise PhaseClosed(f"This step is locked. {closed}")
        if catalog_id:
            allowed = _products_for_project(
                CatalogProduct.objects.filter(pk=catalog_id, is_active=True), project
            )
            if not allowed.exists():
                raise ProductNotAvailable(
                    "This product is not available for this project."
                )

        # Contract-owned inclusion: fail closed without active contract / UNAVAILABLE
        from apps.projects.pricing import (
            active_contract, resolve_selection, apply_resolved_price,
            phase_pricing_mode, project_package,
        )
        if active_contract(project) is None:
            raise ContractRequired("Available once your contract is signed.")

        resolved = None
        cp_obj = None
        variant_obj = None
        colour_obj = None
        is_custom = False

        if catalog_id:
            try:
                cp_obj = CatalogProduct.objects.get(pk=catalog_id)
            except CatalogProduct.DoesNotExist:
                cp_obj = None
            variant_id = data.get("variant") or data.get("catalog_variant") or data.get("variant_id")
            if variant_id:
                from apps.projects.models import CatalogProductVariant
                variant_obj = CatalogProductVariant.objects.filter(pk=variant_id).first()
            colour_id = data.get("colour_finish") or data.get("colour_finish_id")
            if colour_id:
                from apps.projects.models import ColourFinish
                colour_obj = ColourFinish.objects.filter(pk=colour_id).first()
            if colour_obj is None and cp_obj is not None and variant_obj is None:
                # Colour Studio choice flows straight into the product: no re-picking.
                from apps.projects.pricing import confirmed_colour_for_product
                colour_obj = confirmed_colour_for_product(project, cp_obj)
            resolved = resolve_selection(
                project, product=cp_obj, variant=variant_obj, colour=colour_obj,
            )
            if resolved.get("state") == "unavailable":
                raise UnavailableForPackage(
                    resolved.get("message") or "This item is not part of your inclusions."
                )
        else:
            # Free-text (non-catalogue) item — only when phase allows it
            is_custom = True
            phase_for_custom = data.get("phase") or phase_hint
            # allow_custom_item is not yet a PhaseDefinition field in all installs;
            # default: custom items allowed only on non-priced specification phases.
            mode = phase_pricing_mode(project, phase_for_custom)
            # Explicit opt-in via data flag from staff tools only; clients blocked on priced phases
            if mode == "package_priced" and not data.get("_staff_allow_custom"):
                raise ProductNotAvailable(
                    "Free-text items are not allowed on package-priced phases."
                )

        # Catalogue metadata wins over any client-supplied supplier / sku / unit / name
        supplier = ""
        product_code = ""
        unit = "ea"
        image_url = data.get("image_url") or ""
        if cp_obj is not None:
            name = cp_obj.name or name
            supplier = getattr(cp_obj, "supplier", "") or ""
            product_code = getattr(cp_obj, "sku", "") or getattr(cp_obj, "product_code", "") or ""
            unit = getattr(cp_obj, "unit", None) or "ea"
            if not image_url:
                image_url = getattr(cp_obj, "image_url", "") or ""
        elif is_custom:
            supplier = ""  # staff review fills later
            product_code = ""
            unit = data.get("unit") or "ea"

        item = SelectionCategoryItem(
            project=project,
            name=name,
            description=data.get("description") or "",
            supplier=supplier,
            product_code=product_code,
            colour=(colour_obj.name if colour_obj else (data.get("colour") or "")),
            finish=data.get("finish") or "",
            image_url=image_url,
            unit=unit,
            line_notes=data.get("line_notes") or data.get("notes") or "",
            category=category if category in dict(SelectionCategoryItem.CATEGORY) else "other",
            sort_order=int(data.get("sort_order") or 0),
            is_custom_item=is_custom,
        )
        if variant_obj is not None:
            item.catalog_variant = variant_obj
        if colour_obj is not None:
            item.colour_finish = colour_obj

        # Server-side price only — ignore any client-sent unit_price
        phase_key = data.get("phase") or phase_hint or (getattr(cp_obj, "phase", None) if cp_obj else None)
        force_zero = phase_pricing_mode(project, phase_key) != "package_priced"
        if is_custom:
            # Quote required — never auto-charged
            item.unit_price = None
            item.price_state = "quote_required"
            item.price_source = "custom"
        elif resolved is not None:
            apply_resolved_price(
                item, resolved,
                package_code=project_package(project) or "",
                force_zero=force_zero,
            )
        if sel_cat_id:
            item.selection_category_id = sel_cat_id
        elif data.get("phase"):
            # Attach category so phase property resolves correctly
            from apps.projects.phase_utils import phase_filter_values

            qs = SelectionCategory.objects.filter(
                is_active=True, phase__in=phase_filter_values(data.get("phase"))
            )
            sc = (
                qs.filter(brand_id=project.brand_id).first()
                or qs.filter(brand__isnull=True).first()
                or qs.first()
            )
            if sc:
                item.selection_category = sc
        if catalog_id:
            item.catalog_product_id = catalog_id
            if not item.image_url:
                try:
                    cp = CatalogProduct.objects.get(pk=catalog_id)
                    item.image_url = getattr(cp, "image_url", "") or ""
                    if not item.supplier:
                        item.supplier = getattr(cp, "supplier", "") or ""
                    # legacy unit_price fallback removed — resolver is source of truth
                    # Inherit phase from catalog product when not set
                    if not item.selection_category_id and getattr(cp, "selection_category_id", None):
                        item.selection_category_id = cp.selection_category_id
                    elif not item.selection_category_id and getattr(cp, "phase", None):
                        from apps.projects.phase_utils import phase_filter_values

                        qs = SelectionCategory.objects.filter(
                            is_active=True, phase__in=phase_filter_values(cp.phase)
                        )
                        sc = (
                            qs.filter(brand_id=project.brand_id).first()
                            or qs.filter(brand__isnull=True).first()
                            or qs.first()
                        )
                        if sc:
                            item.selection_category = sc
                except CatalogProduct.DoesNotExist:
                    pass
        # ---- One product per category / subcategory --------------------
        # Rule: only ONE product may be selected per subcategory when a
        # subcategory is set. When there is no subcategory, only ONE product
        # may be selected per top-level selection_category within the phase.
        # Choosing a different product replaces any earlier unapproved choice.
        # Approved rows are locked and cannot be replaced by the client.
        sub_id = data.get("subcategory")
        cp_obj = None
        if catalog_id:
            cp_obj = CatalogProduct.objects.filter(pk=catalog_id).first()
            if not sub_id and cp_obj is not None:
                sub_id = cp_obj.subcategory_id
            if cp_obj is not None and not item.selection_category_id and cp_obj.selection_category_id:
                item.selection_category_id = cp_obj.selection_category_id
            # Prefer canonical phase from the catalogue product
            if cp_obj is not None and getattr(cp_obj, "phase", None):
                from apps.projects.phase_utils import normalize_phase
                canon = normalize_phase(cp_obj.phase)
                if canon:
                    item.phase = canon

        if sub_id:
            item.subcategory_id = sub_id
            existing = SelectionCategoryItem.objects.filter(
                project=project, subcategory_id=sub_id
            )
        elif item.selection_category_id:
            # One selection per top-level category (no subcategory)
            existing = SelectionCategoryItem.objects.filter(
                project=project,
                selection_category_id=item.selection_category_id,
                subcategory__isnull=True,
            )
            # Keep same phase if known
            if item.phase:
                from apps.projects.phase_utils import phase_filter_values
                existing = existing.filter(phase__in=phase_filter_values(item.phase))
        else:
            # Fallback: same catalog product already selected for this project
            existing = SelectionCategoryItem.objects.none()
            if catalog_id:
                existing = SelectionCategoryItem.objects.filter(
                    project=project, catalog_product_id=catalog_id
                )

        existing = existing.exclude(selection_status="cancelled")
        if existing.exists() or catalog_id:
            if existing.filter(is_approved=True).exists():
                raise SubcategoryLocked(
                    "This category has already been approved, so the choice can no longer be changed."
                )
            same = None
            if catalog_id:
                same = existing.filter(catalog_product_id=catalog_id).first() or (
                    SelectionCategoryItem.objects.filter(
                        project=project, catalog_product_id=catalog_id, is_approved=False
                    ).exclude(selection_status="cancelled").first())
            if existing.exclude(selection_status__in=EDITABLE_STATUSES).exists() or (
                    same and same.selection_status not in EDITABLE_STATUSES):
                if same and (not item.colour or same.colour == item.colour):
                    return same
                raise SubcategoryLocked("This choice is with the office. Ask for changes to edit it.")
            if same:
                if item.colour and (item.colour != same.colour or item.colour_finish_id != same.colour_finish_id):
                    same.colour = item.colour
                    same.colour_finish = item.colour_finish
                    same.catalog_variant = item.catalog_variant
                    same.image_url = item.image_url or same.image_url
                    if same.price_source != "manual":  # keep an office-set price
                        for field in ("unit_price", "unit_price_ex_gst", "unit_gst", "price_state",
                                      "price_source", "price_rule_id", "contract_version", "package_code"):
                            setattr(same, field, getattr(item, field))
                    same.save()
                    self._touch(same)
                return same
            existing.delete()

        item.selection_status = item.selection_status or "draft"
        item.save()
        self._touch(item)
        return item

    def _touch(self, item):
        from apps.projects.selection_lifecycle import on_line_saved
        try:
            on_line_saved(item)
        except Exception:
            logging.getLogger(__name__).exception("phase flags not updated for line %s", item.pk)


class ClientPhaseAccessView(APIView):
    """GET /api/client/projects/<pk>/phase-access/"""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        from apps.projects.workflow import phase_access_for_project

        return Response(phase_access_for_project(project))


class ClientSelectionSummaryView(APIView):
    """GET /api/client/projects/<pk>/selection-summary/"""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        from apps.projects.selection_summary import build_selection_summary

        up_to = request.query_params.get("up_to")
        status_f = request.query_params.get("status")
        return Response(build_selection_summary(project, up_to_phase=up_to, status_filter=status_f))


class ClientSelectionPDFView(APIView):
    """
    GET /api/client/projects/<pk>/selections-pdf/
        ?phase=sof|internal|windows &mode=by_phase|consolidated
    Client-facing download of their selection schedule.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        from django.http import HttpResponse
        from apps.projects.selection_pdf import build_selection_pdf_bytes, generate_and_attach
        from apps.projects.phase_utils import normalize_phase

        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)

        from apps.projects.document_phases import pdf_mode_from_params

        mode, mode_err = pdf_mode_from_params(request.query_params)
        if mode_err:
            return Response({"detail": mode_err}, status=status.HTTP_400_BAD_REQUEST)
        attach = request.query_params.get("attach") in ("1", "true", "yes")

        if attach:
            pdf_bytes, document = generate_and_attach(
                project,
                mode=mode,
                uploaded_by=request.user,
                is_client_visible=True,
            )
            response = HttpResponse(pdf_bytes, content_type="application/pdf")
            response["Content-Disposition"] = (
                f'attachment; filename="my_selections_{project.id}.pdf"'
            )
            response["X-Document-Id"] = str(document.id)
            return response

        pdf_bytes = build_selection_pdf_bytes(project, mode=mode)
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = (
            f'attachment; filename="my_selections_{project.id}.pdf"'
        )
        return response

# ── Colour selection + variation pricing (PDF §4) ───────────────────────────

class ClientProjectColoursView(APIView):
    """
    GET  /api/client/projects/<pk>/colours/
         Optional ?group=<key> — finishes available for the client's package.
    POST /api/client/projects/<pk>/colours/select/
         Body: { "colour_finish_id": N } — confirm colour for its group.
    """

    permission_classes = [IsAuthenticated]

    @with_pricing_memo
    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        from apps.projects.pricing import (
            colour_options_for_project,
            project_confirmed_colours,
            project_package,
            variation_breakdown,
        )
        group_key = (request.query_params.get("group") or "").strip()
        group = None
        if group_key:
            from apps.projects.models import ColourGroup
            group = ColourGroup.objects.filter(key=group_key, is_active=True).first()
        colours = colour_options_for_project(
            project, group=group, include_empty=request.query_params.get("all") == "1"
        )
        confirmed = project_confirmed_colours(project)
        selected_id = None
        if group and confirmed:
            for c in confirmed:
                if c["group_key"] == group.key:
                    selected_id = c["finish_id"]
                    break
        elif confirmed:
            selected_id = confirmed[0]["finish_id"]
        return Response({
            "package": project_package(project),
            "colours": colours,
            "confirmed": confirmed,
            "selected_colour_id": selected_id,
            "variation": variation_breakdown(project),
        })

    def post(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        finish_id = request.data.get("colour_finish_id") or request.data.get("colour_id")
        if not finish_id:
            return Response(
                {"detail": "colour_finish_id is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        from apps.projects.pricing import confirm_colour, variation_breakdown
        from apps.projects.models import ColourFinish
        try:
            result = confirm_colour(project, int(finish_id), actor=request.user)
        except ColourFinish.DoesNotExist:
            return Response({"detail": "Colour not found."}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({
            "selection": result,
            "variation": variation_breakdown(project),
        })


class ClientVariationSummaryView(APIView):
    """GET /api/client/projects/<pk>/variation-summary/ — colour + model totals."""

    permission_classes = [IsAuthenticated]

    @with_pricing_memo
    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        from apps.projects.pricing import variation_breakdown
        return Response(variation_breakdown(project))


class ClientProjectPaymentsView(APIView):
    """GET /api/client/projects/<pk>/payments/ — invoices + colour/model payment snapshot."""

    permission_classes = [IsAuthenticated]

    @with_pricing_memo
    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        from apps.projects.pricing import project_payment_snapshot, variation_breakdown, project_package
        snap = project_payment_snapshot(project, for_client=True)
        var = variation_breakdown(project)
        has_invoices = snap["status"] != "none"
        return Response({
            "package": project_package(project),
            "approved_colour_upgrades": snap["colour_upgrades_total"] if has_invoices else var.get("colour_total") or 0,
            "approved_model_upgrades": snap["model_upgrades_total"] if has_invoices else var.get("model_total") or 0,
            "total_approved": snap["total_invoiced"] if has_invoices else var.get("total_incl_gst") or 0,
            "paid": snap["total_paid"],
            "outstanding": snap["outstanding"],
            "payment_status": snap["status"],
            "invoices": snap["invoices"],
            "variation": var,
        })


class ClientProjectChecklistView(APIView):
    """GET /api/client/projects/<pk>/checklist/ — single onboarding board."""

    permission_classes = [IsAuthenticated]

    @with_pricing_memo
    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        from apps.projects.models import STAGE_ORDER, ProjectStage
        from apps.projects.pricing import (
            project_package, project_confirmed_colours,
            project_payment_snapshot, variation_breakdown,
        )
        from apps.projects.workflow import phase_access_for_project

        stages = list(project.approval_stages.all())
        by_key = {s.stage_key: s for s in stages}
        timeline = []
        for key in STAGE_ORDER:
            st = by_key.get(key)
            timeline.append({
                "key": key,
                "label": dict(ProjectStage.choices).get(key, key),
                "status": st.status if st else "pending",
                "is_locked": bool(st.is_locked) if st else False,
                "is_current": project.current_stage == key,
            })

        colours = project_confirmed_colours(project)
        pay = project_payment_snapshot(project, for_client=True)
        var = variation_breakdown(project)
        phases = phase_access_for_project(project)

        return Response({
            "project_id": project.id,
            "title": project.title,
            "package": project_package(project),
            "current_stage": project.current_stage,
            "progress_percent": project.progress_percent,
            "timeline": timeline,
            "phases": phases,
            "colours": colours,
            "colour_status": "confirmed" if colours else "outstanding",
            "payment": pay,
            "variation": var,
        })


class ClientColourPreviewView(APIView):
    """GET /api/client/projects/<pk>/colours/<finish_id>/preview/ — what this colour
    means for each product (included / model upgrade / unavailable) on the client's package."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk, finish_id):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        from apps.projects.models import ColourFinish
        from apps.projects.pricing import active_contract, colour_preview
        if active_contract(project) is None:
            return Response({"detail": "Available once your contract is signed."}, status=403)
        finish = ColourFinish.objects.select_related("group").filter(pk=finish_id, is_active=True).first()
        if not finish:
            return Response({"detail": "Colour not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(colour_preview(project, finish))
