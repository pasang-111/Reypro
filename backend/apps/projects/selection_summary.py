"""Live selection summary stack grouped by phase → category → subcategory."""
from __future__ import annotations

from collections import defaultdict
from decimal import Decimal

from django.db.models import Prefetch

from apps.projects.phase_utils import PHASE_ORDER, PHASE_LABELS, PHASE_TO_STAGE
from apps.projects.models import SelectionCategoryItem, SelectionCategory


def build_selection_summary(project, up_to_phase: str | None = None, status_filter: str | None = None):
    qs = (
        project.selection_items.select_related(
            "selection_category",
            "subcategory",
            "catalog_product",
            "approved_by",
        )
        .prefetch_related("images", "catalog_product__gallery_images")
        .order_by("phase", "sort_order", "id")
    )
    if up_to_phase and up_to_phase in PHASE_ORDER:
        allowed = PHASE_ORDER[: PHASE_ORDER.index(up_to_phase) + 1]
        qs = qs.filter(phase__in=allowed)
    if status_filter == "approved":
        qs = qs.filter(is_approved=True)
    elif status_filter == "pending":
        qs = qs.filter(is_approved=False)

    stages = {s.stage_key: s for s in project.approval_stages.all()}
    items_by_phase: dict[str, list] = defaultdict(list)
    for item in qs:
        phase = item.phase if item.phase in PHASE_ORDER else "internal"
        items_by_phase[phase].append(item)

    phases_out = []
    for phase in PHASE_ORDER:
        stage_key = PHASE_TO_STAGE[phase]
        stage = stages.get(stage_key)
        st = stage.status if stage else "pending"
        if st in ("approved", "overridden"):
            status = "approved"
        elif st == "revision_requested":
            status = "changes_requested"
        elif st in ("submitted", "under_review"):
            status = "submitted"
        elif stage and not stage.is_locked:
            status = "open"
        else:
            status = "locked"

        lines = items_by_phase.get(phase, [])
        # group category → subcategory
        cat_map: dict[int | str, dict] = {}
        for line in lines:
            cat = line.selection_category
            cat_id = cat.id if cat else "general"
            cat_label = cat.label if cat else "General"
            if cat_id not in cat_map:
                cat_map[cat_id] = {
                    "category": {"id": cat.id if cat else None, "label": cat_label},
                    "subcategories": {},
                }
            sub = line.subcategory
            sub_id = sub.id if sub else "general"
            sub_label = sub.label if sub else "General"
            subs = cat_map[cat_id]["subcategories"]
            if sub_id not in subs:
                subs[sub_id] = {
                    "subcategory": {"id": sub.id if sub else None, "label": sub_label},
                    "lines": [],
                }
            unit_price = line.unit_price
            qty = line.quantity or 1
            line_total = None
            if unit_price is not None:
                line_total = float(Decimal(unit_price) * Decimal(qty))
            image = ""
            try:
                image = line.display_image_url or ""
            except Exception:
                image = line.image_url or ""
            subs[sub_id]["lines"].append(
                {
                    "selection_id": line.id,
                    "product": line.name,
                    "sku": line.product_code,
                    "image": image,
                    "colour": line.colour,
                    "finish": line.finish,
                    "qty": float(qty),
                    "unit": line.unit,
                    "unit_price": float(unit_price) if unit_price is not None else None,
                    "line_total": line_total,
                    "status": "approved" if line.is_approved else "pending",
                    "approved_by": getattr(line.approved_by, "email", None) if line.approved_by_id else None,
                    "approved_at": line.approved_at.isoformat() if line.approved_at else None,
                    "last_changed_at": line.created_at.isoformat() if line.created_at else None,
                    "phase": phase,
                }
            )

        categories = []
        total_amount = 0.0
        total_lines = 0
        for cat_data in cat_map.values():
            sub_list = list(cat_data["subcategories"].values())
            for sub in sub_list:
                for ln in sub["lines"]:
                    total_lines += 1
                    if ln["line_total"]:
                        total_amount += ln["line_total"]
            categories.append(
                {
                    "category": cat_data["category"],
                    "subcategories": sub_list,
                }
            )

        phases_out.append(
            {
                "phase": phase,
                "label": PHASE_LABELS.get(phase, phase),
                "status": status,
                "approved_at": stage.reviewed_at.isoformat() if stage and stage.reviewed_at and stage.status in ("approved", "overridden") else None,
                "totals": {"lines": total_lines, "amount": total_amount},
                "categories": categories,
            }
        )

    return {"phases": phases_out}


def build_consolidated_by_subcategory(project):
    """SIT view: merge identical subcategories across phases."""
    summary = build_selection_summary(project)
    buckets: dict[str, dict] = {}
    for phase_block in summary["phases"]:
        for cat in phase_block["categories"]:
            for sub in cat["subcategories"]:
                key = f"{cat['category']['label']}::{sub['subcategory']['label']}"
                if key not in buckets:
                    buckets[key] = {
                        "category": cat["category"],
                        "subcategory": sub["subcategory"],
                        "lines": [],
                        "subtotal": 0.0,
                    }
                for ln in sub["lines"]:
                    buckets[key]["lines"].append(ln)
                    if ln.get("line_total"):
                        buckets[key]["subtotal"] += ln["line_total"]
    return {"subcategories": list(buckets.values()), "phases": summary["phases"]}
