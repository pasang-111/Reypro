"""
ReyPro selection pricing — single resolver, contract-owned, fail-closed.

Rules:
- Client sees only their active-contract package prices (GST-inclusive).
- Missing contract, missing price row, unset GST => UNAVAILABLE / blocked.
- Precedence: (1) active-contract exception (most specific) (2) PackageAvailability (3) UNAVAILABLE.
- No variants[0] fallback. No legacy unit_price/is_upgrade on client paths.
"""
from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP

from django.utils import timezone
from typing import Any

ZERO = Decimal("0")
CENT = Decimal("0.01")

# ---------------------------------------------------------------------------
# Per-recalculation memo.
# resolve_selection() is called once per line inside loops (re-pricing a colour, recomputing lump
# sums). Each call used to re-read the active contract, the GST setting and the same availability
# rows, so 50 lines meant hundreds of queries. Inside `with pricing_memo():` those lookups are
# answered from memory after the first read. Outside the block nothing is cached, so request
# handlers that read prices always see fresh data.
# ---------------------------------------------------------------------------
import contextvars
from contextlib import contextmanager

_MEMO: contextvars.ContextVar = contextvars.ContextVar("pricing_memo", default=None)


@contextmanager
def pricing_memo():
    if _MEMO.get() is not None:  # nested: share the outer memo instead of starting again
        yield
        return
    token = _MEMO.set({})
    try:
        yield
    finally:
        _MEMO.reset(token)


def with_pricing_memo(fn):
    """Decorator: run a read-only view/builder inside pricing_memo()."""
    import functools

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        with pricing_memo():
            return fn(*args, **kwargs)

    return wrapper


def _memoised(key, fn):
    memo = _MEMO.get()
    if memo is None:
        return fn()
    if key not in memo:
        memo[key] = fn()
    return memo[key]


def gst_rate(project=None) -> Decimal | None:
    return _memoised(("gst", getattr(project, "pk", None)), lambda: _gst_rate_uncached(project))


def _gst_rate_uncached(project=None) -> Decimal | None:
    """Resolve GST rate: active contract override (if set) → company SystemSetting.

    Pass the project whenever available so per-project GST applies on invoices and selections.
    """
    from apps.projects.models import SystemSetting

    if project is not None:
        contract = active_contract(project)
        if contract is not None:
            override = getattr(contract, "gst_rate_override", None)
            if override is not None:
                return Decimal(str(override))
    rate = SystemSetting.get("gst_rate")
    if rate is None:
        return None
    return Decimal(str(rate))


def currency_code() -> str | None:
    from apps.projects.models import SystemSetting
    return SystemSetting.get("currency", default=None)


def active_contract(project):
    return _memoised(("contract", getattr(project, "pk", None)), lambda: _active_contract_uncached(project))


def _active_contract_uncached(project):
    from apps.projects.models import ProjectContract
    return (
        ProjectContract.objects.filter(project=project, status="active")
        .select_related("inclusion_package")
        .first()
    )


def project_package(project) -> str | None:
    """Package code from active contract only. Never defaults to luxury."""
    contract = active_contract(project)
    if contract is None:
        return None
    return contract.inclusion_package.code


def project_package_or_mirror(project) -> str | None:
    pkg = project_package(project)
    if pkg:
        return pkg
    mirror = getattr(project, "inclusion_package", None) or ""
    return mirror.lower() if mirror else None


def _money(value) -> Decimal:
    if value is None:
        return ZERO
    return Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)


def split_gst(inc_gst: Decimal, rate: Decimal | None) -> dict:
    inc = _money(inc_gst)
    if rate is None or rate <= 0:
        return {"inc_gst": inc, "ex_gst": inc, "gst": ZERO}
    ex = _money(inc / (1 + rate))
    gst = _money(inc - ex)
    return {"inc_gst": inc, "ex_gst": ex, "gst": gst}


def _unavailable(contract, message, source="none", rule_id=None, **extra):
    out = {
        "state": "unavailable",
        "unit_price_inc_gst": None,
        "ex_gst": None,
        "gst": None,
        "source": source,
        "rule_id": rule_id,
        "contract_version": getattr(contract, "version", None),
        "message": message,
        "effective_state": "unavailable",
        "colour_state": None,
        "colour_lump_sum": None,
    }
    out.update(extra)
    return out


def _lookup_target(contract, pkg, rate, ttype: str, tid: int):
    return _memoised(
        ("target", contract.pk, getattr(pkg, "pk", None), ttype, tid),
        lambda: _lookup_target_uncached(contract, pkg, rate, ttype, tid),
    )


def _lookup_target_uncached(contract, pkg, rate, ttype: str, tid: int):
    """Resolve ONE target (variant/product/colour). Exception beats matrix row.

    Returns a state dict or None when neither an exception nor a matrix row exists.
    """
    from apps.projects.models import PackageAvailability, ProjectContractException

    version = contract.version
    exc = (
        ProjectContractException.objects.filter(contract=contract, target_type=ttype, target_id=tid)
        .order_by("-id")
        .first()
    )
    if exc and exc.override:
        if exc.override == "unavailable":
            return {"state": "unavailable", "price": None, "source": "exception", "rule_id": exc.id,
                    "message": "Not part of your package (contract exception)."}
        price = _money(exc.custom_price_inc_gst or 0) if exc.override == "upgrade" else ZERO
        return {"state": "included" if exc.override == "included" else "upgrade", "price": price,
                "source": "exception", "rule_id": exc.id, "message": ""}

    row = PackageAvailability.objects.filter(package=pkg, target_type=ttype, target_id=tid).first()
    if row:
        if row.state == "unavailable":
            return {"state": "unavailable", "price": None, "source": "package_availability",
                    "rule_id": row.id, "message": "Not part of your package."}
        price = _money(row.upgrade_price_inc_gst or 0) if row.state == "upgrade" else ZERO
        return {"state": row.state, "price": price, "source": "package_availability",
                "rule_id": row.id, "message": ""}
    return None


