from rest_framework import serializers
from apps.core.image_utils import ImageInputError, assign_parsed, parse_image_value
from .models import (
    ReyproProject,
    ApprovalStage,
    SelectionCategory,
    SelectionCategoryItem,
    SelectionImage,
    VariationOrder,
    ProjectDocument,
    StageUpdate,
    CatalogProduct,
    CatalogProductImage,
    STAGE_ORDER,
    ACTIVE_STAGE_ORDER,
)
from apps.brands.serializers import CompanyBrandSerializer
from apps.brands.models import CompanyBrand
from django.contrib.auth import get_user_model

User = get_user_model()



def _abs_media_url(url, request=None) -> str:
    if not url:
        return ""
    url = str(url).strip()
    if not url:
        return ""
    if url.startswith("http://") or url.startswith("https://") or url.startswith("data:"):
        return url
    # Prefer explicit PUBLIC_API_URL from backend/.env so media links stay stable
    try:
        from django.conf import settings
        base = (getattr(settings, "PUBLIC_API_URL", None) or "").rstrip("/")
        if base:
            return f"{base}{url if url.startswith('/') else '/' + url}"
    except Exception:
        pass
    if request is not None:
        try:
            return request.build_absolute_uri(url)
        except Exception:
            pass
    return url


class SelectionCategorySerializer(serializers.ModelSerializer):
    # Empty list = available to every project; otherwise only the listed projects.
    project_ids = serializers.PrimaryKeyRelatedField(
        source="projects",
        many=True,
        required=False,
        queryset=ReyproProject.objects.all(),
    )

    class Meta:
        model = SelectionCategory
        fields = [
            "id", "brand", "parent", "key", "label", "description", "icon", "phase",
            "sort_order", "is_active", "created_at", "project_ids",
        ]
        read_only_fields = ("created_at",)

    def validate(self, attrs):
        parent = attrs.get("parent", getattr(self.instance, "parent", None))
        if parent is not None:
            chain = parent.lineage()
            if self.instance and self.instance.pk in [c.pk for c in chain]:
                raise serializers.ValidationError({"parent": "A category cannot sit inside itself."})
            limit = SelectionCategory.MAX_DEPTH
            if len(chain) + (self.instance.height() if self.instance else 1) > limit:
                raise serializers.ValidationError({"parent": f"Categories can be {limit} levels deep at most."})
            # Subcategories always live in the same phase as their parent.
            attrs["phase"] = parent.phase
            if "brand" not in attrs and not self.instance:
                attrs["brand"] = parent.brand
        return attrs

    def update(self, instance, validated_data):
        before = (instance.parent_id, instance.phase, instance.brand_id)
        instance = super().update(instance, validated_data)
        if before != (instance.parent_id, instance.phase, instance.brand_id):
            instance.refile()
        return instance


class SelectionImageSerializer(serializers.ModelSerializer):
    display_url = serializers.SerializerMethodField()
    image = serializers.ImageField(required=False, allow_null=True)

    class Meta:
        model = SelectionImage
        fields = [
            "id", "selection", "image", "image_url", "display_url",
            "colour_label", "is_primary", "sort_order", "created_at",
        ]
        read_only_fields = ("created_at",)

    def get_display_url(self, obj):
        url = obj.display_url
        if not url:
            return ""
        request = self.context.get("request")
        if url.startswith("http"):
            return url
        if request:
            return request.build_absolute_uri(url)
        return url


