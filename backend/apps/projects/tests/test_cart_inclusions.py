"""Client cart, approved inclusions, finish-aware colours, bulk contract assign, quick product."""
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import Role, UserProfile
from apps.brands.models import CompanyBrand
from apps.projects.models import (
    ApprovalStage, CatalogProduct, CatalogProductVariant, ColourFinish, ColourGroup,
    InclusionPackage, Notification, PackageAvailability, ProjectContract, ReyproProject,
    SelectionCategory, SelectionCategoryItem, SystemSetting,
)
from apps.projects.pricing import colour_options_for_project, colour_preview

User = get_user_model()


def _row(pkg, t, i, state, price=None):
    PackageAvailability.objects.update_or_create(
        package=pkg, target_type=t, target_id=i,
        defaults={"state": state, "upgrade_price_inc_gst": Decimal(price) if price else None},
    )


class CartBase(TestCase):
    def setUp(self):
        SystemSetting.set("gst_rate", "0.10", value_type="decimal")
        self.brand = CompanyBrand.objects.create(name="Co", slug="co-cart")
        self.user = User.objects.create_user(username="c@cart.test", email="c@cart.test", password="x" * 12)
        UserProfile.objects.update_or_create(user=self.user, defaults={"role": Role.CLIENT, "is_client": True})
        self.project = ReyproProject.objects.create(brand=self.brand, client=self.user, title="Lot", inclusion_package="")
        for key in ("sof_external", "harvey_norman"):
            st, _ = ApprovalStage.objects.get_or_create(project=self.project, stage_key=key)
            ApprovalStage.objects.filter(pk=st.pk).update(
                is_locked=False, lock_override="unlocked", status="pending")
        self.pkg = InclusionPackage.objects.create(code="luxury", name="Luxury")
        ProjectContract.objects.create(project=self.project, inclusion_package=self.pkg, status="active", version=1)
        self.cat = SelectionCategory.objects.create(brand=self.brand, key="tap", label="Tapware", phase="internal")
        self.cat2 = SelectionCategory.objects.create(brand=self.brand, key="sink", label="Sinks", phase="internal")
        self.group = ColourGroup.objects.create(key="tapware", name="Tapware")
        self.group.categories.add(self.cat)
        self.chrome = ColourFinish.objects.create(group=self.group, name="Chrome", slug="chrome", swatch="#ccc")
        self.black = ColourFinish.objects.create(group=self.group, name="Matte Black", slug="black", swatch="#111")
        _row(self.pkg, "colour", self.chrome.id, "included")
        _row(self.pkg, "colour", self.black.id, "upgrade", "550")
        self.tap_a = self._product("Tap A", self.cat)
        self.tap_b = self._product("Tap B", self.cat)
        self.sink = self._product("Sink", self.cat2)
        _row(self.pkg, "product", self.tap_a.id, "included")
        _row(self.pkg, "product", self.tap_b.id, "upgrade", "120")
        _row(self.pkg, "product", self.sink.id, "included")
        for prod in (self.tap_a, self.tap_b, self.sink):
            prod.projects.add(self.project)  # clients only see products assigned to their project
        self.api = APIClient()
        self.api.force_authenticate(self.user)
        self.base = f"/api/client/projects/{self.project.id}"

    def _product(self, name, cat):
        return CatalogProduct.objects.create(
            brand=self.brand, name=name, sku=name.replace(" ", ""), phase="internal",
            selection_category=cat, is_active=True)

    def add(self, product, **extra):
        return self.api.post(f"{self.base}/cart/add/", {"catalog_product": product.id, **extra}, format="json")


