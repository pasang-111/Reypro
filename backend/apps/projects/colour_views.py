"""
Office CRUD for colour groups and colour finishes (§4.1, §4.6, §4.9).

GET/POST          /api/office/colour-groups/
GET/PATCH/DELETE  /api/office/colour-groups/<id>/
GET/POST          /api/office/colour-finishes/          (?group=<id>)
GET/PATCH/DELETE  /api/office/colour-finishes/<id>/

Deletes are refused (409) once a group/finish is referenced by a project,
selection or product variant: deactivate it instead so history stays intact.
"""
from django.db import transaction
from django.db.models import Count, ProtectedError
from django.utils.text import slugify
from rest_framework import permissions, serializers, status, viewsets
from rest_framework.response import Response

from apps.projects.models import (
    AuditLog, Availability, ColourFinish, ColourGroup, InclusionPackage, PackageAvailability, SelectionCategory,
)
from apps.projects.office_views import IsOffice

FINISH_AUDIT_FIELDS = [
    "name", "swatch", "is_active",
    "essential_availability", "essential_lump_sum",
    "luxury_availability", "luxury_lump_sum",
    "premium_availability", "premium_lump_sum",
]
GROUP_AUDIT_FIELDS = ["key", "name", "mandatory_consistency", "allow_mixing", "is_active"]


def _snap(obj, fields):
    return {f: str(getattr(obj, f)) for f in fields}


PACKAGE_CODES = ("essential", "luxury", "premium")


def _colour_rows(finish) -> dict:
    rows = PackageAvailability.objects.filter(
        target_type="colour", target_id=finish.pk, package__code__in=PACKAGE_CODES
    ).select_related("package")
    return {r.package.code: r for r in rows}


def _save_colour_rows(finish, data, before):
    """Write changed package settings to the matrix, which is what pricing reads."""
    existing = _colour_rows(finish)
    for package in InclusionPackage.objects.filter(code__in=PACKAGE_CODES):
        code = package.code
        if f"{code}_availability" not in data and f"{code}_lump_sum" not in data:
            continue
        state = data.get(f"{code}_availability", getattr(finish, f"{code}_availability"))
        price = data.get(f"{code}_lump_sum", getattr(finish, f"{code}_lump_sum")) or 0
        changed = bool(before) and (state != before.get(f"{code}_availability")
                                    or float(price) != float(before.get(f"{code}_lump_sum") or 0))
        # An untouched default ("upgrade" at $0) must not create a cell of its own
        meaningful = state == "unavailable" or (state == "upgrade" and price > 0)
        if changed or (code not in existing and meaningful):
            PackageAvailability.objects.update_or_create(
                package=package, target_type="colour", target_id=finish.pk,
                defaults={"state": state, "upgrade_price_inc_gst": price if state == "upgrade" else None},
            )


class ColourFinishSerializer(serializers.ModelSerializer):
    group_name = serializers.CharField(source="group.name", read_only=True)
    slug = serializers.SlugField(required=False, allow_blank=True)

    class Meta:
        model = ColourFinish
        fields = [
            "id", "group", "group_name", "name", "slug", "swatch",
            "essential_availability", "essential_lump_sum",
            "luxury_availability", "luxury_lump_sum",
            "premium_availability", "premium_lump_sum",
            "is_active", "sort_order", "created_at", "updated_at",
        ]
        read_only_fields = ["created_at", "updated_at"]
        # unique_together(group, slug) is checked in validate() so a blank slug works
        validators = []

    # The package settings on this page ARE the price matrix's colour cells
    def to_representation(self, obj):
        data = super().to_representation(obj)
        for code, row in _colour_rows(obj).items():
            data[f"{code}_availability"] = row.state
            data[f"{code}_lump_sum"] = f"{(row.upgrade_price_inc_gst or 0):.2f}"
        return data

    def create(self, validated_data):
        obj = super().create(validated_data)
        _save_colour_rows(obj, validated_data, {})
        return obj

    def update(self, instance, validated_data):
        before = self.to_representation(instance)
        obj = super().update(instance, validated_data)
        _save_colour_rows(obj, validated_data, before)
        return obj

    def validate_swatch(self, v):
        v = (v or "").strip()
        if v and not (v.startswith("#") and len(v) in (4, 7)):
            raise serializers.ValidationError("Use a hex colour like #C9A227.")
        return v

    def validate(self, attrs):
        inst = self.instance
        name = attrs.get("name", getattr(inst, "name", ""))
        group = attrs.get("group", getattr(inst, "group", None))
        slug = attrs.get("slug") or getattr(inst, "slug", "") or slugify(name)[:80]  # stable after create
        if not slug:
            raise serializers.ValidationError({"name": "Name is required."})
        attrs["slug"] = slug
        dup = ColourFinish.objects.filter(group=group, slug=slug)
        if inst:
            dup = dup.exclude(pk=inst.pk)
        if dup.exists() or ColourFinish.objects.filter(group=group, name__iexact=name).exclude(pk=getattr(inst, "pk", None)).exists():
            raise serializers.ValidationError({"name": f"A finish called “{name}” already exists in this group."})
        for pkg in ("essential", "luxury", "premium"):
            avail = attrs.get(f"{pkg}_availability", getattr(inst, f"{pkg}_availability", None))
            amt = attrs.get(f"{pkg}_lump_sum", getattr(inst, f"{pkg}_lump_sum", 0)) or 0
            if amt < 0:
                raise serializers.ValidationError({f"{pkg}_lump_sum": "Cannot be negative."})
            if avail != Availability.UPGRADE:
                attrs[f"{pkg}_lump_sum"] = 0  # only upgrades carry a charge
        return attrs