class SelectionCategoryItemSerializer(serializers.ModelSerializer):
    category_label = serializers.CharField(read_only=True)
    phase = serializers.SerializerMethodField()
    display_image_url = serializers.SerializerMethodField()
    image = serializers.ImageField(required=False, allow_null=True)
    images = SelectionImageSerializer(many=True, read_only=True)
    line_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True, allow_null=True)
    subcategory_label = serializers.SerializerMethodField()
    gallery = serializers.SerializerMethodField()

    class Meta:
        model = SelectionCategoryItem
        fields = [
            "id", "project", "selection_category", "subcategory", "category", "category_label", "phase",
            "name", "description", "supplier", "product_code", "colour", "finish",
            "image", "image_url", "display_image_url", "images",
            "unit_price", "unit_price_ex_gst", "unit_gst", "quantity", "unit", "line_notes", "line_total",
            "price_state", "price_source", "price_rule_id", "contract_version", "package_code",
            "catalog_product", "catalog_variant", "colour_finish", "is_custom_item",
            "subcategory_label", "gallery",
            "is_approved", "approved_at", "approved_by",
            "selection_status", "procurement_status", "location", "cancel_reason",
            "sort_order", "created_at", "updated_at",
        ]
        read_only_fields = (
            "approved_at", "approved_by", "created_at", "phase", "line_total",
            "unit_price", "unit_price_ex_gst", "unit_gst",
            "price_state", "price_source", "price_rule_id", "contract_version", "package_code",
            "is_custom_item",
        )

    def get_subcategory_label(self, obj):
        return obj.subcategory.label if obj.subcategory_id else ""

    def _abs(self, url):
        if not url:
            return ""
        if url.startswith("http"):
            return url
        request = self.context.get("request")
        return request.build_absolute_uri(url) if request else url

    def get_gallery(self, obj):
        """All photos for this selection: its own, the catalogue product's, then the main image."""
        out, seen = [], set()

        def add(url, label=""):
            url = self._abs(url)
            if url and url not in seen:
                seen.add(url)
                out.append({"url": url, "colour_label": label or ""})

        for im in obj.images.all():
            add(im.display_url, im.colour_label)
        if obj.catalog_product_id:
            for im in obj.catalog_product.gallery_images.all():
                add(im.display_url, im.colour_label)
        add(obj.display_image_url)
        return out

    def get_phase(self, obj):
        from apps.projects.phase_utils import normalize_phase

        return normalize_phase(getattr(obj, "phase", None))

    def get_display_image_url(self, obj):
        return _abs_media_url(obj.display_image_url, self.context.get("request"))



class ApprovalStageSerializer(serializers.ModelSerializer):
    class Meta:
        model = ApprovalStage
        fields = "__all__"
        read_only_fields = ("reviewed_at", "reviewed_by", "created_at", "updated_at")


class VariationOrderSerializer(serializers.ModelSerializer):
    class Meta:
        model = VariationOrder
        fields = "__all__"
        read_only_fields = ("signed_at", "created_at", "updated_at")


class ProjectDocumentSerializer(serializers.ModelSerializer):
    uploaded_by_name = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()
    file_size_display = serializers.SerializerMethodField()
    phase_label = serializers.SerializerMethodField()
    stage_label = serializers.SerializerMethodField()
    visible_in_stages = serializers.SerializerMethodField()
    preview_url = serializers.SerializerMethodField()
    is_pdf = serializers.SerializerMethodField()
    is_image = serializers.SerializerMethodField()

    class Meta:
        model = ProjectDocument
        fields = [
            "id", "project", "title", "category", "stage_key", "stage_label",
            "visible_in_stages", "phase", "phase_label",
            "preview_url", "is_pdf", "is_image", "description", "file", "file_url",
            "file_name", "file_size", "file_size_display", "mime_type",
            "is_client_visible", "uploaded_by", "uploaded_by_name", "download_url",
            "created_at", "updated_at",
        ]
        read_only_fields = ("uploaded_by", "file_size", "mime_type", "file_name", "created_at", "updated_at")

    def validate(self, attrs):
        """Every document is attached to one of the 12 phases — there is no 'General'.

        ``stage_key`` is the source of truth; ``phase`` (sof|internal|windows) is kept as a
        mirror for the selection stages.  Either may be sent; selection-phase aliases are accepted.
        """
        from apps.projects.document_phases import normalize_stage_key, phase_for_stage

        given = attrs.get("stage_key") or attrs.get("phase")
        if given:
            key = normalize_stage_key(given)
            if key is None:
                raise serializers.ValidationError(
                    {"stage_key": "Unknown phase. Attach the document to one of the 12 project phases."}
                )
        elif self.instance is not None:
            return attrs  # partial update that does not touch the phase
        else:
            raise serializers.ValidationError(
                {"stage_key": "Choose the phase this document belongs to."}
            )
        attrs["stage_key"] = key
        attrs["phase"] = phase_for_stage(key)
        return attrs

    def _doc_vis(self, obj):
        """Per-project visibility context, computed once per request and cached."""
        ctx = self.context
        if ctx.get("doc_vis"):
            return ctx["doc_vis"]
        from apps.projects.document_phases import visibility_context

        cache = ctx.setdefault("_doc_vis_cache", {})
        if obj.project_id not in cache:
            request = ctx.get("request")
            cache[obj.project_id] = visibility_context(obj.project, getattr(request, "user", None))
        return cache[obj.project_id]

    def get_visible_in_stages(self, obj):
        from apps.projects.document_phases import doc_visible_stages

        return doc_visible_stages(obj, self._doc_vis(obj))

    def get_stage_label(self, obj):
        from apps.projects.document_phases import STAGE_LABELS, effective_stage

        return STAGE_LABELS.get(effective_stage(obj.stage_key), "")

    def get_uploaded_by_name(self, obj):
        if obj.uploaded_by_id:
            return obj.uploaded_by.get_full_name() or obj.uploaded_by.email
        return None

    def get_download_url(self, obj):
        url = obj.download_url
        request = self.context.get("request")
        if url and url.startswith("/") and request is not None:
            return request.build_absolute_uri(url)
        return url

    def get_phase_label(self, obj):
        # Kept for older clients: now simply the phase's label (never "General").
        from apps.projects.document_phases import STAGE_LABELS, effective_stage

        return STAGE_LABELS.get(effective_stage(obj.stage_key), "")

    def get_preview_url(self, obj):
        """Authenticated, inline-friendly file endpoint (works for client + staff)."""
        return f"/api/supervisor/projects/{obj.project_id}/documents/{obj.id}/file/"

    def _name(self, obj):
        return (obj.file_name or (obj.file.name if obj.file else "") or obj.file_url or "").lower()

    def get_is_pdf(self, obj):
        return (obj.mime_type or "").lower() == "application/pdf" or self._name(obj).endswith(".pdf")

    def get_is_image(self, obj):
        import re
        return (obj.mime_type or "").lower().startswith("image/") or bool(
            re.search(r"\.(png|jpe?g|gif|webp|avif)$", self._name(obj))
        )

    def get_file_size_display(self, obj):
        size = obj.file_size or 0
        if size < 1024:
            return f"{size} B"
        if size < 1024 * 1024:
            return f"{size / 1024:.1f} KB"
        return f"{size / (1024 * 1024):.1f} MB"


