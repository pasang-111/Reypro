"""
CatalogProductSerializer – full version that calls product_sync on create/update.

Copy the create/update methods (and the gallery/project_ids fields) into your
existing CatalogProductSerializer, or replace the class.
"""
from __future__ import annotations

from rest_framework import serializers
from apps.projects.models import CatalogProduct, CatalogProductImage, ReyproProject
from apps.projects.product_sync import sync_product_colours_and_matrix


def _abs_media_url(url, request):
    if not url:
        return ""
    if str(url).startswith("http"):
        return url
    if request:
        return request.build_absolute_uri(url)
    return url


class CatalogProductImageSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()
    colour_label = serializers.CharField(required=False, allow_blank=True, default="")
    colour_finish = serializers.PrimaryKeyRelatedField(read_only=True)

    class Meta:
        model = CatalogProductImage
        fields = ["id", "url", "image_url", "colour_label", "colour_finish", "is_primary", "sort_order"]
        read_only_fields = ["id"]

    def get_url(self, obj):
        raw = obj.image_url or (obj.image.url if getattr(obj, "image", None) else "")
        return _abs_media_url(raw, self.context.get("request"))


class CatalogProductSerializer(serializers.ModelSerializer):
    display_image_url = serializers.SerializerMethodField()
    category_label = serializers.SerializerMethodField()
    subcategory_label = serializers.SerializerMethodField()
    phase = serializers.SerializerMethodField()
    images = serializers.SerializerMethodField()
    # Plain CharField so data-URL uploads are not rejected by URLField
    image_url = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    gallery = serializers.ListField(
        child=serializers.DictField(), required=False, write_only=True
    )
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
        return _abs_media_url(getattr(obj, "display_image_url", None) or obj.image_url, self.context.get("request"))

    def get_images(self, obj):
        qs = sorted(obj.gallery_images.all(), key=lambda im: (im.sort_order, im.id))
        rows = CatalogProductImageSerializer(qs, many=True, context=self.context).data
        if not rows and (obj.image_url or getattr(obj, "image", None)):
            url = getattr(obj, "display_image_url", None) or obj.image_url
            request = self.context.get("request")
            if url and not str(url).startswith("http") and request:
                url = request.build_absolute_uri(url)
            if url:
                rows = [{
                    "id": None,
                    "url": url,
                    "image_url": obj.image_url or "",
                    "colour_label": "",
                    "colour_finish": None,
                    "is_primary": True,
                    "sort_order": 0,
                }]
        return rows

    def get_category_label(self, obj):
        return obj.selection_category.label if obj.selection_category_id else ""

    def get_subcategory_label(self, obj):
        return obj.subcategory.label if obj.subcategory_id else ""

    def validate(self, attrs):
        attrs = super().validate(attrs)
        sub = attrs.get("subcategory", getattr(self.instance, "subcategory", None))
        if sub is not None:
            cat = attrs.get("selection_category", getattr(self.instance, "selection_category", None))
            if cat is None:
                attrs["selection_category"] = sub.lineage()[-1]
            elif sub.parent_id and cat.pk not in [c.pk for c in sub.lineage()[1:]]:
                raise serializers.ValidationError(
                    {"subcategory": "Subcategory must belong to the selected category."}
                )
        return attrs

    def create(self, validated_data):
        gallery = validated_data.pop("gallery", None)
        projects = validated_data.pop("projects", None)
        colours = list(validated_data.get("colour_options") or [])
        product = super().create(validated_data)
        if projects is not None:
            product.projects.set(projects)
        sync_product_colours_and_matrix(product, colours, gallery)
        return product

    def update(self, instance, validated_data):
        gallery = validated_data.pop("gallery", None)
        projects = validated_data.pop("projects", None)
        colours = validated_data.get("colour_options", instance.colour_options or [])
        product = super().update(instance, validated_data)
        if projects is not None:
            product.projects.set(projects)
        sync_product_colours_and_matrix(product, colours, gallery)
        return product
