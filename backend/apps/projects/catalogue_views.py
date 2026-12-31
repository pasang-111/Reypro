"""
M4 Catalogue portal APIs: price-matrix grid, bulk availability, CSV template/import dry-run,
costing panel (admin-only), preview-as-package.
"""
from __future__ import annotations

from django.core.cache import cache
import csv
import io
from django.db.models import Q
from django.shortcuts import get_object_or_404
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.http import HttpResponse
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import Role
from apps.projects.models import (
    InclusionPackage, PackageAvailability, CatalogProduct, CatalogProductVariant,
    ColourFinish, ColourGroup, AuditLog, ReyproProject,
)
from apps.projects.pricing import resolve_selection, active_contract, pricing_coverage_report
from apps.projects.office_views import IsOffice


class PriceMatrixView(APIView):
    """
    GET  ?package=<id|code>  → grid of variants x packages (or one package)
    PATCH body: { rows: [{target_type, target_id, package_id, state, upgrade_price_inc_gst}] }
    """
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        # Shared cache — matrix is large and rarely changes relative to page loads.
        # Invalidates with catalog version bumps (product/package/colour saves).
        from apps.projects.catalog_cache import _version
        pkg_filter = request.query_params.get("package") or ""
        cache_key = "office:matrix:v1:v%s:pkg=%s" % (_version(), pkg_filter)
        hit = cache.get(cache_key)
        if hit is not None:
            return Response(hit)

        packages = list(InclusionPackage.objects.filter(is_active=True).order_by("sort_order", "name"))
        pkg_filter = request.query_params.get("package")
        if pkg_filter:
            packages = [p for p in packages if str(p.id) == str(pkg_filter) or p.code == pkg_filter]

        variants = (
            CatalogProductVariant.objects.filter(is_active=True)
            .select_related("product", "colour_finish")
            .order_by("product__name", "id")[:2000]
        )
        colours = ColourFinish.objects.filter(is_active=True).select_related("group").order_by("group__sort_order", "sort_order")[:1000]

        # Build lookup
        rows = list(PackageAvailability.objects.filter(package__in=packages))
        lookup = {(r.package_id, r.target_type, r.target_id): r for r in rows}

        def cell(package, ttype, tid):
            r = lookup.get((package.id, ttype, tid))
            if not r:
                return {"state": "unavailable", "upgrade_price_inc_gst": None, "row_id": None}
            return {
                "state": r.state,
                "upgrade_price_inc_gst": float(r.upgrade_price_inc_gst) if r.upgrade_price_inc_gst is not None else None,
                "row_id": r.id,
            }

        product_grid = []
        for prod in CatalogProduct.objects.filter(is_active=True).select_related("selection_category", "subcategory").order_by("name")[:2000]:
            product_grid.append({
                "target_type": "product",
                "target_id": prod.id,
                "name": prod.name,
                "sku": prod.sku,
                "phase": prod.phase,
                "group": (prod.subcategory.label if prod.subcategory_id else (
                    prod.selection_category.label if prod.selection_category_id else "")),
                "packages": {p.code: cell(p, "product", prod.id) for p in packages},
            })

        variant_grid = []
        for v in variants:
            entry = {
                "target_type": "variant",
                "target_id": v.id,
                "product_id": v.product_id,
                "product_name": v.product.name if v.product_id else "",
                "sku": v.sku,
                "colour_finish_id": v.colour_finish_id,
                "colour": (v.colour_finish.name if v.colour_finish_id else v.colour_label) or "",
                "supplier_cost": float(v.supplier_cost) if v.supplier_cost is not None else None,
                "packages": {p.code: cell(p, "variant", v.id) for p in packages},
            }
            variant_grid.append(entry)

        colour_grid = []
        for c in colours:
            colour_grid.append({
                "target_type": "colour",
                "target_id": c.id,
                "name": c.name,
                "group": c.group.name if c.group_id else "",
                # a whole-group rule (CSV import) applies when the colour has none of its own
                "group_packages": {p.code: cell(p, "colour_group", c.group_id) for p in packages},
                "packages": {p.code: cell(p, "colour", c.id) for p in packages},
            })

        payload = {
            "packages": [{"id": p.id, "code": p.code, "name": p.name, "theme_color": p.theme_color} for p in packages],
            "products": product_grid,
            "variants": variant_grid,
            "colours": colour_grid,
            "coverage": pricing_coverage_report(),
        }
        cache.set(cache_key, payload, 120)
        return Response(payload)

    def patch(self, request):
        """Bulk upsert of matrix cells in a handful of queries (was ~4 queries PER cell).

        Validates everything first, so a bad price rejects the whole request instead of
        leaving a half-applied matrix behind.
        """
        from django.utils import timezone

        rows = request.data.get("rows") or []
        if not isinstance(rows, list) or not rows:
            return Response({"detail": "Provide rows: [{target_type, target_id, package_id|package_code, state, upgrade_price_inc_gst}]"}, status=400)

        pkgs = list(InclusionPackage.objects.all())
        by_id = {p.id: p for p in pkgs}
        by_code = {p.code: p for p in pkgs}

        # (package_id, target_type, target_id) -> (package, state, price)   last row wins
        wanted: dict[tuple, tuple] = {}
        for row in rows:
            ttype = row.get("target_type")
            tid = row.get("target_id")
            if ttype not in ("product", "variant", "colour") or not tid:
                continue
            pkg = None
            if row.get("package_id"):
                try:
                    pkg = by_id.get(int(row.get("package_id")))
                except (TypeError, ValueError):
                    pkg = None
            elif row.get("package_code"):
                pkg = by_code.get(row.get("package_code"))
            if pkg is None:
                continue
            state = row.get("state") or "unavailable"
            price = row.get("upgrade_price_inc_gst")
            price_dec = None
            if price not in (None, ""):
                try:
                    price_dec = Decimal(str(price))
                except (InvalidOperation, TypeError):
                    return Response({"detail": f"Invalid price for {ttype}:{tid}"}, status=400)
            wanted[(pkg.id, ttype, int(tid))] = (pkg, state, price_dec)

        if not wanted:
            return Response({"updated": 0, "rows": [], "access_added": 0})

        cleared = [k for k, v in wanted.items() if v[1] == "unset"]
        for key in cleared:
            pkg = wanted.pop(key)[0]
            removed, _ = PackageAvailability.objects.filter(
                package=pkg, target_type=key[1], target_id=key[2]).delete()
            if removed:
                AuditLog.objects.create(
                    actor=request.user, action="availability.clear", entity_type="PackageAvailability",
                    entity_id=f"{key[1]}:{key[2]}", after={"package": pkg.code})

        now = timezone.now()
        updated = []
        touched_products = set()
        with transaction.atomic():
            existing = {
                (r.package_id, r.target_type, r.target_id): r
                for r in PackageAvailability.objects.filter(
                    package_id__in={k[0] for k in wanted}, target_id__in={k[2] for k in wanted}
                )
            }
            to_create, to_update = [], []
            for key, (pkg, state, price_dec) in wanted.items():
                obj = existing.get(key)
                if obj is None:
                    to_create.append(PackageAvailability(
                        package=pkg, target_type=key[1], target_id=key[2],
                        state=state, upgrade_price_inc_gst=price_dec))
                else:
                    obj.state, obj.upgrade_price_inc_gst, obj.updated_at = state, price_dec, now
                    to_update.append(obj)
            if to_create:
                PackageAvailability.objects.bulk_create(to_create)
            if to_update:
                PackageAvailability.objects.bulk_update(to_update, ["state", "upgrade_price_inc_gst", "updated_at"])

            # re-read ids of the rows we just wrote (needed for audit + response)
            saved = {
                (r.package_id, r.target_type, r.target_id): r
                for r in PackageAvailability.objects.filter(
                    package_id__in={k[0] for k in wanted}, target_id__in={k[2] for k in wanted}
                )
            }
            created_keys = {(o.package_id, o.target_type, o.target_id) for o in to_create}
            audit = []
            variant_ids = []
            for key, (pkg, state, price_dec) in wanted.items():
                obj = saved[key]
                audit.append(AuditLog(
                    actor=request.user, action="availability.upsert",
                    entity_type="PackageAvailability", entity_id=str(obj.id),
                    after={"package": pkg.code, "target_type": key[1], "target_id": key[2],
                           "state": state, "price": str(price_dec)},
                ))
                updated.append({"id": obj.id, "created": key in created_keys})
                if state in ("included", "upgrade"):
                    if key[1] == "product":
                        touched_products.add(key[2])
                    elif key[1] == "variant":
                        variant_ids.append(key[2])
            AuditLog.objects.bulk_create(audit)
            if variant_ids:
                touched_products.update(
                    CatalogProductVariant.objects.filter(pk__in=variant_ids).values_list("product_id", flat=True)
                )
        from apps.projects.catalog_cache import bump_catalog_version
        bump_catalog_version()  # bulk writes skip signals: show the new prices at once
        from apps.projects.pricing import sync_product_access
        access_added = sync_product_access(touched_products)
        return Response({"updated": len(updated), "rows": updated, "access_added": access_added})


