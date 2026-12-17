"""
product_sync.py – Auto-create ColourFinish + CatalogProductVariant + PackageAvailability
when a CatalogProduct is created/updated with colour_options / gallery.

Drop this file next to models.py and import from serializers.
"""
from __future__ import annotations

from decimal import Decimal
from django.db import transaction
from django.utils.text import slugify

from apps.projects.models import (
    Availability,
    CatalogProduct,
    CatalogProductImage,
    CatalogProductVariant,
    ColourFinish,
    ColourGroup,
    InclusionPackage,
    PackageAvailability,
)


def _ensure_group(name: str = "General", brand=None) -> ColourGroup:
    key = slugify(name)[:40] or "general"
    group, _ = ColourGroup.objects.get_or_create(
        key=key,
        brand=brand,
        defaults={
            "name": name.strip() or "General",
            "is_active": True,
            "sort_order": 0,
            "mandatory_consistency": True,
        },
    )
    return group


def _ensure_finish(name: str, group: ColourGroup | None = None, brand=None) -> ColourFinish:
    if group is None:
        group = _ensure_group("General", brand=brand)
    slug = slugify(name)[:80] or f"finish-{name[:20]}"
    finish, created = ColourFinish.objects.get_or_create(
        group=group,
        slug=slug,
        defaults={
            "name": name.strip(),
            "swatch": "",
            "essential_availability": Availability.UPGRADE,
            "luxury_availability": Availability.UPGRADE,
            "premium_availability": Availability.INCLUDED,
            "essential_lump_sum": Decimal("0"),
            "luxury_lump_sum": Decimal("0"),
            "premium_lump_sum": Decimal("0"),
            "is_active": True,
            "sort_order": 0,
        },
    )
    if not created and finish.name != name.strip():
        finish.name = name.strip()
        finish.save(update_fields=["name"])
    return finish


def sync_product_colours_and_matrix(
    product: CatalogProduct,
    colour_names: list[str] | None = None,
    gallery_payload: list[dict] | None = None,
    *,
    default_upgrade_price: Decimal | None = None,
) -> dict:
    """
    For every colour on the product:
      - ensure ColourFinish exists
      - ensure CatalogProductVariant exists
      - ensure PackageAvailability rows for every active InclusionPackage

    Also rebuilds gallery images with colour_finish tags when gallery_payload is given.

    Returns summary counts.
    """
    colour_names = [str(c).strip() for c in (colour_names or []) if c and str(c).strip()]
    if not colour_names and product.colour_options:
        colour_names = [str(c).strip() for c in product.colour_options if c and str(c).strip()]

    packages = list(InclusionPackage.objects.filter(is_active=True).order_by("id"))
    if not packages:
        packages = list(InclusionPackage.objects.all().order_by("id")[:10])

    price = default_upgrade_price
    if price is None:
        price = product.unit_price or Decimal("0")
    price = Decimal(str(price))

    # Default state from product.is_upgrade flag
    default_state = Availability.UPGRADE if product.is_upgrade else Availability.INCLUDED
    default_price_for_row = price if default_state == Availability.UPGRADE else None

    finish_by_name: dict[str, ColourFinish] = {}
    variants_created = 0
    matrix_rows = 0

    with transaction.atomic():
        brand = getattr(product, "brand", None)

        for name in colour_names:
            finish = _ensure_finish(name, brand=brand)
            finish_by_name[name.lower()] = finish

            variant, created = CatalogProductVariant.objects.get_or_create(
                product=product,
                colour_finish=finish,
                defaults={
                    "colour_label": finish.name,
                    "sku": f"{(product.sku or product.id)}-{finish.slug}",
                    "is_active": True,
                    "essential_availability": default_state,
                    "luxury_availability": default_state,
                    "premium_availability": default_state,
                    "essential_upgrade": price,
                    "luxury_upgrade": price,
                    "premium_upgrade": price,
                },
            )
            if created:
                variants_created += 1
            else:
                # keep in sync
                variant.colour_label = finish.name
                variant.is_active = True
                variant.save(update_fields=["colour_label", "is_active"])

            # Matrix rows for this variant + product-level row
            for pkg in packages:
                for ttype, tid in (("variant", variant.id), ("product", product.id)):
                    obj, was_created = PackageAvailability.objects.update_or_create(
                        package=pkg,
                        target_type=ttype,
                        target_id=tid,
                        defaults={
                            "state": default_state,
                            "upgrade_price_inc_gst": default_price_for_row,
                        },
                    )
                    if was_created:
                        matrix_rows += 1

        # Gallery rebuild with colour tags
        if gallery_payload is not None:
            product.gallery_images.all().delete()
            for i, item in enumerate(gallery_payload):
                url = (item.get("url") or item.get("image_url") or "").strip()
                if not url:
                    continue
                finish_id = item.get("colour_finish")
                label = (item.get("colour_label") or "").strip()
                finish = None
                if finish_id:
                    finish = ColourFinish.objects.filter(id=finish_id).first()
                elif label:
                    finish = finish_by_name.get(label.lower())
                    if finish is None:
                        finish = _ensure_finish(label, brand=brand)
                        finish_by_name[label.lower()] = finish

                CatalogProductImage.objects.create(
                    product=product,
                    image_url=url,
                    colour_finish=finish,
                    colour_label=finish.name if finish else label,
                    is_primary=bool(item.get("is_primary")) or i == 0,
                    sort_order=int(item.get("sort_order") or i),
                )

        # Keep colour_options JSON in sync
        if colour_names:
            product.colour_options = colour_names
            product.save(update_fields=["colour_options"])

    return {
        "colours": len(colour_names),
        "variants_created": variants_created,
        "matrix_rows_created": matrix_rows,
    }