class StageUpdateSerializer(serializers.ModelSerializer):
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = StageUpdate
        fields = [
            "id", "project", "stage_key", "title", "body",
            "is_client_visible", "created_by", "created_by_name",
            "created_at", "updated_at",
        ]
        read_only_fields = ("created_by", "created_at", "updated_at")

    def get_created_by_name(self, obj):
        if obj.created_by_id:
            return obj.created_by.get_full_name() or obj.created_by.email
        return None


class ReyproProjectListSerializer(serializers.ModelSerializer):
    brand = CompanyBrandSerializer(read_only=True)
    brand_id = serializers.PrimaryKeyRelatedField(
        source="brand", queryset=CompanyBrand.objects.none(), write_only=True, required=False
    )
    # Existing client (optional if creating a new client below)
    client = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.all(), required=False, allow_null=True
    )
    # Create-or-link client by email on project create (write via initial_data)
    client_email = serializers.SerializerMethodField()
    client_first_name = serializers.CharField(required=False, allow_blank=True, write_only=True)
    client_last_name = serializers.CharField(required=False, allow_blank=True, write_only=True)
    client_password = serializers.CharField(required=False, allow_blank=True, write_only=True)
    client_phone = serializers.CharField(required=False, allow_blank=True, write_only=True)
    client_name = serializers.SerializerMethodField()
    supervisor_name = serializers.SerializerMethodField()
    pending_approvals = serializers.SerializerMethodField()
    stage_label = serializers.CharField(source="get_current_stage_display", read_only=True)
    stage_index = serializers.SerializerMethodField()
    total_stages = serializers.SerializerMethodField()
    timeline = serializers.SerializerMethodField()
    progress_percent = serializers.SerializerMethodField()
    stage_gate = serializers.SerializerMethodField()

    class Meta:
        model = ReyproProject
        fields = [
            "id", "title", "lot_number", "site_address", "current_stage", "stage_label",
            "stage_index", "total_stages", "progress_percent", "stage_gate", "is_bottleneck",
            "bottleneck_reason", "stalled_since", "contract_value", "commencement_date",
            "estimated_completion", "brand", "brand_id", "client", "client_email",
            "client_first_name", "client_last_name", "client_password", "client_phone",
            "client_name", "supervisor_name", "site_supervisor", "selection_coordinator",
            "pending_approvals", "timeline", "is_active", "created_at", "updated_at",
        ]
        extra_kwargs = {
            "title": {"required": True},
        }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        from apps.brands.models import CompanyBrand
        self.fields["brand_id"].queryset = CompanyBrand.objects.filter(is_active=True)
        self.fields["client"].queryset = User.objects.all()

    def get_client_email(self, obj):
        return obj.client.email if obj.client_id else ""

    def validate(self, attrs):
        # On create: require brand + existing client (no client-creation here)
        if self.instance is None:
            brand = attrs.get("brand")
            if not brand:
                raise serializers.ValidationError({"brand_id": "Brand is required."})
            client = attrs.get("client")
            if not client:
                raise serializers.ValidationError(
                    {
                        "client": (
                            "Select an existing client. Create the client first "
                            "under Clients, then assign them when creating a project."
                        )
                    }
                )
            profile = getattr(client, "profile", None)
            if profile and not (
                profile.role == "client" or getattr(profile, "is_client", False)
            ):
                # Allow if marked client; block pure staff
                if client.is_staff or client.is_superuser:
                    raise serializers.ValidationError(
                        {"client": "Cannot assign a staff account as project client."}
                    )
        return attrs

    def create(self, validated_data):
        # Strip any legacy client_* helper fields if sent
        for key in (
            "client_first_name",
            "client_last_name",
            "client_password",
            "client_phone",
            "client_email",
        ):
            validated_data.pop(key, None)

        client = validated_data.get("client")
        if not validated_data.get("title") and client:
            name = client.get_full_name() or client.email
            validated_data["title"] = f"{name} Build"
        project = super().create(validated_data)
        # Ensure approval stage rows exist for the full pipeline
        if hasattr(project, "ensure_approval_stages"):
            project.ensure_approval_stages()
        return project

    def update(self, instance, validated_data):
        for key in (
            "client_first_name",
            "client_last_name",
            "client_password",
            "client_phone",
            "client_email",
        ):
            validated_data.pop(key, None)
        return super().update(instance, validated_data)

    def get_client_name(self, obj):
        return obj.client.get_full_name() or obj.client.email

    def get_supervisor_name(self, obj):
        if not obj.site_supervisor_id:
            return None
        return obj.site_supervisor.get_full_name() or obj.site_supervisor.email

    def get_pending_approvals(self, obj):
        # .all() uses the prefetched stages, so a list of projects costs no extra query per row
        return sum(1 for s in obj.approval_stages.all() if s.status in ("submitted", "under_review"))

    def get_stage_index(self, obj):
        try:
            return ACTIVE_STAGE_ORDER.index(obj.current_stage)
        except ValueError:
            return 0

    def get_total_stages(self, obj):
        return len(ACTIVE_STAGE_ORDER)

    def get_progress_percent(self, obj):
        """Live progress from approval stages so the bar is never stuck at seed 42%."""
        statuses = {
            s.stage_key: s.status
            for s in obj.approval_stages.all()
        }
        if not statuses:
            return obj.progress_percent or 0
        done = {"approved", "overridden"}
        approved_count = sum(1 for k in ACTIVE_STAGE_ORDER if statuses.get(k) in done)
        return min(100, int(round(approved_count / max(len(ACTIVE_STAGE_ORDER), 1) * 100)))

    def get_stage_gate(self, obj):
        """Sequential unlock map for CheckpointRail / JourneyPath."""
        statuses = {s.stage_key: s for s in obj.approval_stages.all()}
        gate = {}
        prev_done = True
        prev_key = None
        for key in ACTIVE_STAGE_ORDER:
            row = statuses.get(key)
            status = row.status if row else "pending"
            is_done = status in ("approved", "overridden")
            override = (getattr(row, "lock_override", "") or "") if row else ""
            unlocked = prev_done or override == "unlocked"
            if override == "locked" and not is_done:
                unlocked = False
            gate[key] = {
                "unlocked": unlocked,
                "blocked_by": None if unlocked else prev_key,
                "status": status,
                "state": "done" if is_done else ("open" if unlocked else "locked"),
            }
            prev_done = is_done
            prev_key = key
        return gate

    def get_timeline(self, obj):
        stages_map = {s.stage_key: s for s in obj.approval_stages.all()}
        try:
            current_idx = ACTIVE_STAGE_ORDER.index(obj.current_stage)
        except ValueError:
            current_idx = 0
        out = []
        labels = dict(ReyproProject._meta.get_field("current_stage").choices)
        for i, key in enumerate(ACTIVE_STAGE_ORDER):
            st = stages_map.get(key)
            if i < current_idx:
                status = "completed"
            elif i == current_idx:
                status = "current"
            else:
                status = "upcoming"
            if st:
                if st.status in ("approved", "overridden"):
                    status = "completed"
                elif st.status in ("submitted", "under_review"):
                    status = "in_review"
                elif st.status == "revision_requested":
                    status = "revision"
            out.append({
                "key": key,
                "label": labels.get(key, key),
                "index": i,
                "status": status,
                "approval_status": st.status if st else None,
                "reviewed_at": st.reviewed_at.isoformat() if st and st.reviewed_at else None,
            })
        return out