class MatrixImportView(APIView):
    """CSV import for availability matrix. GET = empty template. POST = dry-run or commit."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    HEADERS = ["package_code", "target_type", "target_id", "state", "upgrade_price_inc_gst"]

    def get(self, request):
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(self.HEADERS)
        resp = HttpResponse(buf.getvalue(), content_type="text/csv")
        resp["Content-Disposition"] = 'attachment; filename="package_availability_template.csv"'
        return resp

    def post(self, request):
        dry_run = str(request.data.get("dry_run", "true")).lower() in ("1", "true", "yes")
        file = request.FILES.get("file")
        raw = request.data.get("csv")
        if file:
            content = file.read().decode("utf-8-sig")
        elif raw:
            content = raw
        else:
            return Response({"detail": "Provide file or csv text."}, status=400)

        reader = csv.DictReader(io.StringIO(content))
        if not reader.fieldnames or set(h.lower() for h in reader.fieldnames) < set(self.HEADERS):
            return Response({"detail": f"CSV must have headers: {self.HEADERS}"}, status=400)

        errors = []
        parsed = []
        for i, row in enumerate(reader, start=2):
            # normalise keys
            row = { (k or "").strip().lower(): (v or "").strip() for k, v in row.items() }
            code = row.get("package_code")
            ttype = row.get("target_type")
            tid = row.get("target_id")
            state = row.get("state") or "unavailable"
            price = row.get("upgrade_price_inc_gst") or None
            if not code or ttype not in ("product", "variant", "colour") or not tid:
                errors.append({"line": i, "detail": "package_code, target_type, target_id required"})
                continue
            if state not in ("included", "upgrade", "unavailable"):
                errors.append({"line": i, "detail": f"invalid state {state}"})
                continue
            pkg = InclusionPackage.objects.filter(code=code).first()
            if not pkg:
                errors.append({"line": i, "detail": f"unknown package_code {code}"})
                continue
            try:
                tid_int = int(tid)
            except ValueError:
                errors.append({"line": i, "detail": "target_id must be integer"})
                continue
            price_dec = None
            if price not in (None, ""):
                try:
                    price_dec = Decimal(str(price))
                except InvalidOperation:
                    errors.append({"line": i, "detail": "invalid price"})
                    continue
            parsed.append({"package": pkg, "target_type": ttype, "target_id": tid_int, "state": state, "price": price_dec, "line": i})

        if errors:
            return Response({"ok": False, "errors": errors, "parsed": len(parsed)}, status=400)

        if dry_run:
            return Response({
                "ok": True,
                "dry_run": True,
                "row_count": len(parsed),
                "preview": [
                    {"line": r["line"], "package": r["package"].code, "target_type": r["target_type"],
                     "target_id": r["target_id"], "state": r["state"],
                     "upgrade_price_inc_gst": str(r["price"]) if r["price"] is not None else None}
                    for r in parsed[:50]
                ],
            })

        with transaction.atomic():
            for r in parsed:
                PackageAvailability.objects.update_or_create(
                    package=r["package"], target_type=r["target_type"], target_id=r["target_id"],
                    defaults={"state": r["state"], "upgrade_price_inc_gst": r["price"]},
                )
            AuditLog.objects.create(
                actor=request.user, action="availability.import",
                entity_type="PackageAvailability", entity_id="bulk",
                after={"count": len(parsed)},
            )
        return Response({"ok": True, "dry_run": False, "committed": len(parsed)})


class PreviewAsPackageView(APIView):
    """Admin preview of client-visible prices for a product under a package (or project)."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        product_id = request.query_params.get("product")
        project_id = request.query_params.get("project")
        package_code = request.query_params.get("package")
        if not product_id:
            return Response({"detail": "product required"}, status=400)
        try:
            product = CatalogProduct.objects.get(pk=product_id)
        except CatalogProduct.DoesNotExist:
            return Response({"detail": "product not found"}, status=404)

        project = None
        if project_id:
            project = ReyproProject.objects.filter(pk=project_id).first()

        if project is not None:
            resolved = resolve_selection(project, product=product)
            AuditLog.objects.create(
                actor=request.user, action="preview.as_client",
                entity_type="CatalogProduct", entity_id=str(product.id),
                project=project,
            )
            return Response({"mode": "project", "product_id": product.id, "resolved": resolved})

        # Package-only preview via synthetic: find a contract using that package is not required —
        # read PackageAvailability directly
        pkg = InclusionPackage.objects.filter(code=package_code).first() if package_code else None
        if not pkg:
            return Response({"detail": "package or project required"}, status=400)
        row = PackageAvailability.objects.filter(package=pkg, target_type="product", target_id=product.id).first()
        if not row:
            # try variants
            vids = list(CatalogProductVariant.objects.filter(product=product).values_list("id", flat=True))
            vrows = list(PackageAvailability.objects.filter(package=pkg, target_type="variant", target_id__in=vids))
            return Response({
                "mode": "package",
                "package": pkg.code,
                "product_id": product.id,
                "product_row": None,
                "variant_rows": [
                    {"variant_id": r.target_id, "state": r.state,
                     "upgrade_price_inc_gst": float(r.upgrade_price_inc_gst) if r.upgrade_price_inc_gst is not None else None}
                    for r in vrows
                ],
            })
        return Response({
            "mode": "package",
            "package": pkg.code,
            "product_id": product.id,
            "state": row.state,
            "upgrade_price_inc_gst": float(row.upgrade_price_inc_gst) if row.upgrade_price_inc_gst is not None else None,
        })


