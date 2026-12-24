"""
Bulk (constant-query) pricing for catalogue listings.

WHY THIS EXISTS
---------------
`pricing.resolve_selection` / `resolve_model_price` / `finish_options_for_product`
are correct but each call re-queries the contract, GST rate, exceptions,
package-availability rows, variants and images. A catalogue page with 60 products
and ~4 colours each used to fire ~1,000+ queries.

`PriceContext` loads everything ONCE per request (about 7 queries total, no matter
how many products) and then resolves prices purely in memory, with exactly the same
rules as `pricing.py`:

    exception (latest, most specific)  >  PackageAvailability row  >  UNAVAILABLE
    model price = variant row, else product row
    colour is gated + reported as a one-off lump sum (never added to unit price)
    effective_state = "upgrade" if model OR colour is an upgrade

The single-item resolvers in pricing.py stay the source of truth for cart / invoice
writes. This module is for READ-heavy listings only.
"""
from __future__ import annotations

from collections import defaultdict
from decimal import Decimal
from typing import Any

from apps.projects.pricing import ZERO, _money, _unavailable, finish_image_urls, split_gst


class PriceContext:
    def __init__(self, project):
        from apps.projects.models import (
            ColourFinish,
            PackageAvailability,
            ProjectColourSelection,
            ProjectContract,
            ProjectContractException,
            SystemSetting,
        )

        self.project = project
        self.contract = (
            ProjectContract.objects.filter(project=project, status="active")
            .select_related("inclusion_package")
            .first()
        )
        self.package = self.contract.inclusion_package if self.contract else None
        self.package_code = self.package.code if self.package else None

        # ---- GST rate (contract override -> company setting) ----
        self.rate: Decimal | None = None
        if self.contract is not None:
            override = getattr(self.contract, "gst_rate_override", None)
            if override is not None:
                self.rate = Decimal(str(override))
            else:
                raw = SystemSetting.get("gst_rate")
                self.rate = Decimal(str(raw)) if raw is not None else None

        self._exc: dict[tuple[str, int], Any] = {}
        self._avail: dict[tuple[str, int], Any] = {}
        self._colours_by_id: dict[int, Any] = {}
        self._colours_by_slug: dict[str, Any] = {}
        self._colours_by_name: dict[str, Any] = {}
        self._variants: dict[int, list] = {}
        self._images: dict[int, list] = {}
        self._confirmed: dict[int, Any] = {}

        if self.contract is None:
            return

        # exceptions: highest id wins (same as .order_by("-id").first())
        for e in ProjectContractException.objects.filter(contract=self.contract).order_by("id"):
            self._exc[(e.target_type, e.target_id)] = e

        for r in PackageAvailability.objects.filter(package=self.package):
            self._avail[(r.target_type, r.target_id)] = r

        for c in ColourFinish.objects.filter(is_active=True):  # Meta ordering == .first() ordering
            self._colours_by_id[c.id] = c
            self._colours_by_slug.setdefault((c.slug or "").lower(), c)
            self._colours_by_name.setdefault((c.name or "").lower(), c)

        for s in (
            ProjectColourSelection.objects.filter(project=project)
            .select_related("colour_finish")
            .prefetch_related("colour_group__categories")
        ):
            if s.colour_group_id is None:
                continue
            for cat in s.colour_group.categories.all():
                self._confirmed.setdefault(cat.id, s.colour_finish)

    # ------------------------------------------------------------------ preload
    @property
    def active(self) -> bool:
        return self.contract is not None

    def preload(self, products) -> "PriceContext":
        """Load variants + gallery images for all products in 2 queries."""
        from apps.projects.models import CatalogProductImage, CatalogProductVariant

        ids = [p.id for p in products]
        if not ids:
            return self
        for pid in ids:
            self._variants.setdefault(pid, [])
            self._images.setdefault(pid, [])
        for v in CatalogProductVariant.objects.filter(product_id__in=ids).select_related("colour_finish__group"):
            self._variants[v.product_id].append(v)  # Meta ordering preserved
        for im in CatalogProductImage.objects.filter(product_id__in=ids).order_by("sort_order", "id"):
            self._images[im.product_id].append(im)
        return self

    def _variants_for(self, pid: int) -> list:
        if pid not in self._variants:
            self.preload([type("P", (), {"id": pid})()])
        return self._variants[pid]

    def _images_for(self, pid: int) -> list:
        if pid not in self._images:
            self.preload([type("P", (), {"id": pid})()])
        return self._images[pid]

    # ------------------------------------------------------------------ lookups
    def _lookup(self, ttype: str, tid: int):
        exc = self._exc.get((ttype, tid))
        if exc and exc.override:
            if exc.override == "unavailable":
                return {"state": "unavailable", "price": None, "source": "exception", "rule_id": exc.id,
                        "message": "Not part of your package (contract exception)."}
            price = _money(exc.custom_price_inc_gst or 0) if exc.override == "upgrade" else ZERO
            return {"state": "included" if exc.override == "included" else "upgrade", "price": price,
                    "source": "exception", "rule_id": exc.id, "message": ""}
        row = self._avail.get((ttype, tid))
        if row:
            if row.state == "unavailable":
                return {"state": "unavailable", "price": None, "source": "package_availability",
                        "rule_id": row.id, "message": "Not part of your package."}
            price = _money(row.upgrade_price_inc_gst or 0) if row.state == "upgrade" else ZERO
            return {"state": row.state, "price": price, "source": "package_availability",
                    "rule_id": row.id, "message": ""}
        return None

    def confirmed_colour(self, product):
        cat_id = getattr(product, "selection_category_id", None)
        return self._confirmed.get(cat_id) if cat_id else None

    # ------------------------------------------------------------------ resolver
    def resolve(self, product_id: int | None = None, variant=None, colour=None) -> dict[str, Any]:
        """In-memory twin of pricing.resolve_selection."""
        contract = self.contract
        if contract is None:
            return _unavailable(contract, "Available once your contract is signed.")
        rate, version = self.rate, contract.version

        if variant is None and product_id is not None and colour is not None:
            for v in self._variants_for(product_id):
                if v.is_active and v.colour_finish_id == colour.pk:
                    variant = v
                    break
        if colour is None and variant is not None and getattr(variant, "colour_finish_id", None):
            colour = variant.colour_finish

        colour_res = None
        if colour is not None:
            cands = [("colour", int(colour.pk))]
            if getattr(colour, "group_id", None):
                cands.append(("colour_group", int(colour.group_id)))
            for ttype, tid in cands:
                colour_res = self._lookup(ttype, tid)
                if colour_res:
                    break
            if colour_res is None:  # not set: follows the product, no colour charge
                colour_res = {"state": "included", "price": ZERO, "source": "default",
                              "rule_id": None, "message": ""}

        if product_id is None and variant is None:  # colour-only
            if colour_res is None:
                return _unavailable(contract, "Not part of your package.")
            if colour_res["state"] == "unavailable":
                return _unavailable(contract, colour_res["message"], colour_res["source"],
                                    colour_res["rule_id"], colour_state="unavailable")
            parts = split_gst(colour_res["price"], rate)
            return {
                "state": colour_res["state"], "unit_price_inc_gst": float(parts["inc_gst"]),
                "ex_gst": float(parts["ex_gst"]), "gst": float(parts["gst"]),
                "source": colour_res["source"], "rule_id": colour_res["rule_id"],
                "contract_version": version, "message": "",
                "effective_state": colour_res["state"], "colour_state": colour_res["state"],
                "colour_lump_sum": float(parts["inc_gst"]),
            }

        model_res = None
        if variant is not None:
            model_res = self._lookup("variant", int(variant.pk))
        if model_res is None and product_id is not None:
            model_res = self._lookup("product", int(product_id))
        cstate = colour_res["state"] if colour_res else None
        if model_res is None:
            return _unavailable(contract, "Not part of your package.", colour_state=cstate)
        if model_res["state"] == "unavailable":
            return _unavailable(contract, model_res["message"], model_res["source"],
                                model_res["rule_id"], colour_state=cstate)
        if colour_res is not None and colour_res["state"] == "unavailable":
            return _unavailable(contract, colour_res["message"] or "This colour is not part of your package.",
                                colour_res["source"], colour_res["rule_id"], colour_state="unavailable")

        parts = split_gst(model_res["price"], rate)
        colour_lump = float(split_gst(colour_res["price"], rate)["inc_gst"]) if colour_res is not None else None
        effective = "upgrade" if "upgrade" in (model_res["state"], cstate or "") else "included"
        return {
            "state": model_res["state"], "unit_price_inc_gst": float(parts["inc_gst"]),
            "ex_gst": float(parts["ex_gst"]), "gst": float(parts["gst"]),
            "source": model_res["source"], "rule_id": model_res["rule_id"],
            "contract_version": version, "message": "", "effective_state": effective,
            "colour_state": cstate, "colour_lump_sum": colour_lump,
            "variant_id": getattr(variant, "pk", None),
        }

    def match_colour(self, product_id: int, colour_name: str | None):
        """Find the catalogue (variant, ColourFinish) for a colour given by id, slug or name."""
        variant = None
        colour = None
        if not colour_name:
            return variant, colour
        cn = str(colour_name).strip().lower()
        for v in self._variants_for(product_id):  # includes inactive, like product.variants.all()
            label = (v.colour_finish.name if v.colour_finish_id else (v.colour_label or "")).lower()
            if label == cn or (v.colour_finish_id and v.colour_finish.slug == cn):
                return v, v.colour_finish
        if cn.isdigit():
            colour = self._colours_by_id.get(int(cn))
        if colour is None:
            colour = self._colours_by_slug.get(cn) or self._colours_by_name.get(cn)
        return variant, colour

    def resolve_model_price(self, product, colour_name: str | None = None) -> dict:
        """In-memory twin of pricing.resolve_model_price."""
        variant, colour = self.match_colour(product.id, colour_name)
        r = self.resolve(product.id, variant=variant, colour=colour)
        return {
            "status": r["state"], "state": r["state"],
            "effective_state": r.get("effective_state") or r["state"],
            "colour_state": r.get("colour_state"), "colour_lump_sum": r.get("colour_lump_sum"),
            "unit_price": r["unit_price_inc_gst"], "price_inc_gst": r["unit_price_inc_gst"],
            "variant_id": r.get("variant_id") or getattr(variant, "id", None),
            "source": r["source"], "message": r.get("message", ""),
        }

    # ------------------------------------------------------------------ finishes
    def finish_options(self, product) -> list[dict]:
        """In-memory twin of pricing.finish_options_for_product.

        These are the catalogue's real colour/finish rows (ColourFinish via variants),
        each with its live price, inclusion state and matching photo. UIs must offer
        exactly these - never free text.
        """
        if self.contract is None:
            return []
        options: list[dict] = []
        seen: set[str] = set()
        images = self._images_for(product.id)

        def img_for(cf, name: str) -> list[str]:
            # photo linked to this ColourFinish first, then exact label, then "Oak" ~ "Natural Oak"
            return finish_image_urls(images, cf.id if cf else None, name)

        def option(cf, name, key, resolved, vid, urls):
            return {
                "id": cf.id if cf else None,
                "name": name,
                "slug": cf.slug if cf else key.replace(" ", "-"),
                "swatch": (cf.swatch if cf else "") or "",
                "group": (cf.group.name if cf and cf.group_id else ""),
                "state": resolved.get("state") or "unavailable",
                "effective_state": resolved.get("effective_state") or resolved.get("state"),
                "unit_price": resolved.get("unit_price"),
                "price_inc_gst": resolved.get("price_inc_gst") or resolved.get("unit_price"),
                "colour_lump_sum": resolved.get("colour_lump_sum"),
                "colour_state": resolved.get("colour_state"),
                "variant_id": resolved.get("variant_id") or vid,
                "image_url": urls[0] if urls else "",
                "image_urls": urls,
            }

        active = sorted((v for v in self._variants_for(product.id) if v.is_active),
                        key=lambda v: (v.sort_order, v.id))
        for v in active:
            cf = v.colour_finish
            name = (cf.name if cf else (v.colour_label or "")).strip()
            if not name:
                continue
            key = name.lower()
            if key in seen:
                continue
            seen.add(key)
            resolved = self.resolve_model_price(product, colour_name=str(cf.id if cf else name))
            options.append(option(cf, name, key, resolved, v.id, img_for(cf, name)))

        if not options:  # legacy fallback: product.colour_options text
            raw = getattr(product, "colour_options", None) or []
            if isinstance(raw, str):
                raw = [x.strip() for x in raw.split(",") if x.strip()]
            for name in raw:
                name = str(name).strip()
                if not name or name.lower() in seen:
                    continue
                seen.add(name.lower())
                options.append(option(None, name, name.lower(), self.resolve_model_price(product, colour_name=name), None,
                                      img_for(None, name)))
        return options

    def catalogue_finishes(self, product) -> list[dict]:
        """
        Finish options WITHOUT a contract (unpriced phases such as SOF).

        Same shape as `finish_options` - real ColourFinish rows via variants, each with its
        matching photo(s) - but no package lookup, so it works before any contract is active.
        Callers mark every option included/free (`_all_included`).
        """
        options: list[dict] = []
        seen: set[str] = set()
        images = self._images_for(product.id)

        def build(cf, name, vid):
            urls = finish_image_urls(images, cf.id if cf else None, name)
            return {
                "id": cf.id if cf else None,
                "name": name,
                "slug": cf.slug if cf else name.lower().replace(" ", "-"),
                "swatch": (cf.swatch if cf else "") or "",
                "group": (cf.group.name if cf and cf.group_id else ""),
                "state": "included", "effective_state": "included",
                "unit_price": 0.0, "price_inc_gst": 0.0,
                "colour_lump_sum": 0.0, "colour_state": "included",
                "variant_id": vid,
                "image_url": urls[0] if urls else "",
                "image_urls": urls,
            }

        active = sorted((v for v in self._variants_for(product.id) if v.is_active),
                        key=lambda v: (v.sort_order, v.id))
        for v in active:
            cf = v.colour_finish
            name = (cf.name if cf else (v.colour_label or "")).strip()
            if not name or name.lower() in seen:
                continue
            seen.add(name.lower())
            options.append(build(cf, name, v.id))

        if not options:  # legacy fallback: product.colour_options text
            raw = getattr(product, "colour_options", None) or []
            if isinstance(raw, str):
                raw = [x.strip() for x in raw.split(",") if x.strip()]
            for name in raw:
                name = str(name).strip()
                if not name or name.lower() in seen:
                    continue
                seen.add(name.lower())
                options.append(build(None, name, None))
        return options


