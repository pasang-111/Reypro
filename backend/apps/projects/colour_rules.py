"""Mandatory colour consistency (requirements 4.2), enforced on the server.

A line in a colour group with mandatory consistency must use the project's confirmed
finish. The only way round it is an office exception, recorded in the audit log with a
reason. The excepted finish carries its own one-off charge.
"""
from django.utils.text import slugify

from apps.projects.models import AuditLog, ColourGroup, ProjectColourSelection

EXCEPTION = "colour.exception"


def groups_by_category() -> dict:
    out = {}
    for group in ColourGroup.objects.filter(is_active=True, mandatory_consistency=True).prefetch_related("categories"):
        for category in group.categories.all():
            out.setdefault(category.id, group)
    return out


def confirmed_by_group(project) -> dict:
    return {s.colour_group_id: s.colour_finish for s in
            ProjectColourSelection.objects.filter(project=project).select_related("colour_finish")}


def line_finish(item) -> str:
    """Comparable key for the colour on a line ('' when the line has no colour)."""
    if item.colour_finish_id:
        return item.colour_finish.slug
    return slugify(item.colour or item.finish or "")


def exceptions_for(project) -> dict:
    """{line id: (finish id, reason)} from the latest office exception on each line."""
    out = {}
    for log in AuditLog.objects.filter(project=project, action=EXCEPTION).order_by("id"):
        out[int(log.entity_id)] = ((log.after or {}).get("finish_id"), log.reason)
    return out


def is_excepted(item, exceptions: dict) -> bool:
    return bool(item.colour_finish_id) and exceptions.get(item.id, (None, ""))[0] == item.colour_finish_id


def assert_consistent(project, lines) -> None:
    """Raise ValueError naming every line that breaks its colour group's finish."""
    groups = groups_by_category()
    if not groups:
        return
    confirmed = confirmed_by_group(project)
    exceptions = exceptions_for(project)
    problems = []
    for item in lines.select_related("colour_finish"):
        group = groups.get(item.selection_category_id)
        if not group or not item.catalog_product_id or not line_finish(item) or is_excepted(item, exceptions):
            continue
        finish = confirmed.get(group.id)
        if finish is None:
            problems.append(f"{item.name}: pick your {group.name} colour first")
        elif line_finish(item) != finish.slug:
            colour = item.colour_finish.name if item.colour_finish_id else (item.colour or item.finish)
            problems.append(f"{item.name} is {colour}, but your {group.name} colour is {finish.name}")
    if problems:
        raise ValueError("Colours must match. " + "; ".join(problems)
                         + ". Change the item, or ask our office for a colour exception.")


def exception_charges(project, phase: str | None = None) -> list[dict]:
    """One lump sum per excepted finish per group, billed on top of the main colour."""
    from apps.projects.models import SelectionCategoryItem
    from apps.projects.phase_utils import normalize_phase
    from apps.projects.pricing import _money, resolve_selection

    exceptions = exceptions_for(project)
    if not exceptions:
        return []
    groups = groups_by_category()
    confirmed = confirmed_by_group(project)
    out = {}
    items = (SelectionCategoryItem.objects.filter(project=project, pk__in=list(exceptions))
             .exclude(selection_status="cancelled").select_related("colour_finish"))
    for item in items:
        group = groups.get(item.selection_category_id)
        if not group or not is_excepted(item, exceptions):
            continue
        main = confirmed.get(group.id)
        if main is not None and main.slug == item.colour_finish.slug:
            continue
        if phase and (normalize_phase(item.phase) or item.phase) != phase:
            continue
        lump = _money(resolve_selection(project, colour=item.colour_finish).get("unit_price_inc_gst") or 0)
        if lump > 0:
            out[(group.id, item.colour_finish_id)] = {
                "group": f"{group.name} exception", "colour": item.colour_finish.name,
                "lump_sum": float(lump), "status": "confirmed",
            }
    return list(out.values())