def resolve_selection(project, product=None, variant=None, colour=None, qty=1) -> dict[str, Any]:
    """Resolve inclusion/price for a selection under the ACTIVE contract package.

    The MODEL (variant, else product) and the COLOUR are resolved independently and
    then combined:
      * model unavailable            -> unavailable
      * colour given but unavailable -> unavailable (that colour is not in the package)
      * unit price                   -> model upgrade only (colour is a one-off lump sum
                                        per colour group, reported as colour_lump_sum)
      * effective_state              -> 'upgrade' if model OR colour is an upgrade
    Colour-only lookups (colour pickers) resolve just the colour.
    """
    from apps.projects.models import CatalogProductVariant, ColourFinish

    contract = active_contract(project)
    if contract is None:
        return _unavailable(contract, "Available once your contract is signed.")

    rate = gst_rate(project)
    pkg = contract.inclusion_package
    version = contract.version

    # Resolve objects from ids
    if variant is not None and not hasattr(variant, "pk"):
        variant = CatalogProductVariant.objects.filter(pk=variant).first()
    if colour is not None and not hasattr(colour, "pk"):
        colour = ColourFinish.objects.filter(pk=colour).first()

    # A colour pick on a product selects that colour's variant automatically
    if variant is None and product is not None and colour is not None:
        variant = CatalogProductVariant.objects.filter(
            product_id=int(getattr(product, "id", product)), colour_finish_id=colour.pk, is_active=True
        ).first()
    # A variant implies its colour
    if colour is None and variant is not None and getattr(variant, "colour_finish_id", None):
        colour = variant.colour_finish

    # ---- colour leg ----
    colour_res = None
    if colour is not None:
        cands = [("colour", int(colour.pk))]
        if getattr(colour, "group_id", None):
            cands.append(("colour_group", int(colour.group_id)))
        for ttype, tid in cands:
            colour_res = _lookup_target(contract, pkg, rate, ttype, tid)
            if colour_res:
                break
        if colour_res is None:  # not set: follows the product, no colour charge
            colour_res = {"state": "included", "price": ZERO, "source": "default",
                          "rule_id": None, "message": ""}

    colour_only = product is None and variant is None
    if colour_only:
        if colour_res is None:
            return _unavailable(contract, "Not part of your package.")
        if colour_res["state"] == "unavailable":
            return _unavailable(contract, colour_res["message"], colour_res["source"], colour_res["rule_id"],
                                colour_state="unavailable")
        parts = split_gst(colour_res["price"], rate)
        return {
            "state": colour_res["state"],
            "unit_price_inc_gst": float(parts["inc_gst"]),
            "ex_gst": float(parts["ex_gst"]),
            "gst": float(parts["gst"]),
            "source": colour_res["source"],
            "rule_id": colour_res["rule_id"],
            "contract_version": version,
            "message": "",
            "effective_state": colour_res["state"],
            "colour_state": colour_res["state"],
            "colour_lump_sum": float(parts["inc_gst"]),
        }

    # ---- model leg: variant row first, then product row ----
    model_res = None
    if variant is not None:
        model_res = _lookup_target(contract, pkg, rate, "variant", int(variant.pk))
    if model_res is None and product is not None:
        model_res = _lookup_target(contract, pkg, rate, "product", int(getattr(product, "id", product)))
    if model_res is None:
        return _unavailable(contract, "Not part of your package.",
                            colour_state=colour_res["state"] if colour_res else None)
    if model_res["state"] == "unavailable":
        return _unavailable(contract, model_res["message"], model_res["source"], model_res["rule_id"],
                            colour_state=colour_res["state"] if colour_res else None)

    # ---- colour gates the model ----
    if colour_res is not None and colour_res["state"] == "unavailable":
        return _unavailable(contract, colour_res["message"] or "This colour is not part of your package.",
                            colour_res["source"], colour_res["rule_id"], colour_state="unavailable")

    parts = split_gst(model_res["price"], rate)
    colour_lump = None
    if colour_res is not None:
        colour_lump = float(split_gst(colour_res["price"], rate)["inc_gst"])
    effective = "upgrade" if "upgrade" in (model_res["state"], colour_res["state"] if colour_res else "") else "included"
    return {
        "state": model_res["state"],
        "unit_price_inc_gst": float(parts["inc_gst"]),
        "ex_gst": float(parts["ex_gst"]),
        "gst": float(parts["gst"]),
        "source": model_res["source"],
        "rule_id": model_res["rule_id"],
        "contract_version": version,
        "message": "",
        "effective_state": effective,
        "colour_state": colour_res["state"] if colour_res else None,
        "colour_lump_sum": colour_lump,
        "variant_id": getattr(variant, "pk", None),
    }


def explain(project, product=None, variant=None, colour=None) -> dict:
    result = resolve_selection(project, product=product, variant=variant, colour=colour)
    result["trace"] = {
        "has_active_contract": active_contract(project) is not None,
        "package": project_package(project),
        "gst_rate": str(gst_rate(project)) if gst_rate(project) is not None else None,
    }
    return result


def products_for_contract(project):
    from apps.projects.models import CatalogProduct, PackageAvailability, CatalogProductVariant

    contract = active_contract(project)
    if contract is None:
        return CatalogProduct.objects.none()

    pkg = contract.inclusion_package
    available_ids = set(
        PackageAvailability.objects.filter(
            package=pkg, target_type="product", state__in=["included", "upgrade"]
        ).values_list("target_id", flat=True)
    )
    variant_ids = set(
        PackageAvailability.objects.filter(
            package=pkg, target_type="variant", state__in=["included", "upgrade"]
        ).values_list("target_id", flat=True)
    )
    if variant_ids:
        available_ids |= set(
            CatalogProductVariant.objects.filter(id__in=variant_ids).values_list("product_id", flat=True)
        )
    return CatalogProduct.objects.filter(id__in=available_ids, is_active=True).distinct()