class ReyproProjectDetailSerializer(ReyproProjectListSerializer):
    approval_stages = ApprovalStageSerializer(many=True, read_only=True)
    selection_items = SelectionCategoryItemSerializer(many=True, read_only=True)
    variations = VariationOrderSerializer(many=True, read_only=True)
    documents = ProjectDocumentSerializer(many=True, read_only=True)
    stage_updates = StageUpdateSerializer(many=True, read_only=True)

    class Meta(ReyproProjectListSerializer.Meta):
        fields = ReyproProjectListSerializer.Meta.fields + [
            "notes", "approval_stages", "selection_items", "variations", "documents", "stage_updates",
        ]


class ClientReyproProjectDetailSerializer(ReyproProjectListSerializer):
    """
    Client-safe project detail: no internal notes, only approved selections,
    only non-draft variations, only client-visible documents and stage updates.
    """
    approval_stages = ApprovalStageSerializer(many=True, read_only=True)
    selection_items = serializers.SerializerMethodField()
    variations = serializers.SerializerMethodField()
    documents = serializers.SerializerMethodField()
    stage_updates = serializers.SerializerMethodField()

    class Meta(ReyproProjectListSerializer.Meta):
        fields = ReyproProjectListSerializer.Meta.fields + [
            "approval_stages", "selection_items", "variations", "documents", "stage_updates",
        ]

    def get_selection_items(self, obj):
        # Clients see their own selections (approved + pending); staff still control approval.
        qs = obj.selection_items.select_related(
            "selection_category", "subcategory", "catalog_product"
        ).prefetch_related("images", "catalog_product__gallery_images")
        return SelectionCategoryItemSerializer(qs, many=True, context=self.context).data

    def get_variations(self, obj):
        qs = obj.variations.exclude(status="DRAFT")
        return VariationOrderSerializer(qs, many=True, context=self.context).data

    def get_documents(self, obj):
        from apps.projects.document_phases import doc_visible_stages, visibility_context

        request = self.context.get("request")
        ctx = visibility_context(obj, getattr(request, "user", None))
        qs = obj.documents.filter(is_client_visible=True) if ctx["as_client"] else obj.documents.all()
        docs = [d for d in qs if doc_visible_stages(d, ctx)]
        return ProjectDocumentSerializer(
            docs, many=True, context={**self.context, "doc_vis": ctx}
        ).data

    def get_stage_updates(self, obj):
        qs = obj.stage_updates.filter(is_client_visible=True)
        return StageUpdateSerializer(qs, many=True, context=self.context).data


class CatalogProductImageSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()
    colour_label = serializers.CharField(required=False, allow_blank=True, default="")
    colour_finish = serializers.PrimaryKeyRelatedField(read_only=True)

    class Meta:
        from apps.projects.models import CatalogProductImage

        model = CatalogProductImage
        fields = ["id", "url", "image_url", "colour_label", "colour_finish", "is_primary", "sort_order"]
        read_only_fields = ["id", "url"]

    def get_url(self, obj):
        return _abs_media_url(obj.display_url, self.context.get("request"))


class CatalogProductSerializer(serializers.ModelSerializer):
    display_image_url = serializers.SerializerMethodField()
    category_label = serializers.SerializerMethodField()
    subcategory_label = serializers.SerializerMethodField()
    phase = serializers.SerializerMethodField()
    images = serializers.SerializerMethodField()
    # Plain CharField (not URLField) so uploaded images sent as data URLs aren't rejected
    # with "no more than 500 characters" / "Enter a valid URL". Parsed in to_internal_value().
    image_url = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    # Write-only payload from admin UI: list of {url|image_url, colour_label, is_primary, sort_order}
    gallery = serializers.ListField(
        child=serializers.DictField(), required=False, write_only=True
    )
    # Empty list = offered to every project; otherwise only the listed projects.
    project_ids = serializers.PrimaryKeyRelatedField(
        source="projects",
        many=True,
        required=False,
        queryset=ReyproProject.objects.all(),
    )
    class Meta:
        model = CatalogProduct
        fields = [
            "id", "brand", "selection_category", "category_label",
            "subcategory", "subcategory_label", "phase",
            "name", "sku", "description", "supplier", "unit_price", "unit",
            "image_url", "display_image_url", "colour_options", "package_tier",
            "is_upgrade", "is_active", "sort_order",
            "images", "gallery", "project_ids",
        ]

    def get_phase(self, obj):
        from apps.projects.phase_utils import normalize_phase

        return normalize_phase(getattr(obj, "phase", None))

    def get_display_image_url(self, obj):
        return _abs_media_url(obj.display_image_url, self.context.get("request"))

    def get_images(self, obj):
        from apps.projects.models import CatalogProductImage

        # .all() honours prefetch_related("gallery_images"); sort in Python (no per-product query)
        qs = sorted(obj.gallery_images.all(), key=lambda im: (im.sort_order, im.id))
        rows = CatalogProductImageSerializer(qs, many=True, context=self.context).data
        # Fallback: legacy single image_url so older products still show a gallery entry
        if not rows and (obj.image_url or getattr(obj, "image", None)):
            url = obj.display_image_url
            request = self.context.get("request")
            if url and not url.startswith("http") and request:
                url = request.build_absolute_uri(url)
            if url:
                rows = [{
                    "id": None,
                    "url": url,
                    "image_url": obj.image_url or "",
                    "colour_label": "",
                    "is_primary": True,
                    "sort_order": 0,
                }]
        return rows

    def get_category_label(self, obj):
        if obj.selection_category_id:
            return obj.selection_category.label
        return ""

    def get_subcategory_label(self, obj):
        if obj.subcategory_id:
            return obj.subcategory.label
        return ""

    def validate(self, attrs):
        attrs = super().validate(attrs)
        sub = attrs.get("subcategory", getattr(self.instance, "subcategory", None))
        if sub is not None:
            cat = attrs.get("selection_category", getattr(self.instance, "selection_category", None))
            if cat is None:
                attrs["selection_category"] = sub.lineage()[-1]
            elif sub.pk == cat.pk or cat.pk not in [c.pk for c in sub.lineage()]:
                raise serializers.ValidationError(
                    {"subcategory": "Subcategory must belong to the selected category."}
                )
        return attrs

    def to_internal_value(self, data):
        from apps.projects.phase_utils import storage_phase

        # Accept frontend key "images" as gallery write payload
        if isinstance(data, dict) and "images" in data and "gallery" not in data:
            data = {**data, "gallery": data.get("images")}
        ret = super().to_internal_value(data)
        if "phase" in data and data.get("phase"):
            ret["phase"] = storage_phase(data.get("phase"))

        self._single_image = None
        # Gallery rows: turn data URLs / media URLs / external URLs into storable values
        if "gallery" in ret:
            parsed_rows = []
            for i, row in enumerate(ret.get("gallery") or []):
                if not isinstance(row, dict):
                    continue
                url = str(row.get("url") or row.get("image_url") or "").strip()
                if not url:
                    continue
                try:
                    kind, payload = parse_image_value(url, prefix="catalog")
                except ImageInputError as e:
                    raise serializers.ValidationError({"images": [f"Image {i + 1}: {e}"]})
                raw_finish = row.get("colour_finish")
                if raw_finish in (None, ""):
                    raw_finish = row.get("colour_finish_id")
                try:
                    finish_id = int(raw_finish) if raw_finish not in (None, "") else None
                except (TypeError, ValueError):
                    finish_id = None
                parsed_rows.append({
                    "kind": kind,
                    "payload": payload,
                    "colour_finish_id": finish_id,
                    "colour_label": str(row.get("colour_label") or row.get("colour") or "").strip()[:80],
                    "is_primary": bool(row.get("is_primary")) if "is_primary" in row else i == 0,
                    "sort_order": int(row.get("sort_order") or i),
                })
            ret["gallery"] = parsed_rows

        # Single image_url field
        if "image_url" in ret:
            raw = ret.pop("image_url") or ""
            if "gallery" in ret:
                # Gallery carries the images; product.image_url only keeps a real external URL
                first = ret["gallery"][0] if ret["gallery"] else None
                ret["image_url"] = first["payload"] if first and first["kind"] == "url" else ""
            else:
                try:
                    kind, payload = parse_image_value(raw, prefix="catalog")
                except ImageInputError as e:
                    raise serializers.ValidationError({"image_url": [str(e)]})
                self._single_image = (kind, payload)
                if kind == "url":
                    ret["image_url"] = payload
                elif kind == "empty":
                    ret["image_url"] = ""
                # file / media are applied to product.image after save
        return ret

    def _sync_gallery(self, product, gallery):
        from apps.projects.models import CatalogProductImage

        if gallery is None:
            return
        # Replace gallery with the payload list (rows already parsed in to_internal_value).
        # Deleting rows does not delete files, so re-sent existing images keep working.
        from apps.projects.models import ColourFinish

        product.gallery_images.all().delete()
        finishes = {f.pk: f for f in ColourFinish.objects.filter(is_active=True)}
        by_name = {}
        for f in finishes.values():
            by_name.setdefault((f.name or "").strip().lower(), f)
            by_name.setdefault((f.slug or "").strip().lower(), f)
        new_rows = []
        for row in gallery:
            finish = finishes.get(row.get("colour_finish_id"))
            label = row["colour_label"]
            if finish is None and label:  # typed label -> resolve to the real finish when one exists
                finish = by_name.get(label.strip().lower())
            if finish is not None and not label:
                label = finish.name[:80]  # keep the legacy label in step with the real link
            img = CatalogProductImage(
                product=product,
                colour_finish=finish,
                colour_label=label,
                is_primary=row["is_primary"],
                sort_order=row["sort_order"],
            )
            assign_parsed(img, row["kind"], row["payload"])  # file -> saved to media/catalog/
            new_rows.append(img)
        # one INSERT for the whole gallery instead of one per photo
        if new_rows:
            CatalogProductImage.objects.bulk_create(new_rows)

    def _apply_single_image(self, product):
        single = getattr(self, "_single_image", None)
        if not single or single[0] not in ("file", "media"):
            return
        assign_parsed(product, *single)
        product.save(update_fields=["image", "image_url", "updated_at"])

    def _sync_variants_from_colours(self, product, gallery=None):
        """
        Keep CatalogProductVariant in step with product-catalogue colours.

        Sources:
        1. Gallery rows tagged with a real ColourFinish
        2. colour_options names that match an active ColourFinish
        3. Free-text colour_options with no matching finish → label-only variant

        New finishes get an active variant (package defaults INCLUDED).
        Variants no longer referenced are soft-deactivated (matrix history kept).
        Client marketplace finish_options is driven by these variants.
        """
        from apps.projects.models import CatalogProductVariant, ColourFinish

        finishes = {f.pk: f for f in ColourFinish.objects.filter(is_active=True)}
        by_name = {}
        for f in finishes.values():
            key = (f.name or "").strip().lower()
            if key:
                by_name.setdefault(key, f)
            slug = (f.slug or "").strip().lower()
            if slug:
                by_name.setdefault(slug, f)

        wanted_finish_ids = set()
        wanted_labels = set()

        if gallery is not None:
            for row in gallery or []:
                if not isinstance(row, dict):
                    continue
                fid = row.get("colour_finish_id")
                if fid in (None, ""):
                    fid = row.get("colour_finish")
                try:
                    fid_int = int(fid) if fid not in (None, "") else None
                except (TypeError, ValueError):
                    fid_int = None
                if fid_int and fid_int in finishes:
                    wanted_finish_ids.add(fid_int)
                    continue
                label = str(row.get("colour_label") or "").strip()
                if label:
                    match = by_name.get(label.lower())
                    if match:
                        wanted_finish_ids.add(match.pk)
                    else:
                        wanted_labels.add(label.lower())

        raw_opts = product.colour_options or []
        if isinstance(raw_opts, str):
            raw_opts = [s.strip() for s in raw_opts.split(",") if s.strip()]
        for name in raw_opts:
            label = str(name or "").strip()
            if not label:
                continue
            match = by_name.get(label.lower())
            if match:
                wanted_finish_ids.add(match.pk)
            else:
                wanted_labels.add(label.lower())

        existing = list(
            CatalogProductVariant.objects.filter(product=product).select_related("colour_finish")
        )
        by_finish = {v.colour_finish_id: v for v in existing if v.colour_finish_id}
        by_label = {
            (v.colour_label or "").strip().lower(): v
            for v in existing
            if not v.colour_finish_id and (v.colour_label or "").strip()
        }

        max_order = max((v.sort_order for v in existing), default=-1)
        touched_ids = set()

        for fid in wanted_finish_ids:
            finish = finishes.get(fid)
            if not finish:
                continue
            v = by_finish.get(fid)
            if v is None:
                max_order += 1
                v = CatalogProductVariant.objects.create(
                    product=product,
                    colour_finish=finish,
                    colour_label=(finish.name or "")[:80],
                    is_active=True,
                    sort_order=max_order,
                )
            else:
                updates = []
                if not v.is_active:
                    v.is_active = True
                    updates.append("is_active")
                desired_label = (finish.name or "")[:80]
                if (v.colour_label or "") != desired_label:
                    v.colour_label = desired_label
                    updates.append("colour_label")
                if updates:
                    updates.append("updated_at")
                    v.save(update_fields=updates)
            touched_ids.add(v.pk)

        for label_key in wanted_labels:
            v = by_label.get(label_key)
            if v is None:
                max_order += 1
                display = next(
                    (
                        str(n).strip()
                        for n in (raw_opts or [])
                        if str(n or "").strip().lower() == label_key
                    ),
                    label_key,
                )[:80]
                v = CatalogProductVariant.objects.create(
                    product=product,
                    colour_finish=None,
                    colour_label=display,
                    is_active=True,
                    sort_order=max_order,
                )
            elif not v.is_active:
                v.is_active = True
                v.save(update_fields=["is_active", "updated_at"])
            touched_ids.add(v.pk)

        for v in existing:
            if v.pk in touched_ids or not v.is_active:
                continue
            v.is_active = False
            v.save(update_fields=["is_active", "updated_at"])

        names = []
        seen = set()
        for fid in wanted_finish_ids:
            finish = finishes.get(fid)
            if finish and finish.name and finish.name.lower() not in seen:
                names.append(finish.name)
                seen.add(finish.name.lower())
        for label_key in sorted(wanted_labels):
            if label_key not in seen:
                display = next(
                    (
                        str(n).strip()
                        for n in (raw_opts or [])
                        if str(n or "").strip().lower() == label_key
                    ),
                    label_key,
                )
                names.append(display)
                seen.add(label_key)
        if names != list(product.colour_options or []):
            product.colour_options = names
            product.save(update_fields=["colour_options", "updated_at"])

    def create(self, validated_data):
        gallery = validated_data.pop("gallery", None)
        product = super().create(validated_data)
        self._sync_gallery(product, gallery)
        self._apply_single_image(product)
        self._sync_variants_from_colours(product, gallery)
        return product

    def update(self, instance, validated_data):
        gallery = validated_data.pop("gallery", None)
        product = super().update(instance, validated_data)
        if gallery is not None:
            self._sync_gallery(product, gallery)
        self._apply_single_image(product)
        # Catalogue colours / finishes drive client colour cards + price matrix variants
        self._sync_variants_from_colours(product, gallery)
        return product


