"""Selection Studio: exact catalogue colours/finishes, full (unpaginated) list, server-side pricing."""
from decimal import Decimal

from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from django.test import TestCase

from apps.accounts.models import Role, UserProfile
from apps.brands.models import CompanyBrand
from apps.projects.models import (
    CatalogProduct, CatalogProductVariant, ColourFinish, ColourGroup, InclusionPackage,
    PackageAvailability, ProjectContract, ReyproProject, SelectionCategory,
    SelectionCategoryItem, SystemSetting,
)

User = get_user_model()


class StudioCatalogueTests(TestCase):
    def setUp(self):
        SystemSetting.set("gst_rate", "0.10", value_type="decimal")
        self.brand = CompanyBrand.objects.create(name="Co", slug="co-studio")
        sup = User.objects.create_user(username="s@s.test", email="s@s.test", password="x" * 12)
        sup.is_staff = True
        sup.save()
        UserProfile.objects.update_or_create(user=sup, defaults={"role": Role.SUPERVISOR})
        client_u = User.objects.create_user(username="c@s.test", email="c@s.test", password="x" * 12)
        UserProfile.objects.update_or_create(user=client_u, defaults={"role": Role.CLIENT, "is_client": True})
        self.project = ReyproProject.objects.create(brand=self.brand, client=client_u, title="Lot", inclusion_package="",
                                                    site_supervisor=sup)
        self.pkg = InclusionPackage.objects.create(code="luxury", name="Luxury")
        ProjectContract.objects.create(project=self.project, inclusion_package=self.pkg, status="active", version=1)
        self.cat = SelectionCategory.objects.create(brand=self.brand, key="tap", label="Tapware", phase="internal")
        group = ColourGroup.objects.create(key="tapware", name="Tapware")
        group.categories.add(self.cat)
        self.black = ColourFinish.objects.create(group=group, name="Matte Black", slug="black")
        self.chrome = ColourFinish.objects.create(group=group, name="Chrome", slug="chrome")
        self._row("colour", self.chrome.id, "included")
        self._row("colour", self.black.id, "upgrade", "550")
        self.products = []
        for i in range(30):  # > default page size of 25
            p = CatalogProduct.objects.create(brand=self.brand, name=f"Tap {i}", sku=f"T{i}", phase="internal",
                                              selection_category=self.cat, is_active=True, unit_price=Decimal("1"))
            p.projects.add(self.project)
            self._row("product", p.id, "included")
            for cf in (self.chrome, self.black):
                v = CatalogProductVariant.objects.create(product=p, colour_finish=cf)
                if cf is self.black:
                    self._row("variant", v.id, "upgrade", "120")
            self.products.append(p)
        self.api = APIClient()
        self.api.force_authenticate(User.objects.get(pk=sup.pk))

    def _row(self, t, i, state, price=None):
        PackageAvailability.objects.update_or_create(
            package=self.pkg, target_type=t, target_id=i,
            defaults={"state": state, "upgrade_price_inc_gst": Decimal(price) if price else None})

    def test_list_is_unpaginated_and_has_exact_finishes(self):
        r = self.api.get(f"/api/supervisor/catalog-products/?phase=internal&project={self.project.id}")
        self.assertEqual(r.status_code, 200)
        self.assertIsInstance(r.json(), list)
        self.assertEqual(len(r.json()), 30)
        row = r.json()[0]
        self.assertEqual([f["name"] for f in row["finish_options"]], ["Chrome", "Matte Black"])
        self.assertEqual(row["colour_options"], ["Chrome", "Matte Black"])
        black = [f for f in row["finish_options"] if f["name"] == "Matte Black"][0]
        self.assertEqual(black["state"], "upgrade")
        self.assertEqual(black["unit_price"], 120.0)
        self.assertEqual(black["colour_lump_sum"], 550.0)

    def test_submit_reprices_on_server_and_rejects_fake_colour(self):
        p = self.products[0]
        url = f"/api/supervisor/projects/{self.project.id}/selections/bulk/"
        r = self.api.post(url, {"lines": [
            {"catalog_product": p.id, "name": p.name, "phase": "internal", "colour": "Matte Black",
             "unit_price": 1, "quantity": 1},
        ]}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        item = SelectionCategoryItem.objects.get(pk=r.json()["ids"][0])
        self.assertEqual(float(item.unit_price), 120.0)           # client-sent 1 ignored
        self.assertEqual(item.colour_finish_id, self.black.id)
        self.assertEqual(item.colour, "Matte Black")
        self.assertEqual(item.price_state, "upgrade")

        bad = self.api.post(url, {"lines": [
            {"catalog_product": p.id, "name": p.name, "phase": "internal", "colour": "Sparkly Pink", "unit_price": 1},
        ]}, format="json")
        self.assertEqual(bad.status_code, 400)

    def test_catalog_counts_for_marketplace_hub(self):
        api = APIClient()
        api.force_authenticate(self.project.client)
        res = api.get(f"/api/client/catalog-counts/?project={self.project.id}")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["internal"], {"products": 30, "selected": 0})
        self.assertEqual(res.data["sof"], {"products": 0, "selected": 0})