def _finish_product_counts(finishes, project=None) -> dict[int, int]:
    """How many active internal products really come in each finish.

    A product comes in a finish when it has a colour variant in that finish, or when it
    has no colour-specific variants at all (the group colour applies to it as-is).
    One batched pass - no per-finish pricing queries.
    """
    from django.db.models import Q
    from apps.projects.models import CatalogProduct, CatalogProductVariant

    finishes = list(finishes)
    group_ids = {f.group_id for f in finishes}
    cats_by_group: dict[int, set[int]] = {}
    from apps.projects.models import ColourGroup
    for g in ColourGroup.objects.filter(id__in=group_ids).prefetch_related("categories"):
        cats_by_group[g.id] = {c.id for c in g.categories.all()}
    all_cats = set().union(*cats_by_group.values()) if cats_by_group else set()
    pq = CatalogProduct.objects.filter(is_active=True).filter(
        Q(selection_category_id__in=all_cats) | Q(subcategory_id__in=all_cats)
    )
    if project is not None:
        pq = pq.filter(projects=project)  # only products this project can actually pick
    products = list(pq.distinct().values("id", "selection_category_id", "subcategory_id"))
    coloured: dict[int, set[int]] = {}
    for pid, fid in CatalogProductVariant.objects.filter(
        is_active=True, colour_finish__isnull=False, product_id__in=[p["id"] for p in products]
    ).values_list("product_id", "colour_finish_id"):
        coloured.setdefault(pid, set()).add(fid)
    out: dict[int, int] = {}
    for f in finishes:
        cats = cats_by_group.get(f.group_id, set())
        n = 0
        for p in products:
            if p["selection_category_id"] not in cats and p["subcategory_id"] not in cats:
                continue
            cf = coloured.get(p["id"])
            if not cf or f.id in cf:
                n += 1
        out[f.id] = n
    return out


def colour_options_for_project(project, group=None, include_empty: bool = False):
    """Finishes the client can pick. A finish with no internal product behind it is hidden
    (unless ``include_empty``) so Colour Studio always mirrors the real product selection."""
    from apps.projects.models import ColourFinish

    if active_contract(project) is None:
        return []
    qs = ColourFinish.objects.filter(is_active=True, group__is_active=True)
    if group is not None:
        qs = qs.filter(group=group)
    qs = qs.select_related("group").order_by("group__sort_order", "sort_order", "name")
    finishes = list(qs)
    counts = _finish_product_counts(finishes, project)
    out = []
    for f in finishes:
        if not include_empty and counts.get(f.id, 0) == 0:
            continue
        resolved = resolve_selection(project, colour=f)
        if resolved["state"] == "unavailable":
            continue
        out.append({
            "product_count": counts.get(f.id, 0),
            "id": f.id,
            "name": f.name,
            "slug": getattr(f, "slug", "") or "",
            "swatch": getattr(f, "swatch", "") or "",
            "group_id": f.group_id,
            "group_key": getattr(f.group, "key", ""),
            "group_name": f.group.name,
            "phase": _colour_phase(f.group),
            "locked_reason": colour_phase_block(project, f.group),
            "status": resolved["state"],
            "state": resolved["state"],
            "price": resolved["unit_price_inc_gst"] or 0,
            "price_inc_gst": resolved["unit_price_inc_gst"] or 0,
            "lump_sum": resolved["unit_price_inc_gst"] or 0,
            "mandatory_consistency": getattr(f.group, "mandatory_consistency", False),
        })
    return out


def resolve_model_price(product, package: str | None = None, colour_name: str | None = None, project=None) -> dict:
    if project is None:
        return {
            "status": "unavailable",
            "state": "unavailable",
            "unit_price": None,
            "price_inc_gst": None,
            "variant_id": None,
            "source": "none",
            "message": "Contract required.",
        }
    variant = None
    colour = None
    variants = list(getattr(product, "variants", None).all()) if hasattr(product, "variants") else []
    if not variants:
        try:
            from apps.projects.models import CatalogProductVariant
            variants = list(CatalogProductVariant.objects.filter(product_id=product.id, is_active=True))
        except Exception:
            variants = []
    if colour_name:
        cn = colour_name.strip().lower()
        for v in variants:
            label = (
                (v.colour_finish.name if getattr(v, "colour_finish_id", None) else getattr(v, "colour_label", "") or "")
                .lower()
            )
            if label == cn or (getattr(v, "colour_finish", None) and v.colour_finish.slug == cn):
                variant = v
                colour = getattr(v, "colour_finish", None)
                break
        if colour is None:
            from apps.projects.models import ColourFinish
            qs = ColourFinish.objects.filter(is_active=True)
            if cn.isdigit():
                colour = qs.filter(pk=int(cn)).first()
            if colour is None:
                colour = qs.filter(slug__iexact=cn).first() or qs.filter(name__iexact=cn).first()
    resolved = resolve_selection(project, product=product, variant=variant, colour=colour)
    return {
        "status": resolved["state"],
        "state": resolved["state"],
        "effective_state": resolved.get("effective_state") or resolved["state"],
        "colour_state": resolved.get("colour_state"),
        "colour_lump_sum": resolved.get("colour_lump_sum"),
        "unit_price": resolved["unit_price_inc_gst"],
        "price_inc_gst": resolved["unit_price_inc_gst"],
        "variant_id": resolved.get("variant_id") or getattr(variant, "id", None),
        "source": resolved["source"],
        "message": resolved.get("message", ""),
    }



def _norm_colour(s) -> str:
    return (s or "").strip().lower()


def pick_finish_images(images, finish_id=None, name: str = "") -> list:
    """
    Photos that show one finish, best match first:
      1. photo explicitly linked to that ColourFinish (colour_finish_id)
      2. photo whose free-text label equals the finish name
      3. photo whose label contains / is contained in the name ("Oak" <-> "Natural Oak")
    Shared by the single-product and bulk finish builders so both return the same photo.
    """
    key = _norm_colour(name)
    linked, exact, fuzzy = [], [], []
    for im in images:
        if not (getattr(im, "display_url", None) or getattr(im, "image_url", "")):
            continue
        if finish_id and getattr(im, "colour_finish_id", None) == finish_id:
            linked.append(im)
            continue
        label = _norm_colour(getattr(im, "colour_label", ""))
        if not label or not key:
            continue
        if label == key:
            exact.append(im)
        elif label in key or key in label:
            fuzzy.append(im)
    return linked or exact or fuzzy