class CatalogProductListSerializer(serializers.ModelSerializer):
    """
    Lightweight payload for marketplace grids.
    One primary image only — no full gallery, no project_ids, no long description.
    """
    display_image_url = serializers.SerializerMethodField()
    category_label = serializers.SerializerMethodField()
    subcategory_label = serializers.SerializerMethodField()
    phase = serializers.SerializerMethodField()
    images = serializers.SerializerMethodField()

    class Meta:
        model = CatalogProduct
        fields = [
            "id",
            "brand",
            "selection_category",
            "category_label",
            "subcategory",
            "subcategory_label",
            "phase",
            "name",
            "sku",
            "supplier",
            "unit_price",
            "unit",
            "display_image_url",
            "images",
            "colour_options",
            "package_tier",
            "is_upgrade",
            "is_active",
            "sort_order",
            "category_id",
            "category_icon",
            "category_description",
            "category_sort_order",
            "subcategory_sort_order",
        ]

    # The picker groups its grid by these. Without category_id every product lands in one group.
    category_id = serializers.SerializerMethodField()
    category_icon = serializers.SerializerMethodField()
    category_description = serializers.SerializerMethodField()
    category_sort_order = serializers.SerializerMethodField()
    subcategory_sort_order = serializers.SerializerMethodField()

    @staticmethod
    def _top(obj):
        cat = obj.selection_category if obj.selection_category_id else None
        return cat.lineage()[-1] if cat else None

    def get_category_id(self, obj):
        cat = self._top(obj)
        return cat.pk if cat else None

    def get_category_label(self, obj):
        cat = self._top(obj)
        return cat.label if cat else ""

    def get_category_icon(self, obj):
        cat = self._top(obj)
        return cat.icon if cat else ""

    def get_category_description(self, obj):
        cat = self._top(obj)
        return cat.description if cat else ""

    def get_category_sort_order(self, obj):
        cat = self._top(obj)
        return cat.sort_order if cat else 9999

    def get_subcategory_sort_order(self, obj):
        return obj.subcategory.sort_order if obj.subcategory_id else 0

    def get_images(self, obj):
        # Colour-tagged photos so the card can swap on colour click (prefetched: no extra queries)
        request = self.context.get("request")
        return [
            {
                "url": _abs_media_url(im.display_url, request),
                "colour_label": im.colour_label or "",
                "colour_finish": im.colour_finish_id,
                "is_primary": im.is_primary,
            }
            for im in sorted(obj.gallery_images.all(), key=lambda im: (im.sort_order, im.id))
            if im.display_url
        ]

    def get_phase(self, obj):
        from apps.projects.phase_utils import normalize_phase
        return normalize_phase(getattr(obj, "phase", None))

    def get_display_image_url(self, obj):
        # Prefer first prefetched gallery image, else legacy image_url
        imgs = list(getattr(obj, "_prefetched_objects_cache", {}).get("gallery_images") or [])
        if not imgs:
            try:
                imgs = list(obj.gallery_images.all())
            except Exception:
                imgs = []
        if imgs:
            imgs = sorted(imgs, key=lambda im: (im.sort_order, im.id))
            url = getattr(imgs[0], "display_url", None) or getattr(imgs[0], "image_url", None)
            return _abs_media_url(url, self.context.get("request"))
        return _abs_media_url(obj.display_image_url, self.context.get("request"))

    def get_category_label(self, obj):
        if obj.selection_category_id:
            return obj.selection_category.label
        return ""

    def get_subcategory_label(self, obj):
        if obj.subcategory_id:
            return obj.subcategory.label
        return ""
