"""
pricing_finish.py – finish_options_for_product + helpers used by client marketplace.

Import these into pricing.py or call directly from client views.
Assumes existing helpers: project_package, resolve_selection, gst_rate,
confirmed_colour_for_product, finish_image_urls, active_contract exist in pricing.py.
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from apps.projects.models import CatalogProduct, CatalogProductVariant


def finish_options_for_product(project, product: CatalogProduct, package: str | None = None) -> list[dict]:
    """
    Every finish offered on this product with live matrix pricing.

    Returns list of:
      id, name, swatch, state, effective_state,
      unit_price, price_inc_gst, colour_lump_sum,
      variant_id, image_url, image_urls, is_confirmed
    """
    from apps.projects.pricing import (
        project_package,
        resolve_selection,
        confirmed_colour_for_product,
        finish_image_urls,
    )

    package = package or project_package(project)
    if not package:
        return []

    variants = (
        CatalogProductVariant.objects
        .filter(product=product, is_active=True)
        .select_related("colour_finish", "colour_finish__group")
        .order_by("colour_finish__sort_order", "id")
    )
    images = list(product.gallery_images.all())
    confirmed = confirmed_colour_for_product(project, product)

    options: list[dict] = []
    for v in variants:
        finish = v.colour_finish
        resolved = resolve_selection(project, product=product, variant=v, qty=1)
        state = resolved.get("effective_state") or resolved.get("state") or "unavailable"
        unit = resolved.get("unit_price_inc_gst")
        lump = resolved.get("colour_lump_sum")

        name = finish.name if finish else (v.colour_label or "Standard")
        img_urls = finish_image_urls(
            images,
            finish_id=finish.id if finish else None,
            name=name,
        )

        options.append({
            "id": finish.id if finish else None,
            "name": name,
            "slug": getattr(finish, "slug", None),
            "swatch": getattr(finish, "swatch", "") or "",
            "state": state,
            "effective_state": state,
            "unit_price": float(unit) if unit is not None else None,
            "price_inc_gst": float(unit) if unit is not None else None,
            "colour_lump_sum": float(lump) if lump is not None else None,
            "colour_state": resolved.get("colour_state"),
            "variant_id": v.id,
            "image_url": img_urls[0] if img_urls else None,
            "image_urls": img_urls,
            "is_confirmed": bool(confirmed and finish and getattr(confirmed, "id", None) == finish.id),
        })
    return options


def client_catalog_product_payload(project, product: CatalogProduct, package: str | None = None) -> dict[str, Any]:
    """
    Slim product dict for GET /api/client/catalog-products/.
    Includes finish_options so the card can swap images and prices.
    """
    from apps.projects.pricing import project_package, resolve_selection

    package = package or project_package(project)
    # Resolve against confirmed/default colour for the main badge
    resolved = resolve_selection(project, product=product, qty=1)
    state = resolved.get("effective_state") or resolved.get("state") or "unavailable"
    unit = resolved.get("unit_price_inc_gst")

    images = []
    for im in product.gallery_images.all():
        images.append({
            "url": im.image_url or "",
            "colour_label": im.colour_label or "",
            "colour_finish": im.colour_finish_id,
            "is_primary": im.is_primary,
            "sort_order": im.sort_order,
        })

    return {
        "id": product.id,
        "name": product.name,
        "sku": product.sku,
        "description": product.description,
        "unit": product.unit,
        "phase": product.phase,
        "image_url": product.image_url or (images[0]["url"] if images else ""),
        "images": images,
        "inclusion": state,
        "upgrade_price": float(unit) if unit is not None and state == "upgrade" else None,
        "finish_options": finish_options_for_product(project, product, package),
    }