def finish_image_urls(images, finish_id=None, name: str = "") -> list[str]:
    out: list[str] = []
    for im in pick_finish_images(images, finish_id, name):
        url = getattr(im, "display_url", None) or getattr(im, "image_url", "") or ""
        if url and url not in out:
            out.append(url)
    return out


def finish_options_for_product(project, product, package: str | None = None) -> list[dict]:
    """
    Per-finish (colour) options for a product with live price + inclusion state.
    Used by marketplace / selection UI so colour and finish reflect each other.
    Each option: { id, name, slug, swatch, state, unit_price, colour_lump_sum,
                   effective_state, variant_id, image_url }
    """
    from apps.projects.models import CatalogProductVariant, ColourFinish, CatalogProductImage

    pkg = package or project_package(project)
    if not pkg or not product:
        return []

    options: list[dict] = []
    seen: set[str] = set()
    try:  # one query for the whole product, not one per finish
        gallery = list(CatalogProductImage.objects.filter(product_id=product.id).order_by("sort_order", "id"))
    except Exception:
        gallery = []

    # Prefer explicit variants linked to ColourFinish
    variants = list(
        CatalogProductVariant.objects.filter(product_id=product.id, is_active=True)
        .select_related("colour_finish", "colour_finish__group")
        .order_by("sort_order", "id")
    )
    for v in variants:
        cf = v.colour_finish
        name = (cf.name if cf else (v.colour_label or "")).strip()
        if not name:
            continue
        key = name.lower()
        if key in seen:
            continue
        seen.add(key)
        resolved = resolve_model_price(product, pkg, colour_name=str(cf.id if cf else name), project=project)
        # Matching gallery photos for this colour (linked finish first, then label)
        img_urls = finish_image_urls(gallery, cf.id if cf else None, name)
        img_url = img_urls[0] if img_urls else ""
        options.append({
            "id": cf.id if cf else None,
            "name": name,
            "slug": (cf.slug if cf else key.replace(" ", "-")),
            "swatch": (cf.swatch if cf else "") or "",
            "state": resolved.get("state") or "unavailable",
            "effective_state": resolved.get("effective_state") or resolved.get("state"),
            "unit_price": resolved.get("unit_price"),
            "price_inc_gst": resolved.get("price_inc_gst") or resolved.get("unit_price"),
            "colour_lump_sum": resolved.get("colour_lump_sum"),
            "colour_state": resolved.get("colour_state"),
            "variant_id": resolved.get("variant_id") or v.id,
            "image_url": img_url,
            "image_urls": img_urls,
        })

    # Fallback: product.colour_options list when no variants
    if not options:
        raw = getattr(product, "colour_options", None) or []
        if isinstance(raw, str):
            raw = [x.strip() for x in raw.split(",") if x.strip()]
        for name in raw:
            name = str(name).strip()
            if not name or name.lower() in seen:
                continue
            seen.add(name.lower())
            resolved = resolve_model_price(product, pkg, colour_name=name, project=project)
            fb_urls = finish_image_urls(gallery, None, name)
            options.append({
                "id": None,
                "name": name,
                "slug": name.lower().replace(" ", "-"),
                "swatch": "",
                "state": resolved.get("state") or "unavailable",
                "effective_state": resolved.get("effective_state") or resolved.get("state"),
                "unit_price": resolved.get("unit_price"),
                "price_inc_gst": resolved.get("price_inc_gst") or resolved.get("unit_price"),
                "colour_lump_sum": resolved.get("colour_lump_sum"),
                "colour_state": resolved.get("colour_state"),
                "variant_id": resolved.get("variant_id"),
                "image_url": fb_urls[0] if fb_urls else "",
                "image_urls": fb_urls,
            })

    return options


def phase_pricing_mode(project, phase_key: str | None) -> str:
    return _memoised(
        ("pmode", getattr(project, "pk", None), phase_key),
        lambda: _phase_pricing_mode_uncached(project, phase_key),
    )


def _phase_pricing_mode_uncached(project, phase_key: str | None) -> str:
    """Return pricing_mode for a selection phase: 'none' | 'package_priced'.

    Looks up ProjectPhase on the project's workflow first, then falls back to
    PhaseDefinition on the active template. Unknown / missing => 'none' (safe).
    """
    if not phase_key:
        return "none"
    from apps.projects.phase_utils import normalize_phase
    canon = normalize_phase(phase_key) or phase_key
    # Project-level instance
    try:
        from apps.projects.models import ProjectWorkflow, ProjectPhase
        wf = ProjectWorkflow.objects.filter(project=project).first()
        if wf:
            pp = ProjectPhase.objects.filter(workflow=wf, key=canon).first()
            if pp is None:
                # try stage-key aliases
                from apps.projects.phase_utils import PHASE_TO_STAGE
                stage = PHASE_TO_STAGE.get(canon)
                if stage:
                    pp = ProjectPhase.objects.filter(workflow=wf, key=stage).first()
            if pp and getattr(pp, "pricing_mode", None):
                return pp.pricing_mode or "none"
    except Exception:
        pass
    # Template definition fallback
    try:
        from apps.projects.models import PhaseDefinition, WorkflowTemplate
        # brand-scoped or global template
        brand_id = getattr(project, "brand_id", None)
        qs = PhaseDefinition.objects.filter(key=canon)
        if brand_id:
            pd = qs.filter(template__brand_id=brand_id).first() or qs.filter(template__brand__isnull=True).first()
        else:
            pd = qs.first()
        if pd and getattr(pd, "pricing_mode", None):
            return pd.pricing_mode or "none"
    except Exception:
        pass
    # Hardcoded safe defaults: SOF (incl. former windows) non-priced; Internal package-priced
    if canon in ("sof", "windows", "sof_external", "window_selection"):
        return "none"
    if canon in ("internal", "product_selection", "harvey_norman"):
        return "package_priced"
    return "none"


