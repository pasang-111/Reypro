"""Price-matrix PATCH + coverage report: correct results, constant query count."""
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from apps.accounts.models import Role, UserProfile
from apps.brands.models import CompanyBrand
from apps.projects.models import (
    CatalogProduct, CatalogProductVariant, ColourFinish, ColourGroup, InclusionPackage, PackageAvailability,
)
from apps.projects.pricing import pricing_coverage_report

User = get_user_model()


class MatrixBulkTests(TestCase):
    def setUp(self):
        self.brand = CompanyBrand.objects.create(name="Co", slug="co-matrix")
        u = User.objects.create_user(username="o@m.test", email="o@m.test", password="x" * 12, is_staff=True)
        UserProfile.objects.update_or_create(user=u, defaults={"role": Role.OFFICE})
        self.api = APIClient()
        self.api.force_authenticate(u)
        self.ess = InclusionPackage.objects.create(code="essential", name="Essential")
        self.lux = InclusionPackage.objects.create(code="luxury", name="Luxury")
        group = ColourGroup.objects.create(key="g", name="G")
        self.colour = ColourFinish.objects.create(group=group, name="Chrome", slug="chrome")
        self.products = [
            CatalogProduct.objects.create(brand=self.brand, name=f"P{i}", sku=f"S{i}", phase="internal", is_active=True)
            for i in range(40)
        ]
        self.variants = [CatalogProductVariant.objects.create(product=p) for p in self.products]

    def _rows(self, n):
        out = []
        for p, v in list(zip(self.products, self.variants))[:n]:
            out.append({"target_type": "product", "target_id": p.id, "package_code": "luxury", "state": "included"})
            out.append({"target_type": "variant", "target_id": v.id, "package_id": self.ess.id,
                        "state": "upgrade", "upgrade_price_inc_gst": "120.50"})
        return out

    def test_patch_upserts_and_is_constant_queries(self):
        with CaptureQueriesContext(connection) as small:
            r = self.api.patch("/api/office/matrix/", {"rows": self._rows(2)}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["updated"], 4)
        self.assertTrue(all(x["created"] for x in r.json()["rows"]))

        with CaptureQueriesContext(connection) as big:
            r = self.api.patch("/api/office/matrix/", {"rows": self._rows(40)}, format="json")
        self.assertEqual(r.json()["updated"], 80)
        self.assertLessEqual(len(big), len(small) + 6, (len(small), len(big)))  # not ~4 per cell

        v = self.variants[0]
        row = PackageAvailability.objects.get(package=self.ess, target_type="variant", target_id=v.id)
        self.assertEqual(row.state, "upgrade")
        self.assertEqual(row.upgrade_price_inc_gst, Decimal("120.50"))

        # update existing cell
        r = self.api.patch("/api/office/matrix/", {"rows": [
            {"target_type": "variant", "target_id": v.id, "package_id": self.ess.id,
             "state": "included"}]}, format="json")
        row.refresh_from_db()
        self.assertEqual(row.state, "included")
        self.assertIsNone(row.upgrade_price_inc_gst)
        self.assertFalse(r.json()["rows"][0]["created"])

    def test_bad_price_rejects_whole_request(self):
        rows = self._rows(2) + [{"target_type": "product", "target_id": self.products[5].id,
                                 "package_code": "luxury", "state": "upgrade", "upgrade_price_inc_gst": "abc"}]
        r = self.api.patch("/api/office/matrix/", {"rows": rows}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(PackageAvailability.objects.count(), 0)  # nothing half-applied

    def test_coverage_report(self):
        PackageAvailability.objects.create(package=self.lux, target_type="product",
                                           target_id=self.products[0].id, state="included")
        with CaptureQueriesContext(connection) as q:
            rep = pricing_coverage_report()
        self.assertLessEqual(len(q), 6)
        counts = {p["code"]: p["gap_count"] for p in rep["packages"]}
        total = 40 + 40 + 1  # products + variants + colour
        self.assertEqual(counts["essential"], total)
        self.assertEqual(counts["luxury"], total - 1)
