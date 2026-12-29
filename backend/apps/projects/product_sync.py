"""
product_sync.py – Auto-create ColourFinish + CatalogProductVariant + PackageAvailability
when a CatalogProduct is created/updated with colour_options / gallery.

Drop this file next to models.py and import from serializers.
"""
from __future__ import annotations

from decimal import Decimal
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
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


def _group_for(product, brand=None) -> ColourGroup:
    """The managed colour group covering the product's category, so new colours get its
    matching rule and prices. Falls back to General."""
    if product is not None and product.selection_category_id:
        group = (ColourGroup.objects.filter(categories__id=product.selection_category_id, is_active=True)
                 .filter(Q(brand=brand) | Q(brand__isnull=True)).order_by("id").first())
        if group:
            return group
    return _ensure_group("General", brand=brand)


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

    PERFORMANCE: the old version ran several queries per colour x package (an upsert each).
    This one loads what exists in a handful of queries and writes with bulk_create / bulk_update,
    so the cost no longer grows with colours x packages. Results are identical.

    Returns summary counts.
    """
    raw_names = [str(c).strip() for c in (colour_names or []) if c and str(c).strip()]
    if not raw_names and product.colour_options:
        raw_names = [str(c).strip() for c in product.colour_options if c and str(c).strip()]
    # de-duplicate case-insensitively, keep order
    colour_names, _seen = [], set()
    for n in raw_names:
        if n.lower() not in _seen:
            _seen.add(n.lower())
            colour_names.append(n)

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
    now = timezone.now()

    with transaction.atomic():
        brand = getattr(product, "brand", None)

        if colour_names:
            # ---- finishes: one group lookup + one query for all existing finishes ----
            group = _group_for(product, brand)
            slug_for = {n: (slugify(n)[:80] or f"finish-{n[:20]}") for n in colour_names}
            existing_finishes = {
                f.slug: f for f in ColourFinish.objects.filter(group=group, slug__in=set(slug_for.values()))
            }
            # brand-new colours: one bulk insert, then one query to read them back
            missing = {}
            for name in colour_names:
                slug = slug_for[name]
                if slug not in existing_finishes and slug not in missing:
                    missing[slug] = ColourFinish(
                        group=group,
                        slug=slug,
                        name=name.strip(),
                        swatch="",
                        essential_availability=Availability.UPGRADE,
                        luxury_availability=Availability.UPGRADE,
                        premium_availability=Availability.INCLUDED,
                        essential_lump_sum=Decimal("0"),
                        luxury_lump_sum=Decimal("0"),
                        premium_lump_sum=Decimal("0"),
                        is_active=True,
                        sort_order=0,
                    )
            if missing:
                ColourFinish.objects.bulk_create(list(missing.values()), ignore_conflicts=True)
                for f in ColourFinish.objects.filter(group=group, slug__in=list(missing)):
                    existing_finishes[f.slug] = f
            for name in colour_names:
                finish = existing_finishes[slug_for[name]]
                if finish.name != name.strip():
                    finish.name = name.strip()
                    finish.save(update_fields=["name"])
                finish_by_name[name.lower()] = finish

            # ---- variants: one query for existing, one bulk insert for missing ----
            finish_ids = {f.id for f in finish_by_name.values()}
            variants_by_finish = {
                v.colour_finish_id: v
                for v in CatalogProductVariant.objects.filter(product=product, colour_finish_id__in=finish_ids)
            }
            to_create, to_update = [], []
            for finish in {f.id: f for f in finish_by_name.values()}.values():
                v = variants_by_finish.get(finish.id)
                if v is None:
                    to_create.append(
                        CatalogProductVariant(
                            product=product,
                            colour_finish=finish,
                            colour_label=finish.name,
                            sku=f"{(product.sku or product.id)}-{finish.slug}"[:80],
                            is_active=True,
                            essential_availability=default_state,
                            luxury_availability=default_state,
                            premium_availability=default_state,
                            essential_upgrade=price,
                            luxury_upgrade=price,
                            premium_upgrade=price,
                        )
                    )
                elif v.colour_label != finish.name or not v.is_active:
                    v.colour_label = finish.name
                    v.is_active = True
                    v.updated_at = now
                    to_update.append(v)
            if to_create:
                CatalogProductVariant.objects.bulk_create(to_create)
                variants_created = len(to_create)
                variants_by_finish = {
                    v.colour_finish_id: v
                    for v in CatalogProductVariant.objects.filter(product=product, colour_finish_id__in=finish_ids)
                }
            if to_update:
                CatalogProductVariant.objects.bulk_update(to_update, ["colour_label", "is_active", "updated_at"])

            # ---- matrix rows: load existing once, then bulk create / update ----
            variant_ids = [v.id for v in variants_by_finish.values()]
            wanted = [
                (pkg.id, ttype, tid)
                for pkg in packages
                for ttype, tids in (("variant", variant_ids), ("product", [product.id]))
                for tid in tids
            ]
            existing_rows = {
                (r.package_id, r.target_type, r.target_id): r
                for r in PackageAvailability.objects.filter(
                    package__in=packages,
                    target_type__in=["variant", "product"],
                    target_id__in=variant_ids + [product.id],
                )
            }
            # Never overwrite a cell the office has set; a new colour follows the product's own cell
            own = {k[0]: r for k, r in existing_rows.items() if k[1] == "product"}
            new_rows = []
            for key in wanted:
                if key not in existing_rows:
                    base = own.get(key[0])
                    new_rows.append(
                        PackageAvailability(
                            package_id=key[0],
                            target_type=key[1],
                            target_id=key[2],
                            state=base.state if base else default_state,
                            upgrade_price_inc_gst=base.upgrade_price_inc_gst if base else default_price_for_row,
                        )
                    )
            if new_rows:
                PackageAvailability.objects.bulk_create(new_rows, batch_size=500)
                matrix_rows = len(new_rows)

        # Gallery rebuild with colour tags
        if gallery_payload is not None:
            product.gallery_images.all().delete()
            new_images = []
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
                        finish = _ensure_finish(label, group=_group_for(product, brand), brand=brand)
                        finish_by_name[label.lower()] = finish

                new_images.append(
                    CatalogProductImage(
                        product=product,
                        image_url=url,
                        colour_finish=finish,
                        colour_label=finish.name if finish else label,
                        is_primary=bool(item.get("is_primary")) or i == 0,
                        sort_order=int(item.get("sort_order") or i),
                    )
                )
            if new_images:
                CatalogProductImage.objects.bulk_create(new_images)

        # Keep colour_options JSON in sync (only write when it actually changed)
        if colour_names and list(product.colour_options or []) != colour_names:
            product.colour_options = colour_names
            product.save(update_fields=["colour_options"])

    return {
        "colours": len(colour_names),
        "variants_created": variants_created,
        "matrix_rows_created": matrix_rows,
    }