def apply_resolved_price(item, resolved: dict, *, package_code: str | None = None, force_zero: bool = False) -> None:
    """Write resolver output onto a SelectionCategoryItem (mutates, does not save)."""
    if item.price_source == "manual":
        return  # the office set this price; never overwrite it
    state = (resolved or {}).get("state") or "unavailable"
    item.price_state = state
    item.price_source = (resolved or {}).get("source") or ""
    rid = (resolved or {}).get("rule_id")
    item.price_rule_id = int(rid) if rid is not None else None
    cv = (resolved or {}).get("contract_version")
    item.contract_version = int(cv) if cv is not None else None
    if package_code:
        item.package_code = package_code
    # force_zero marks an open phase (SOF): free unless the package says "upgrade"
    if force_zero and state != "upgrade":
        state = item.price_state = "included"
    if state in ("included", "unavailable"):
        item.unit_price = 0 if state == "included" else None
        item.unit_price_ex_gst = 0 if state == "included" else None
        item.unit_gst = 0 if state == "included" else None
    else:
        inc = resolved.get("unit_price_inc_gst")
        item.unit_price = inc if inc is not None else 0
        item.unit_price_ex_gst = resolved.get("ex_gst")
        item.unit_gst = resolved.get("gst")


@with_pricing_memo
def variation_breakdown(project, phase: str | None = None) -> dict[str, Any]:
    """Colour + model upgrade totals for package_priced phases only.

    Non-priced phases (pricing_mode=none, e.g. SOF / windows) never contribute
    charges. Prices are read from the line snapshot fields written at selection time.
    """
    from apps.projects.models import SelectionCategoryItem, ProjectColourSelection

    if active_contract(project) is None:
        return {
            "package": None,
            "colour_lines": [],
            "model_lines": [],
            "colour_total": 0,
            "model_total": 0,
            "total_incl_gst": 0,
            "locked": True,
            "message": "Available once your contract is signed.",
        }

    colour_lines = []
    colour_total = ZERO
    for pcs in ProjectColourSelection.objects.filter(project=project).select_related("colour_finish", "colour_group"):
        # Colour lump sums only apply when the group is used in a package_priced context;
        # if any linked selection phase is non-priced we still include confirmed colours
        # that were charged at confirm time (lump_sum_charged snapshot).
        lump = _money(getattr(pcs, "lump_sum_charged", None) or 0)
        if lump <= 0:
            continue
        if phase and _colour_phase(pcs.colour_group) != phase:
            continue
        colour_lines.append({
            "group": getattr(pcs.colour_group, "name", "") if pcs.colour_group_id else "",
            "colour": getattr(pcs.colour_finish, "name", "") if pcs.colour_finish_id else "",
            "lump_sum": float(lump),
            "status": "locked" if pcs.is_locked else "confirmed",
        })
        colour_total += lump

    from apps.projects.colour_rules import exception_charges
    for extra in exception_charges(project, phase):
        colour_lines.append(extra)
        colour_total += _money(extra["lump_sum"])

    model_lines = []
    model_total = ZERO
    for item in SelectionCategoryItem.objects.filter(project=project).select_related(
        "selection_category", "subcategory", "catalog_product"
    ):
        phase_key = getattr(item, "phase", None) or (
            item.selection_category.phase if item.selection_category_id else None
        )
        # Open phases (SOF) bill only package upgrades and office-set prices
        if (phase_pricing_mode(project, phase_key) != "package_priced"
                and item.price_state != "upgrade" and item.price_source != "manual"):
            continue
        if item.selection_status == "cancelled":
            continue
        if phase:
            from apps.projects.phase_utils import normalize_phase
            if (normalize_phase(phase_key) or phase_key) != phase:
                continue
        # Custom / quote lines count only once the office has priced them
        if item.is_custom_item and item.price_source != "manual":
            continue
        unit = _money(getattr(item, "unit_price", None) or 0)
        q = Decimal(str(getattr(item, "quantity", 1) or 1))
        line = _money(unit * q)
        model_lines.append({
            "id": item.id,
            "name": item.name,
            "location": getattr(item, "location", "") or "",
            "quantity": float(q),
            "unit": float(unit),
            "total": float(line),
            "phase": phase_key or "",
            "price_state": getattr(item, "price_state", "") or "",
            "is_approved": bool(getattr(item, "is_approved", False)),
        })
        model_total += line

    return {
        "package": project_package(project),
        "colour_lines": colour_lines,
        "model_lines": model_lines,
        "colour_total": float(colour_total),
        "model_total": float(model_total),
        "total_incl_gst": float(colour_total + model_total),
        "locked": False,
        "message": "",
    }


def _colour_phase(group) -> str:
    """Which selection phase a colour group is billed with."""
    from apps.projects.phase_utils import normalize_phase
    category = group.categories.order_by("id").first() if group else None
    return (normalize_phase(category.phase) if category else "") or "internal"


def confirmed_colour_for_product(project, product):
    """The client's confirmed ColourFinish for the colour group that covers this product's category."""
    from apps.projects.models import ProjectColourSelection

    cat_id = getattr(product, "selection_category_id", None)
    if not cat_id:
        return None
    pcs = (
        ProjectColourSelection.objects.filter(project=project, colour_group__categories__id=cat_id)
        .select_related("colour_finish")
        .first()
    )
    return pcs.colour_finish if pcs else None


def reprice_items_for_colour(project, finish) -> list[dict]:
    with pricing_memo():
        return _reprice_items_for_colour_impl(project, finish)