# ---------------------------------------------------------------------- listing helper
def _product_phase(prod, fallback: str | None) -> str:
    from apps.projects.phase_utils import normalize_phase

    raw = getattr(prod, "phase", "") or ""
    if not raw and getattr(prod, "selection_category_id", None):  # only touch the relation when needed
        raw = getattr(prod.selection_category, "phase", "") or ""
    return normalize_phase(raw or fallback or "") or (raw or fallback or "")


def _all_included(options: list[dict]) -> list[dict]:
    """SOF rule: every colour / finish / product is included - no gating, no charge."""
    out = []
    for o in options:
        o = dict(o)
        o.update({
            "state": "included", "effective_state": "included", "colour_state": "included",
            "unit_price": 0.0, "price_inc_gst": 0.0, "colour_lump_sum": 0.0,
        })
        out.append(o)
    return out


def annotate_catalog_rows(project, products, rows, colour: str | None = None, phase: str | None = None) -> bool:
    """Attach package-aware price / state / finish_options to serialized product rows.

    * Non-priced phases (SOF): everything is INCLUDED and free - the package matrix is not applied,
      so no product, colour or finish is ever hidden or locked there.
    * Priced phases (Internal): included / upgrade / unavailable per product AND colour from the
      active contract's package matrix (with contract exceptions).

    `products` and `rows` must be parallel lists. Returns False when the project has no active
    contract (priced marketplace locked) - caller decides how to respond. Constant queries.
    """
    from apps.projects.pricing import phase_pricing_mode

    ctx = PriceContext(project)
    mode_cache: dict[str, str] = {}

    def priced(ph: str) -> bool:
        if ph not in mode_cache:
            mode_cache[ph] = phase_pricing_mode(project, ph)
        return mode_cache[ph] == "package_priced"

    phases = [_product_phase(p, phase) for p in products]
    if not ctx.active and (not products or all(priced(ph) for ph in phases)):
        return False  # priced marketplace stays locked until a contract is active (SOF-only lists still serve)
    ctx.preload(products)  # variants + photos are needed for finish photos even before a contract exists
    pkg = ctx.package_code
    for row, prod, ph in zip(rows, products, phases):
        if not priced(ph) or not ctx.active:
            # ---- SOF / non-priced: all included, nothing gated ----
            row.update({
                "state": "included", "badge": "included", "effective_state": "included",
                "colour_state": "included", "colour_lump_sum": 0.0, "confirmed_colour": None,
                "price_inc_gst": 0.0, "unit_price": 0.0, "package_tier": pkg, "inclusion": "included",
                "is_upgrade": False, "is_available": True,
            })
            try:
                raw_opts = ctx.finish_options(prod) if ctx.active else ctx.catalogue_finishes(prod)
                opts = _all_included(raw_opts)
            except Exception:
                opts = []
            if ctx.active:  # open phase: every finish stays selectable, upgrades show their price
                for option in opts:
                    found = ctx.resolve_model_price(prod, colour_name=str(option["id"] or option["name"]))
                    if found.get("effective_state") == "upgrade":
                        price = found.get("unit_price") if found.get("state") == "upgrade" else 0.0
                        option.update({"state": "upgrade", "effective_state": "upgrade",
                                       "colour_state": found.get("colour_state"),
                                       "unit_price": price, "price_inc_gst": price,
                                       "colour_lump_sum": found.get("colour_lump_sum") or 0.0})
            row["finish_options"] = opts
            if opts:
                row["colour_options"] = [f["name"] for f in opts]
            if ctx.active:  # SOF upgrade beyond the inclusion package
                found = ctx.resolve_model_price(prod, colour_name=colour)
                if (found.get("state") or found.get("status")) == "upgrade":
                    price = found.get("unit_price")
                    row.update({"state": "upgrade", "badge": "upgrade", "effective_state": "upgrade",
                                "inclusion": "upgrade", "is_upgrade": True,
                                "unit_price": price, "price_inc_gst": price})
            continue

        confirmed = ctx.confirmed_colour(prod)
        colour_arg = colour or (str(confirmed.id) if confirmed is not None else None)
        resolved = ctx.resolve_model_price(prod, colour_name=colour_arg)
        state = resolved.get("state") or resolved.get("status") or "unavailable"
        row["confirmed_colour"] = (
            {"id": confirmed.id, "name": confirmed.name, "swatch": confirmed.swatch or ""} if confirmed else None
        )
        row["effective_state"] = (resolved.get("effective_state") or state) if state != "unavailable" else state
        row["colour_state"] = resolved.get("colour_state")
        row["colour_lump_sum"] = resolved.get("colour_lump_sum")
        row["state"] = state
        row["badge"] = state
        row["price_inc_gst"] = resolved.get("price_inc_gst") or resolved.get("unit_price")
        row["package_tier"] = pkg  # compatibility aliases
        row["inclusion"] = state
        row["is_upgrade"] = state == "upgrade"
        if resolved.get("unit_price") is not None:
            row["unit_price"] = resolved["unit_price"]
        if resolved.get("variant_id"):
            row["variant_id"] = resolved["variant_id"]
        if state == "unavailable":
            row["is_available"] = False
            row["unit_price"] = None
            row["price_inc_gst"] = None
        try:
            opts = ctx.finish_options(prod)
        except Exception:
            opts = []
        row["finish_options"] = opts
        if opts:
            # Colour list always mirrors the catalogue's real finishes (exact names)
            row["colour_options"] = [f["name"] for f in opts]
    return True
    
