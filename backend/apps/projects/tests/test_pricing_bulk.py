"""PriceContext (bulk) must return exactly what the single-item resolvers return,
using a constant number of queries however many products are listed."""
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext

from apps.accounts.models import Role, UserProfile
from apps.brands.models import CompanyBrand
from apps.projects.models import (
    CatalogProduct, CatalogProductImage, CatalogProductVariant, ColourFinish, ColourGroup,
    InclusionPackage, PackageAvailability, ProjectContract, ProjectContractException,
    ReyproProject, SelectionCategory, SystemSetting,
)
from apps.projects.pricing import finish_options_for_product, resolve_model_price
from apps.projects.pricing_bulk import PriceContext, annotate_catalog_rows

User = get_user_model()


class PricingBulkTests(TestCase):
    def setUp(self):
        SystemSetting.set("gst_rate", "0.10", value_type="decimal")
        self.brand = CompanyBrand.objects.create(name="Co", slug="co-bulk")
        u = User.objects.create_user(username="c@b.test", email="c@b.test", password="x" * 12)
        UserProfile.objects.update_or_create(user=u, defaults={"role": Role.CLIENT, "is_client": True})
        self.project = ReyproProject.objects.create(brand=self.brand, client=u, title="Lot", inclusion_package="")
        self.pkg = InclusionPackage.objects.create(code="luxury", name="Luxury")
        self.contract = ProjectContract.objects.create(
            project=self.project, inclusion_package=self.pkg, status="active", version=1)
        self.cat = SelectionCategory.objects.create(brand=self.brand, key="tap", label="Tapware", phase="internal")
        self.group = ColourGroup.objects.create(key="tapware", name="Tapware")
        self.group.categories.add(self.cat)
        self.black = ColourFinish.objects.create(group=self.group, name="Matte Black", slug="black")
        self.chrome = ColourFinish.objects.create(group=self.group, name="Chrome", slug="chrome")
        self.gold = ColourFinish.objects.create(group=self.group, name="Gold", slug="gold")
        self._row("colour", self.chrome.id, "included")
        self._row("colour", self.black.id, "upgrade", "550")  # gold: no row -> unavailable
        self.prods = []

    def _row(self, t, i, state, price=None):
        PackageAvailability.objects.update_or_create(
            package=self.pkg, target_type=t, target_id=i,
            defaults={"state": state, "upgrade_price_inc_gst": Decimal(price) if price else None})

    def _make(self, n):
        for i in range(n):
            p = CatalogProduct.objects.create(
                brand=self.brand, name=f"Tap {len(self.prods)}", sku=f"T{len(self.prods)}", phase="internal",
                selection_category=self.cat, is_active=True)
            self._row("product", p.id, "included")
            for j, cf in enumerate((self.chrome, self.black, self.gold)):
                v = CatalogProductVariant.objects.create(product=p, colour_finish=cf, sort_order=j)
                if cf is self.black:
                    self._row("variant", v.id, "upgrade", "120")
            CatalogProductVariant.objects.create(product=p, colour_label="Brushed Nickel", sort_order=9)
            CatalogProductImage.objects.create(product=p, image_url="http://x/chrome.jpg", colour_label="Chrome")
            self.prods.append(p)

    def test_matches_single_item_resolvers(self):
        self._make(4)
        # exception: second product unavailable, third forced included
        ProjectContractException.objects.create(contract=self.contract, target_type="product",
                                                target_id=self.prods[1].id, override="unavailable")
        ProjectContractException.objects.create(contract=self.contract, target_type="colour",
                                                target_id=self.gold.id, override="upgrade",
                                                custom_price_inc_gst=Decimal("75"))
        ctx = PriceContext(self.project).preload(self.prods)
        for p in self.prods:
            a = finish_options_for_product(self.project, p, "luxury")
            b = ctx.finish_options(p)
            strip = lambda L: [{k: v for k, v in o.items() if k != "group"} for o in L]
            self.assertEqual(strip(a), strip(b), p.name)
            for cn in (None, "Matte Black", "chrome", str(self.gold.id), "Brushed Nickel", "nope"):
                a = resolve_model_price(p, "luxury", colour_name=cn, project=self.project)
                b = ctx.resolve_model_price(p, colour_name=cn)
                self.assertEqual(a, b, (p.name, cn))

    def test_query_count_is_constant(self):
        def count(n_products):
            products = list(CatalogProduct.objects.filter(is_active=True))
            rows = [{} for _ in products]
            with CaptureQueriesContext(connection) as q:
                self.assertTrue(annotate_catalog_rows(self.project, products, rows))
            return len(q), rows

        self._make(3)
        small, _ = count(3)
        self._make(30)
        big, rows = count(33)
        self.assertEqual(small, big, "query count must not grow with product count")
        self.assertLessEqual(big, 12)
        self.assertEqual([f["name"] for f in rows[0]["finish_options"]],
                         ["Chrome", "Matte Black", "Gold", "Brushed Nickel"])
        self.assertEqual(rows[0]["colour_options"], ["Chrome", "Matte Black", "Gold", "Brushed Nickel"])

    def test_locked_without_contract(self):
        self.contract.status = "draft"
        self.contract.save()
        self.assertFalse(annotate_catalog_rows(self.project, [], []))