def _reprice_items_for_colour_impl(project, finish) -> list[dict]:
    """After a colour is confirmed for a group, re-resolve every catalogue line in that
    group's categories so each product's inclusion/price follows the matrix for that colour.
    Lines whose model is not offered in the chosen colour are flagged 'unavailable'
    (never silently deleted) so staff/client can swap them.
    """
    from apps.projects.models import CatalogProductVariant, SelectionCategoryItem

    cat_ids = list(finish.group.categories.values_list("id", flat=True))
    if not cat_ids:
        return []
    pkg_code = project_package(project) or ""
    out = []
    from apps.projects.colour_rules import exceptions_for, is_excepted
    exceptions = exceptions_for(project)
    items = SelectionCategoryItem.objects.filter(
        project=project, selection_category_id__in=cat_ids, catalog_product__isnull=False,
        is_custom_item=False,
    ).select_related("catalog_product", "selection_category")
    for item in items:
        if getattr(item, "is_approved", False):
            continue  # approved lines are locked; changes go through variations
        if item.price_source == "manual" and project.upgrade_requests.filter(line=item).exists():
            continue  # the office priced this request
        if is_excepted(item, exceptions):
            continue  # the office allowed a different finish here
        variant = CatalogProductVariant.objects.filter(
            product_id=item.catalog_product_id, colour_finish=finish, is_active=True
        ).first()
        item.colour_finish = finish
        item.colour = finish.name
        if variant is not None:
            item.catalog_variant = variant
        resolved = resolve_selection(project, product=item.catalog_product, variant=variant, colour=finish)
        phase_key = getattr(item, "phase", None) or (
            item.selection_category.phase if item.selection_category_id else None
        )
        force_zero = phase_pricing_mode(project, phase_key) != "package_priced"
        apply_resolved_price(item, resolved, package_code=pkg_code, force_zero=force_zero)
        item.save()
        out.append({"id": item.id, "name": item.name, "state": resolved["state"],
                    "effective_state": resolved.get("effective_state")})
    return out


def _group_clusters(group_ids):
    """Connected components of ColourGroups joined by linked_groups (share ONE charge)."""
    from apps.projects.models import ColourGroup

    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for g in ColourGroup.objects.filter(id__in=group_ids).prefetch_related("linked_groups"):
        find(g.id)
        for other in g.linked_groups.all():
            parent[find(g.id)] = find(other.id)
    return {gid: find(gid) for gid in group_ids}


def _apply_linked_groups(project, finish) -> list[str]:
    """Matching finishes: picking a colour in one group sets the same finish (same slug)
    in every linked group where it is available and not locked to a different colour."""
    from apps.projects.models import ColourFinish, ProjectColourSelection

    applied = []
    for other in finish.group.linked_groups.filter(is_active=True):
        match = ColourFinish.objects.filter(group=other, slug=finish.slug, is_active=True).first()
        if match is None or colour_phase_block(project, other):
            continue
        res = resolve_selection(project, colour=match)
        if res["state"] == "unavailable":
            continue
        cur = ProjectColourSelection.objects.filter(project=project, colour_group=other).first()
        if cur is not None and cur.colour_finish_id != match.id and (
                cur.is_locked or colour_under_review(project, other)):
            continue
        ProjectColourSelection.objects.update_or_create(
            project=project, colour_group=other,
            defaults={
                "colour_finish": match,
                "package_tier": project_package(project) or "",
                "lump_sum_charged": _money(res["unit_price_inc_gst"] or 0),
                "acknowledged_at": timezone.now(),
            },
        )
        applied.append(other.name)
    return applied


def _recompute_shared_lump_sums(project) -> None:
    with pricing_memo():
        return _recompute_lump_sums_impl(project)


def _recompute_lump_sums_impl(project) -> None:
    """One lump sum per (linked-group cluster, finish). The lowest group id pays; the other
    groups sharing that finish are charged $0 (no duplicate colour charges)."""
    from apps.projects.models import ProjectColourSelection

    sels = list(
        ProjectColourSelection.objects.filter(project=project)
        .select_related("colour_finish", "colour_group").order_by("colour_group_id")
    )
    clusters = _group_clusters([x.colour_group_id for x in sels])
    seen = set()
    for pcs in sorted(sels, key=lambda x: not (x.is_locked and x.lump_sum_charged > 0)):
        key = (clusters[pcs.colour_group_id], pcs.colour_finish.slug)
        res = resolve_selection(project, colour=pcs.colour_finish)
        full = _money(res["unit_price_inc_gst"] or 0) if res["state"] != "unavailable" else ZERO
        want = ZERO if key in seen else full
        seen.add(key)
        if pcs.is_locked:
            continue  # approved charges never change silently
        if _money(pcs.lump_sum_charged) != want:
            pcs.lump_sum_charged = want
            pcs.save(update_fields=["lump_sum_charged", "updated_at"])


def _product_thumb(p) -> str:
    try:
        if p.image:
            return p.image.url
    except Exception:
        pass
    return getattr(p, "image_url", "") or ""


def colour_preview(project, finish) -> dict:
    """What choosing this colour means for every internal product it governs (client-safe:
    only the client's own package state/prices). Products that exist in other finishes only
    are reported as not offered in this finish."""
    from django.db.models import Q
    from apps.projects.models import CatalogProduct, ProjectColourSelection

    res = resolve_selection(project, colour=finish)
    cat_ids = list(finish.group.categories.values_list("id", flat=True))
    products = (
        CatalogProduct.objects.filter(is_active=True)
        .filter(Q(selection_category_id__in=cat_ids) | Q(subcategory_id__in=cat_ids))
        .select_related("selection_category", "subcategory")
        .prefetch_related("variants")
        .order_by("name")
    )
    try:
        from apps.projects.client_views import _products_for_project
        products = _products_for_project(products, project)
    except Exception:
        pass
    already_shared = False
    linked_ids = list(finish.group.linked_groups.values_list("id", flat=True))
    if linked_ids and res["state"] == "upgrade":
        already_shared = ProjectColourSelection.objects.filter(
            project=project, colour_group_id__in=linked_ids,
            colour_finish__slug=finish.slug, lump_sum_charged__gt=0,
        ).exists()
    rows = []
    totals = {"included": 0, "upgrade": 0, "unavailable": 0}
    for p in products:
        variants = [v for v in p.variants.all() if v.is_active]
        coloured = [v for v in variants if v.colour_finish_id]
        if coloured and not any(v.colour_finish_id == finish.id for v in coloured):
            model_state, price, msg = "unavailable", None, "Not offered in this finish"
        else:
            r = resolve_model_price(p, None, colour_name=str(finish.id), project=project)
            model_state, price, msg = r["state"], r["price_inc_gst"], r.get("message", "")
        rows.append({
            "id": p.id,
            "name": p.name,
            "sku": getattr(p, "sku", "") or "",
            "image": _product_thumb(p),
            "category": p.subcategory.label if p.subcategory_id else (
                p.selection_category.label if p.selection_category_id else ""),
            "phase": p.phase,
            "state": model_state,
            "model_price": price if model_state != "unavailable" else None,
            "message": msg,
        })
        totals["unavailable" if model_state == "unavailable" else (
            "upgrade" if (price or 0) > 0 else "included")] += 1
    return {
        "colour": {"id": finish.id, "name": finish.name, "swatch": finish.swatch, "group": finish.group.name,
                   "state": res["state"]},
        "lump_sum": 0.0 if already_shared else float(res["unit_price_inc_gst"] or 0),
        "lump_sum_shared": already_shared,
        "package": project_package(project),
        "products": rows,
        "totals": totals,
    }