class CostingPanelView(APIView):
    """Admin-only confidential costing for a variant."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request, variant_id):
        try:
            v = CatalogProductVariant.objects.select_related("product").get(pk=variant_id)
        except CatalogProductVariant.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        cost = v.supplier_cost or Decimal("0")
        # optional fields if present
        install = getattr(v, "installation_cost", None) or Decimal("0")
        other = getattr(v, "other_cost", None) or Decimal("0")
        total_cost = (cost or 0) + (install or 0) + (other or 0)
        # retail from essential upgrade as illustration only when matrix exists
        return Response({
            "variant_id": v.id,
            "product": v.product.name,
            "sku": v.sku,
            "supplier_cost": float(cost) if cost is not None else None,
            "installation_cost": float(install) if install else 0,
            "other_cost": float(other) if other else 0,
            "total_cost": float(total_cost),
            "confidential": True,
        })


class QuickProductView(APIView):
    """One request = a finished catalogue product.

    POST {
      name, sku?, supplier?, phase, selection_category, subcategory?, unit_price?, image_url?,
      packages: { "<package_code>": {state, price?} },          # product-level matrix cells
      finishes: [ { colour_finish, sku?, packages: {code: {state, price?}} } ]   # colour variants
    }
    Creates the product, its colour variants and every price-matrix cell atomically, so the
    office never has to bounce between Products and Matrix to set a product up.
    """
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    @staticmethod
    def _cells(request, ttype, tid, packages, pkg_by_code):
        for code, cell in (packages or {}).items():
            pkg = pkg_by_code.get(code)
            if not pkg:
                continue
            state = (cell or {}).get("state") or "unavailable"
            if state not in ("included", "upgrade", "unavailable"):
                raise ValueError(f"Invalid state '{state}' for {code}")
            price = (cell or {}).get("price")
            price_dec = None
            if state == "upgrade":
                try:
                    price_dec = Decimal(str(price if price not in (None, "") else 0))
                except InvalidOperation:
                    raise ValueError(f"Invalid price for {code}")
                if price_dec < 0:
                    raise ValueError("Upgrade price cannot be negative")
            PackageAvailability.objects.update_or_create(
                package=pkg, target_type=ttype, target_id=tid,
                defaults={"state": state, "upgrade_price_inc_gst": price_dec},
            )

    def post(self, request):
        d = request.data
        name = (d.get("name") or "").strip()
        if not name:
            return Response({"detail": "name is required."}, status=400)
        pkg_by_code = {p.code: p for p in InclusionPackage.objects.filter(is_active=True)}
        try:
            with transaction.atomic():
                product = CatalogProduct(
                    name=name,
                    sku=(d.get("sku") or "").strip(),
                    supplier=(d.get("supplier") or "").strip(),
                    description=d.get("description") or "",
                    phase=d.get("phase") or "",
                    selection_category_id=d.get("selection_category") or None,
                    subcategory_id=d.get("subcategory") or None,
                    brand_id=d.get("brand") or None,
                    image_url=d.get("image_url") or "",
                    unit=d.get("unit") or "ea",
                )
                if d.get("unit_price") not in (None, ""):
                    product.unit_price = Decimal(str(d.get("unit_price")))
                product.save()
                if not product.phase:
                    raise ValueError("Choose a phase (or a category that has one).")
                self._cells(request, "product", product.id, d.get("packages"), pkg_by_code)
                made = []
                for f in d.get("finishes") or []:
                    fid = f.get("colour_finish")
                    finish = ColourFinish.objects.filter(pk=fid).first() if fid else None
                    if fid and not finish:
                        raise ValueError(f"Finish {fid} not found")
                    v = CatalogProductVariant.objects.create(
                        product=product, colour_finish=finish, sku=(f.get("sku") or "").strip(),
                    )
                    self._cells(request, "variant", v.id, f.get("packages") or d.get("packages"), pkg_by_code)
                    made.append(v.id)
                AuditLog.objects.create(
                    actor=request.user, action="product.quick_create",
                    entity_type="CatalogProduct", entity_id=str(product.id),
                    after={"name": product.name, "variants": made},
                )
        except (ValueError, InvalidOperation) as exc:
            return Response({"detail": str(exc)}, status=400)
        from apps.projects.pricing import sync_product_access
        access = sync_product_access([product.id])
        return Response({"id": product.id, "name": product.name, "variants": made,
                         "projects_with_access": access}, status=201)


class ProductPackagesView(APIView):
    """Included / upgrade / unavailable per package for one product, set from the product dialog.

    GET -> {packages: [{code, name, state, price, varies}]}   PUT {packages: {code: {state, price}}}
    A change applies to the product and all of its colours. Untouched packages are left alone.
    """
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request, pk):
        variants = list(CatalogProductVariant.objects.filter(product_id=pk).values_list("id", flat=True))
        rows = list(PackageAvailability.objects.filter(
            Q(target_type="product", target_id=pk) | Q(target_type="variant", target_id__in=variants)))
        out = []
        for p in InclusionPackage.objects.filter(is_active=True).order_by("sort_order", "name"):
            mine = [r for r in rows if r.package_id == p.id]
            row = next((r for r in mine if r.target_type == "product"), mine[0] if mine else None)
            out.append({
                "code": p.code, "name": p.name,
                "state": row.state if row else "unavailable",
                "price": float(row.upgrade_price_inc_gst) if row and row.upgrade_price_inc_gst is not None else None,
                "varies": len({(r.state, r.upgrade_price_inc_gst) for r in mine}) > 1,
            })
        return Response({"packages": out})

    def put(self, request, pk):
        product = get_object_or_404(CatalogProduct, pk=pk)
        cells = request.data.get("packages")
        if not isinstance(cells, dict):
            return Response({"detail": "packages is required."}, status=400)
        pkg_by_code = {p.code: p for p in InclusionPackage.objects.filter(is_active=True)}
        try:
            with transaction.atomic():
                QuickProductView._cells(request, "product", product.id, cells, pkg_by_code)
                for vid in CatalogProductVariant.objects.filter(product=product).values_list("id", flat=True):
                    QuickProductView._cells(request, "variant", vid, cells, pkg_by_code)
                AuditLog.objects.create(
                    actor=request.user, action="product.packages", entity_type="CatalogProduct",
                    entity_id=str(product.id), after={"packages": cells})
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=400)
        from apps.projects.catalog_cache import bump_catalog_version
        from apps.projects.pricing import sync_product_access
        bump_catalog_version()
        sync_product_access([product.id])
        return self.get(request, pk)


class CopyPackageView(APIView):
    """Seed a package's matrix from another one, optionally scaled (e.g. +15 % upgrade prices).

    POST {from_package, to_package, percent?: 0, overwrite?: false, target_types?: [...]}
    """
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def post(self, request):
        src = InclusionPackage.objects.filter(pk=request.data.get("from_package")).first()
        dst = InclusionPackage.objects.filter(pk=request.data.get("to_package")).first()
        if not src or not dst or src.id == dst.id:
            return Response({"detail": "Pick two different packages."}, status=400)
        try:
            pct = Decimal(str(request.data.get("percent") or 0))
        except InvalidOperation:
            return Response({"detail": "percent must be a number."}, status=400)
        overwrite = str(request.data.get("overwrite", "false")).lower() in ("1", "true", "yes")
        types = request.data.get("target_types") or ["product", "variant", "colour"]
        factor = (Decimal(100) + pct) / Decimal(100)
        existing = set(
            PackageAvailability.objects.filter(package=dst).values_list("target_type", "target_id")
        )
        created = updated = 0
        with transaction.atomic():
            for row in PackageAvailability.objects.filter(package=src, target_type__in=types):
                key = (row.target_type, row.target_id)
                if key in existing and not overwrite:
                    continue
                price = row.upgrade_price_inc_gst
                if price is not None:
                    price = (price * factor).quantize(Decimal("0.01"))
                _, was_created = PackageAvailability.objects.update_or_create(
                    package=dst, target_type=row.target_type, target_id=row.target_id,
                    defaults={"state": row.state, "upgrade_price_inc_gst": price},
                )
                created += 1 if was_created else 0
                updated += 0 if was_created else 1
            AuditLog.objects.create(
                actor=request.user, action="availability.copy_package",
                entity_type="InclusionPackage", entity_id=str(dst.id),
                after={"from": src.code, "to": dst.code, "percent": str(pct), "created": created, "updated": updated},
            )
        from apps.projects.pricing import sync_product_access
        pids = set(PackageAvailability.objects.filter(package=dst, target_type="product").values_list("target_id", flat=True))
        vpids = set(CatalogProductVariant.objects.filter(
            id__in=PackageAvailability.objects.filter(package=dst, target_type="variant").values_list("target_id", flat=True)
        ).values_list("product_id", flat=True))
        sync_product_access(pids | vpids)
        return Response({"created": created, "updated": updated})


class ProductInsightsView(APIView):
    """Per product: state in each package, and which clients chose it on which package."""

    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        from apps.projects.models import SelectionCategoryItem
        from apps.projects.pricing import project_package_or_mirror
        from apps.projects.selection_lifecycle_views import _project

        out = {}
        entry = lambda pid: out.setdefault(pid, {"packages": {}, "clients": []})
        for r in PackageAvailability.objects.filter(target_type="product").select_related("package"):
            if r.package.is_active:
                entry(r.target_id)["packages"][r.package.name] = r.state
        seen, projects = set(), {}
        lines = SelectionCategoryItem.objects.filter(catalog_product__isnull=False).exclude(
            selection_status="cancelled").select_related("project")
        for line in lines:
            key = (line.catalog_product_id, line.project_id)
            if key in seen:
                continue
            seen.add(key)
            if line.project_id not in projects:
                visible = _project(request, line.project_id) is not None
                projects[line.project_id] = (
                    {"project": line.project.title, "package": project_package_or_mirror(line.project) or ""}
                    if visible else None)
            if projects[line.project_id]:
                entry(line.catalog_product_id)["clients"].append(projects[line.project_id])
        return Response(out)


class BulkProjectExceptionView(APIView):
    """Set or clear a project-only rule for many products across many projects.

    POST {project_ids, product_ids, override: included|upgrade|unavailable|reset, price, reason}
    """

    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def post(self, request):
        from decimal import Decimal, InvalidOperation

        from apps.projects.catalog_cache import bump_catalog_version
        from apps.projects.models import ProjectContractException, ReyproProject
        from apps.projects.pricing import active_contract, sync_product_access
        from apps.projects.selection_lifecycle_views import _project

        data = request.data
        override, reason = data.get("override"), str(data.get("reason") or "").strip()
        try:
            project_ids = [int(i) for i in data.get("project_ids") or []]
            product_ids = [int(i) for i in data.get("product_ids") or []]
            price = Decimal(str(data.get("price"))) if override == "upgrade" else None
        except (TypeError, ValueError, InvalidOperation):
            return Response({"detail": "Check the projects, products and price."}, status=400)
        if override not in ("included", "upgrade", "unavailable", "reset"):
            return Response({"detail": "Choose a rule."}, status=400)
        if price is not None and not (price.is_finite() and price > 0):
            return Response({"detail": "Enter a price above zero."}, status=400)
        if not project_ids or not product_ids or (override != "reset" and not reason):
            return Response({"detail": "Projects, products and a reason are required."}, status=400)

        products = list(CatalogProduct.objects.filter(pk__in=product_ids))
        targets = [("product", p.id) for p in products] + [
            ("variant", v) for v in CatalogProductVariant.objects.filter(
                product__in=products).values_list("id", flat=True)]
        done, skipped = 0, []
        with transaction.atomic():
            for pid in project_ids:
                project = ReyproProject.objects.filter(pk=pid).first()
                if not project or _project(request, pid) is None:
                    continue
                contract = active_contract(project)
                if not contract:
                    skipped.append(project.title)
                    continue
                for kind, tid in targets:
                    ProjectContractException.objects.filter(
                        contract=contract, target_type=kind, target_id=tid).delete()
                    if override != "reset":
                        ProjectContractException.objects.create(
                            contract=contract, target_type=kind, target_id=tid, override=override,
                            custom_price_inc_gst=price, reason=reason, approved_by=request.user)
                if override in ("included", "upgrade"):
                    for p in products:
                        p.projects.add(project)
                AuditLog.objects.create(
                    actor=request.user, project=project, action="contract.exception_bulk",
                    entity_type="ProjectContract", entity_id=str(contract.id),
                    after={"override": override, "products": product_ids}, reason=reason)
                done += 1
        bump_catalog_version()
        sync_product_access([p.id for p in products])
        return Response({"projects": done, "skipped": skipped})