class CartTests(CartBase):
    def test_add_is_quiet_and_lands_in_cart(self):
        before = Notification.objects.count()
        r = self.add(self.sink)
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["added"]["state"], "included")
        self.assertEqual(Notification.objects.count(), before, "one-click add must not notify anyone")
        cart = self.api.get(f"{self.base}/cart/").data
        self.assertEqual(cart["totals"]["count"], 1)
        self.assertEqual(cart["phases"][0]["phase"], "internal")

    def test_upgrade_totals_and_replacement_in_same_category(self):
        self.add(self.tap_a)
        r = self.add(self.tap_b)
        self.assertEqual(r.data["replaced"], ["Tap A"])
        t = r.data["cart"]["totals"]
        self.assertEqual((t["count"], t["upgrade_count"], t["upgrade_total"]), (1, 1, 120.0))

    def test_quantity_and_remove(self):
        item_id = self.add(self.sink).data["added"]["id"]
        r = self.api.patch(f"{self.base}/cart/{item_id}/", {"quantity": 3}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(SelectionCategoryItem.objects.get(pk=item_id).quantity, Decimal("3"))
        self.assertEqual(self.api.patch(f"{self.base}/cart/{item_id}/", {"quantity": 0}, format="json").status_code, 400)
        r = self.api.delete(f"{self.base}/cart/{item_id}/")
        self.assertEqual(r.data["totals"]["count"], 0)

    def test_checkout_requires_colour_then_submits_and_notifies_once(self):
        self.add(self.tap_a)
        r = self.api.post(f"{self.base}/cart/checkout/", {}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("colour", r.data["errors"][0]["detail"].lower())
        self.assertEqual(r.data["errors"][0]["fix"], "/client/colours")
        res = self.api.post(f"{self.base}/colours/select/", {"colour_finish_id": self.chrome.id}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        r = self.api.post(f"{self.base}/cart/checkout/", {}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["submitted"][0]["status"], "submitted")
        self.assertTrue(r.data["submitted"][0]["skip_invoice"])
        self.assertEqual(r.data["cart"]["totals"]["count"], 0)
        self.assertEqual(r.data["cart"]["in_review_count"], 1)

    def test_confirmed_colour_flows_into_added_product(self):
        self.api.post(f"{self.base}/colours/select/", {"colour_finish_id": self.black.id}, format="json")
        r = self.add(self.tap_a)
        self.assertEqual(r.data["added"]["colour"], "Matte Black")
        self.assertEqual(r.data["cart"]["totals"]["colour_total"], 550.0)

    def test_locked_phase_cannot_be_submitted(self):
        self.add(self.sink)
        ApprovalStage.objects.filter(project=self.project, stage_key="harvey_norman").update(lock_override="locked")
        r = self.api.post(f"{self.base}/cart/checkout/", {}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_other_clients_cannot_touch_cart(self):
        other = User.objects.create_user(username="o@x.test", email="o@x.test", password="x" * 12)
        UserProfile.objects.update_or_create(user=other, defaults={"role": Role.CLIENT, "is_client": True})
        c = APIClient()
        c.force_authenticate(other)
        self.assertEqual(c.get(f"{self.base}/cart/").status_code, 404)
        self.assertEqual(c.post(f"{self.base}/cart/add/", {"catalog_product": self.sink.id}, format="json").status_code, 404)


class InclusionTests(CartBase):
    def test_only_approved_lines_are_inclusions(self):
        a = self.add(self.sink).data["added"]["id"]
        b = self.add(self.tap_b).data["added"]["id"]
        inc = self.api.get(f"{self.base}/inclusions/").data
        self.assertEqual(inc["summary"]["approved_count"], 0)
        SelectionCategoryItem.objects.filter(pk=a).update(is_approved=True, selection_status="approved")
        SelectionCategoryItem.objects.filter(pk=b).update(selection_status="submitted")
        inc = self.api.get(f"{self.base}/inclusions/").data
        self.assertEqual(inc["summary"]["approved_count"], 1)
        self.assertEqual(inc["summary"]["approved_included"], 1)
        self.assertEqual(inc["summary"]["in_review_count"], 1)
        self.assertEqual(inc["package"]["code"], "luxury")
        self.assertEqual(inc["phases"][0]["approved"][0]["name"], "Sink")


class ColourReflectsProductsTests(CartBase):
    def test_finish_with_no_products_is_hidden(self):
        g2 = ColourGroup.objects.create(key="empty", name="Empty")
        f2 = ColourFinish.objects.create(group=g2, name="Ghost", slug="ghost")
        _row(self.pkg, "colour", f2.id, "included")
        names = {c["name"] for c in colour_options_for_project(self.project)}
        self.assertNotIn("Ghost", names)
        names_all = {c["name"] for c in colour_options_for_project(self.project, include_empty=True)}
        self.assertIn("Ghost", names_all)

    def test_finish_missing_from_every_product_variant_is_hidden(self):
        for p in (self.tap_a, self.tap_b):
            CatalogProductVariant.objects.create(product=p, colour_finish=self.chrome)
        names = {c["name"]: c["product_count"] for c in colour_options_for_project(self.project)}
        self.assertEqual(names["Chrome"], 2)
        self.assertNotIn("Matte Black", names)

    def test_preview_marks_product_not_offered_in_finish(self):
        CatalogProductVariant.objects.create(product=self.tap_a, colour_finish=self.chrome)
        CatalogProductVariant.objects.create(product=self.tap_b, colour_finish=self.chrome)
        CatalogProductVariant.objects.create(product=self.tap_b, colour_finish=self.black)
        rows = {p["name"]: p for p in colour_preview(self.project, self.black)["products"]}
        self.assertEqual(rows["Tap A"]["state"], "unavailable")
        self.assertEqual(rows["Tap A"]["message"], "Not offered in this finish")
        self.assertNotEqual(rows["Tap B"]["state"], "unavailable")


class OfficeToolsTests(CartBase):
    def setUp(self):
        super().setUp()
        self.staff = User.objects.create_user(username="s@x.test", email="s@x.test", password="x" * 12, is_staff=True)
        self.office = APIClient()
        self.office.force_authenticate(self.staff)
        self.pkg2 = InclusionPackage.objects.create(code="premium", name="Premium")

    def test_bulk_assign_activates_and_skips_unchanged(self):
        p2 = ReyproProject.objects.create(brand=self.brand, client=self.user, title="Lot 2", inclusion_package="")
        r = self.office.post("/api/office/contracts/bulk-assign/",
                             {"project_ids": [self.project.id, p2.id], "package_id": self.pkg2.id}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["changed"], 2)
        self.assertEqual(ProjectContract.objects.get(project=p2, status="active").inclusion_package, self.pkg2)
        self.assertEqual(ProjectContract.objects.filter(project=self.project, status="superseded").count(), 1)
        again = self.office.post("/api/office/contracts/bulk-assign/",
                                 {"project_ids": [self.project.id], "package_id": self.pkg2.id}, format="json")
        self.assertEqual(again.data["unchanged"], 1)

    def test_bulk_assign_opens_products_the_package_offers(self):
        extra = self._product("Premium Tap", self.cat)
        _row(self.pkg2, "product", extra.id, "included")
        p2 = ReyproProject.objects.create(brand=self.brand, client=self.user, title="Lot 3", inclusion_package="")
        r = self.office.post("/api/office/contracts/bulk-assign/",
                             {"project_ids": [p2.id], "package_id": self.pkg2.id}, format="json")
        self.assertEqual(r.data["products_added"], 1)
        self.assertTrue(extra.projects.filter(pk=p2.id).exists())
        self.assertFalse(self.sink.projects.filter(pk=p2.id).exists(), "only what the package offers")

    def test_matrix_change_opens_product_to_projects_on_that_package(self):
        extra = self._product("New Tap", self.cat)
        self.assertFalse(extra.projects.filter(pk=self.project.id).exists())
        r = self.office.patch("/api/office/matrix/", {"rows": [{
            "target_type": "product", "target_id": extra.id, "package_id": self.pkg.id, "state": "included"}]},
            format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(extra.projects.filter(pk=self.project.id).exists())

    def test_bulk_assign_needs_office_role(self):
        r = self.api.post("/api/office/contracts/bulk-assign/",
                          {"project_ids": [self.project.id], "package_id": self.pkg2.id}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_quick_product_creates_product_variants_and_matrix(self):
        r = self.office.post("/api/office/catalogue/quick-product/", {
            "name": "Mixer", "sku": "MX1", "phase": "internal", "selection_category": self.cat.id,
            "packages": {"luxury": {"state": "included"}, "premium": {"state": "upgrade", "price": "90"}},
            "finishes": [{"colour_finish": self.chrome.id}, {"colour_finish": self.black.id}],
        }, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        pid = r.data["id"]
        self.assertEqual(CatalogProductVariant.objects.filter(product_id=pid).count(), 2)
        cell = PackageAvailability.objects.get(package=self.pkg2, target_type="product", target_id=pid)
        self.assertEqual((cell.state, cell.upgrade_price_inc_gst), ("upgrade", Decimal("90")))
        self.assertTrue(CatalogProduct.objects.get(pk=pid).projects.filter(pk=self.project.id).exists(),
                        "luxury clients get the new product immediately")
        v = CatalogProductVariant.objects.filter(product_id=pid).first()
        self.assertTrue(PackageAvailability.objects.filter(package=self.pkg, target_type="variant", target_id=v.id).exists())

    def test_quick_product_is_atomic(self):
        r = self.office.post("/api/office/catalogue/quick-product/", {
            "name": "Bad", "phase": "internal", "packages": {"luxury": {"state": "bogus"}}}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertFalse(CatalogProduct.objects.filter(name="Bad").exists())

    def test_copy_package_scales_prices_without_overwriting(self):
        r = self.office.post("/api/office/matrix/copy-package/",
                             {"from_package": self.pkg.id, "to_package": self.pkg2.id, "percent": 10}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        cell = PackageAvailability.objects.get(package=self.pkg2, target_type="product", target_id=self.tap_b.id)
        self.assertEqual(cell.upgrade_price_inc_gst, Decimal("132.00"))
        _row(self.pkg2, "product", self.tap_b.id, "included")
        self.office.post("/api/office/matrix/copy-package/",
                         {"from_package": self.pkg.id, "to_package": self.pkg2.id}, format="json")
        cell.refresh_from_db()
        self.assertEqual(cell.state, "included")