def colour_under_review(project, group) -> bool:
    """True once the office or client is reviewing prices that include this group's colour."""
    from apps.projects.models import SelectionPhaseRun
    return SelectionPhaseRun.objects.filter(
        project=project, phase=_colour_phase(group),
        status__in=("submitted", "awaiting_signature")).exists()


def colour_phase_block(project, group) -> str:
    """Why this group's colour cannot be chosen yet ('' when its phase is open)."""
    from apps.projects.workflow import phase_access_for_project
    phase = _colour_phase(group)
    row = next((r for r in phase_access_for_project(project) if r["phase"] == phase), None)
    return (row["reason"] or "Not open yet") if row and row["state"] == "locked" else ""


def confirm_colour(project, colour_finish_id: int, actor=None) -> dict:
    from apps.projects.models import ColourFinish, ProjectColourSelection

    if active_contract(project) is None:
        raise ValueError("Available once your contract is signed.")
    try:
        finish = ColourFinish.objects.select_related("group").get(pk=colour_finish_id, is_active=True)
    except ColourFinish.DoesNotExist:
        raise ValueError("Colour not found.")
    blocked = colour_phase_block(project, finish.group)
    if blocked:
        raise ValueError(blocked)
    resolved = resolve_selection(project, colour=finish)
    if resolved["state"] == "unavailable":
        raise ValueError(resolved.get("message") or "Not part of your package.")
    existing = ProjectColourSelection.objects.filter(project=project, colour_group=finish.group).first()
    if existing is not None and existing.is_locked and existing.colour_finish_id != finish.id:
        raise ValueError("This colour is locked. Changing it now needs a formal variation.")
    if (existing is None or existing.colour_finish_id != finish.id) and colour_under_review(project, finish.group):
        raise ValueError("Your selections are being reviewed. Ask our office to send them back before changing colour.")
    lump = _money(resolved["unit_price_inc_gst"] or 0)
    pcs, created = ProjectColourSelection.objects.update_or_create(
        project=project,
        colour_group=finish.group,
        defaults={
            "colour_finish": finish,
            "package_tier": project_package(project) or "",
            "lump_sum_charged": lump,
            "acknowledged_at": timezone.now(),
        },
    )
    linked = _apply_linked_groups(project, finish)
    _recompute_shared_lump_sums(project)
    pcs.refresh_from_db()
    lump = _money(pcs.lump_sum_charged)
    repriced = reprice_items_for_colour(project, finish)
    return {
        "id": pcs.id,
        "colour": finish.name,
        "group": finish.group.name,
        "lump_sum": float(lump),
        "state": resolved["state"],
        "package": project_package(project),
        "created": created,
        "repriced_items": repriced,
        "shared_with_groups": linked,
        "charged_once": lump == 0 and resolved["state"] == "upgrade",
    }


def project_confirmed_colours(project) -> list[dict]:
    from apps.projects.models import ProjectColourSelection
    out = []
    for pcs in ProjectColourSelection.objects.filter(project=project).select_related("colour_finish", "colour_group"):
        out.append({
            "id": pcs.id,
            "group_id": pcs.colour_group_id,
            "group_key": pcs.colour_group.key if pcs.colour_group_id else "",
            "group_name": pcs.colour_group.name if pcs.colour_group_id else "",
            "colour_id": pcs.colour_finish_id,
            "finish_id": pcs.colour_finish_id,
            "colour_name": pcs.colour_finish.name if pcs.colour_finish_id else "",
            "lump_sum": float(getattr(pcs, "lump_sum_charged", 0) or 0),
            "status": "locked" if pcs.is_locked else "confirmed",
        })
    return out


def generate_invoice_from_variation(project, *, actor=None, stage_key: str = "", force: bool = False,
                                    issue: bool = True):
    """Create (and by default issue) the upgrade invoice for a project's current variation."""
    from apps.projects.invoicing import create_invoice_from_breakdown

    if gst_rate(project) is None and not force:
        raise ValueError("GST rate must be set (company Settings or this project contract override) before generating invoices.")
    from apps.projects.phase_utils import STAGE_TO_PHASE
    from apps.projects.models import ProjectInvoiceLine
    breakdown = variation_breakdown(project, STAGE_TO_PHASE.get(stage_key, stage_key) or None)
    if breakdown.get("locked"):
        raise ValueError(breakdown.get("message") or "Contract required.")
    # A colour charge is one-off: never bill it on a second invoice
    billed = set(ProjectInvoiceLine.objects.filter(invoice__project=project, line_type="colour")
                 .exclude(invoice__status="void").values_list("description", flat=True))
    from apps.projects.colour_change import settled_descriptions
    billed |= settled_descriptions(project)
    keep = [c for c in breakdown["colour_lines"] if f"Colour: {c['colour']} ({c['group']})" not in billed]
    breakdown["colour_lines"] = keep
    breakdown["colour_total"] = sum(c["lump_sum"] for c in keep)
    # Every approved line is listed (never drafts); included ones show at $0
    from apps.projects.invoicing import billed_item_ids
    billed_items = billed_item_ids(project)
    charges = {m["id"]: m for m in breakdown["model_lines"]
               if m["is_approved"] and m["total"] > 0 and m["id"] not in billed_items}
    if stage_key:
        from apps.projects.invoicing import _phase_lines
        lines = []
        for item in _phase_lines(project, stage_key).filter(is_approved=True).exclude(
                pk__in=billed_items).order_by("sort_order", "id"):
            charge = charges.get(item.id)
            label = ", ".join(x for x in (item.name, item.colour or item.finish) if x)
            lines.append({
                "id": item.id, "name": f"{label[:240]} ({'Upgrade' if charge else 'Included'})",
                "location": item.location or "", "quantity": float(item.quantity or 1),
                "unit": charge["unit"] if charge else 0, "total": charge["total"] if charge else 0,
            })
        breakdown["model_lines"] = lines
    else:
        breakdown["model_lines"] = list(charges.values())
    breakdown["model_total"] = float(sum(_money(m["total"]) for m in breakdown["model_lines"]))
    breakdown["total_incl_gst"] = breakdown["colour_total"] + breakdown["model_total"]
    return create_invoice_from_breakdown(project, breakdown, actor=actor, stage_key=stage_key, issue=issue)