class ColourGroupSerializer(serializers.ModelSerializer):
    key = serializers.SlugField(max_length=40, required=False, allow_blank=True)
    categories = serializers.PrimaryKeyRelatedField(
        many=True, queryset=SelectionCategory.objects.all(), required=False
    )
    finishes = ColourFinishSerializer(many=True, read_only=True)
    finish_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = ColourGroup
        fields = [
            "id", "brand", "key", "name", "description", "categories",
            "mandatory_consistency", "allow_mixing", "is_active", "sort_order",
            "finishes", "finish_count", "created_at", "updated_at",
        ]
        read_only_fields = ["created_at", "updated_at"]
        validators = []

    def validate(self, attrs):
        inst = self.instance
        name = attrs.get("name", getattr(inst, "name", ""))
        brand = attrs.get("brand", getattr(inst, "brand", None))
        key = attrs.get("key") or (getattr(inst, "key", "") if inst else "") or slugify(name)[:40]
        if not key:
            raise serializers.ValidationError({"name": "Name is required."})
        attrs["key"] = key
        dup = ColourGroup.objects.filter(brand=brand, key=key)
        if inst:
            dup = dup.exclude(pk=inst.pk)
        if dup.exists():
            raise serializers.ValidationError({"key": f"A colour group with key “{key}” already exists."})
        return attrs


class _AuditedViewSet(viewsets.ModelViewSet):
    permission_classes = [permissions.IsAuthenticated, IsOffice]
    entity_type = ""
    audit_fields: list = []
    action_prefix = ""

    def _log(self, action, obj, before=None, after=None):
        AuditLog.objects.create(
            actor=self.request.user, action=f"{self.action_prefix}.{action}",
            entity_type=self.entity_type, entity_id=str(obj.pk),
            before=before, after=after,
        )

    def perform_create(self, serializer):
        obj = serializer.save()
        self._log("create", obj, after=_snap(obj, self.audit_fields))

    def perform_update(self, serializer):
        before = _snap(serializer.instance, self.audit_fields)
        obj = serializer.save()
        self._log("update", obj, before=before, after=_snap(obj, self.audit_fields))

    def destroy(self, request, *args, **kwargs):
        obj = self.get_object()
        reason = self.in_use_reason(obj)
        if reason:
            return Response(
                {"detail": f"{reason} Deactivate it instead so existing records stay intact."},
                status=status.HTTP_409_CONFLICT,
            )
        before = _snap(obj, self.audit_fields)
        pk = obj.pk
        try:
            with transaction.atomic():
                obj.delete()
        except ProtectedError:
            return Response(
                {"detail": "In use by existing project selections. Deactivate it instead."},
                status=status.HTTP_409_CONFLICT,
            )
        obj.pk = pk
        self._log("delete", obj, before=before)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def in_use_reason(self, obj):
        return ""


class ColourGroupViewSet(_AuditedViewSet):
    serializer_class = ColourGroupSerializer
    entity_type = "ColourGroup"
    action_prefix = "colour_group"
    audit_fields = GROUP_AUDIT_FIELDS

    def get_queryset(self):
        qs = (
            ColourGroup.objects.all()
            .annotate(finish_count=Count("finishes", distinct=True))
            .prefetch_related("finishes", "categories")
            .order_by("sort_order", "name")
        )
        if self.request.query_params.get("active") in ("1", "true"):
            qs = qs.filter(is_active=True)
        return qs

    def in_use_reason(self, obj):
        if obj.project_selections.exists():
            return "Projects have already chosen a finish from this group."
        for f in obj.finishes.all():
            r = ColourFinishViewSet.finish_in_use(f)
            if r:
                return f"Finish “{f.name}”: {r}"
        return ""


class ColourFinishViewSet(_AuditedViewSet):
    serializer_class = ColourFinishSerializer
    entity_type = "ColourFinish"
    action_prefix = "colour_finish"
    audit_fields = FINISH_AUDIT_FIELDS

    def get_queryset(self):
        qs = ColourFinish.objects.select_related("group").order_by(
            "group__sort_order", "group__name", "sort_order", "name"
        )
        group = self.request.query_params.get("group")
        if group:
            qs = qs.filter(group_id=group)
        return qs

    @staticmethod
    def finish_in_use(obj):
        if obj.project_selections.exists():
            return "Projects have already selected this finish."
        if obj.variants.exists():
            return "Product variants are linked to this finish."
        if obj.selection_items.exists():
            return "Client selections reference this finish."
        return ""

    def in_use_reason(self, obj):
        return self.finish_in_use(obj)