def project_payment_snapshot(project, for_client: bool = False) -> dict:
    from apps.projects.invoicing import payment_snapshot
    snap = payment_snapshot(project, for_client=for_client)
    snap["package"] = project_package(project)
    return snap


def pricing_coverage_report() -> dict:
    """Which active products / variants / colours have NO matrix row, per package.

    Constant number of queries (one per target type + one for all availability rows),
    instead of re-scanning the catalogue once per package.
    """
    from collections import defaultdict
    from apps.projects.models import (
        InclusionPackage, PackageAvailability, CatalogProduct, CatalogProductVariant, ColourFinish,
    )
    packages = list(InclusionPackage.objects.filter(is_active=True))
    report = {"packages": [], "gaps": []}
    if not packages:
        return report

    existing: dict[int, set] = defaultdict(set)
    for pkg_id, ttype, tid in PackageAvailability.objects.filter(
        package__in=packages
    ).values_list("package_id", "target_type", "target_id"):
        existing[pkg_id].add((ttype, tid))

    products = list(CatalogProduct.objects.filter(is_active=True).values_list("id", "name"))
    variants = list(CatalogProductVariant.objects.filter(is_active=True).values_list("id", "product_id"))
    colours = list(ColourFinish.objects.filter(is_active=True).values_list("id", "name"))

    for pkg in packages:
        have = existing[pkg.id]
        gaps = []
        for pid, name in products:
            if ("product", pid) not in have:
                gaps.append({"type": "product", "id": pid, "name": name})
        for vid, product_id in variants:
            if ("variant", vid) not in have:
                gaps.append({"type": "variant", "id": vid, "name": f"variant:{vid}", "product_id": product_id})
        for cid, name in colours:
            if ("colour", cid) not in have:
                gaps.append({"type": "colour", "id": cid, "name": name})
        report["packages"].append({"id": pkg.id, "code": pkg.code, "name": pkg.name, "gap_count": len(gaps)})
        report["gaps"].extend([{**g, "package": pkg.code} for g in gaps])
    return report


# ---------------------------------------------------------------------------
# Product access follows the contract package (no manual per-project assignment)
# ---------------------------------------------------------------------------
def sync_package_products(project, package) -> int:
    """Give ``project`` access to every active product its package offers (included or
    upgrade). Additive only - never removes an assignment. Returns products newly added."""
    from django.db.models import Q
    from apps.projects.models import CatalogProduct, CatalogProductVariant, PackageAvailability

    rows = PackageAvailability.objects.filter(package=package, state__in=["included", "upgrade"])
    pids = set(rows.filter(target_type="product").values_list("target_id", flat=True))
    vids = list(rows.filter(target_type="variant").values_list("target_id", flat=True))
    if vids:
        pids |= set(CatalogProductVariant.objects.filter(id__in=vids).values_list("product_id", flat=True))
    new = list(
        CatalogProduct.objects.filter(id__in=pids, is_active=True)
        .filter(Q(brand_id=project.brand_id) | Q(brand__isnull=True))
        .exclude(projects=project)
        .values_list("id", flat=True)
    )
    through = CatalogProduct.projects.through
    through.objects.bulk_create(
        [through(catalogproduct_id=pid, reyproproject_id=project.id) for pid in new], ignore_conflicts=True
    )
    return len(new)


def sync_product_access(product_ids) -> int:
    """After a product/variant is created or its matrix cells change: open it up to every
    project whose ACTIVE contract package offers it. Returns assignments added."""
    from django.db.models import Q
    from apps.projects.models import (
        CatalogProduct, CatalogProductVariant, PackageAvailability, ProjectContract,
    )

    ids = set(int(i) for i in product_ids or [])
    if not ids:
        return 0
    added = 0
    through = CatalogProduct.projects.through
    products = {p.id: p for p in CatalogProduct.objects.filter(id__in=ids, is_active=True)}
    variant_owner = dict(
        CatalogProductVariant.objects.filter(product_id__in=ids).values_list("id", "product_id")
    )
    offers: dict[int, set[int]] = {}  # package_id -> product ids it offers
    for pa in PackageAvailability.objects.filter(state__in=["included", "upgrade"]).filter(
        Q(target_type="product", target_id__in=ids)
        | Q(target_type="variant", target_id__in=list(variant_owner))
    ):
        pid = pa.target_id if pa.target_type == "product" else variant_owner.get(pa.target_id)
        if pid in products:
            offers.setdefault(pa.package_id, set()).add(pid)
    for contract in ProjectContract.objects.filter(
        status="active", inclusion_package_id__in=list(offers)
    ).select_related("project"):
        project = contract.project
        for pid in offers.get(contract.inclusion_package_id, ()):
            prod = products[pid]
            if prod.brand_id and prod.brand_id != project.brand_id:
                continue
            _, created = through.objects.get_or_create(catalogproduct_id=pid, reyproproject_id=project.id)
            added += 1 if created else 0
    return added
