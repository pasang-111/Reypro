"""Colour selection drives product inclusion/pricing via the price matrix."""
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase

from apps.accounts.models import Role, UserProfile
from apps.brands.models import CompanyBrand
from apps.projects.models import (
    CatalogProduct, CatalogProductVariant, ColourFinish, ColourGroup, InclusionPackage,
    PackageAvailability, ProjectContract, ReyproProject, SelectionCategory,
    SelectionCategoryItem, SystemSetting,
)
from apps.projects.pricing import (
    confirm_colour, resolve_model_price, resolve_selection, variation_breakdown,
    project_confirmed_colours,
)

User = get_user_model()


class ColourMatrixTests(TestCase):
    def setUp(self):
        SystemSetting.set("gst_rate", "0.10", value_type="decimal")
        self.brand = CompanyBrand.objects.create(name="Co", slug="co-cm")
        u = User.objects.create_user(username="c@cm.test", email="c@cm.test", password="x" * 12)
        UserProfile.objects.update_or_create(user=u, defaults={"role": Role.CLIENT, "is_client": True})
        self.project = ReyproProject.objects.create(brand=self.brand, client=u, title="Lot", inclusion_package="")
        self.pkg = InclusionPackage.objects.create(code="luxury", name="Luxury")
        ProjectContract.objects.create(project=self.project, inclusion_package=self.pkg, status="active", version=1)
        self.cat = SelectionCategory.objects.create(brand=self.brand, key="tap", label="Tapware", phase="internal")
        self.group = ColourGroup.objects.create(key="tapware", name="Tapware")
        self.group.categories.add(self.cat)
        self.black = ColourFinish.objects.create(group=self.group, name="Matte Black", slug="black")
        self.chrome = ColourFinish.objects.create(group=self.group, name="Chrome", slug="chrome")
        self.gold = ColourFinish.objects.create(group=self.group, name="Gold", slug="gold")
        self.prods = [
            CatalogProduct.objects.create(brand=self.brand, name=f"Tap {i}", sku=f"T{i}", phase="internal",
                                          selection_category=self.cat, is_active=True)
            for i in range(3)
        ]
        self._row("colour", self.chrome.id, "included")
        self._row("colour", self.black.id, "upgrade", "550")
        self._row("colour", self.gold.id, "unavailable")
        for p in self.prods:
            self._row("product", p.id, "included")

    def _row(self, t, i, state, price=None):
        PackageAvailability.objects.update_or_create(
            package=self.pkg, target_type=t, target_id=i,
            defaults={"state": state, "upgrade_price_inc_gst": Decimal(price) if price else None})

    def test_included_colour_keeps_product_included(self):
        r = resolve_selection(self.project, product=self.prods[0], colour=self.chrome)
        self.assertEqual(r["effective_state"], "included")
        self.assertEqual(r["unit_price_inc_gst"], 0.0)

    def test_upgrade_colour_flags_every_product_with_lump_sum(self):
        for p in self.prods:
            r = resolve_selection(self.project, product=p, colour=self.black)
            self.assertEqual(r["effective_state"], "upgrade")
            self.assertEqual(r["colour_lump_sum"], 550.0)
            self.assertEqual(r["unit_price_inc_gst"], 0.0)  # lump sum is per group, not per product

    def test_unavailable_colour_blocks_all_products(self):
        for p in self.prods:
            self.assertEqual(resolve_selection(self.project, product=p, colour=self.gold)["state"], "unavailable")

    def test_colour_without_matrix_row_follows_the_product_free(self):
        silver = ColourFinish.objects.create(group=self.group, name="Silver", slug="silver")
        r = resolve_selection(self.project, product=self.prods[0], colour=silver)
        self.assertEqual((r["effective_state"], r["colour_lump_sum"]), ("included", 0.0))

    def test_product_unavailable_regardless_of_colour(self):
        self._row("product", self.prods[0].id, "unavailable")
        self.assertEqual(resolve_selection(self.project, product=self.prods[0], colour=self.chrome)["state"], "unavailable")

    def test_marketplace_colour_by_id_and_name(self):
        self.assertEqual(resolve_model_price(self.prods[1], "luxury", colour_name="Matte Black", project=self.project)["effective_state"], "upgrade")
        self.assertEqual(resolve_model_price(self.prods[1], "luxury", colour_name=str(self.gold.id), project=self.project)["state"], "unavailable")

    def test_variant_colour_auto_selected_and_model_price_added(self):
        v = CatalogProductVariant.objects.create(product=self.prods[2], colour_finish=self.black)
        self._row("variant", v.id, "upgrade", "120")
        r = resolve_selection(self.project, product=self.prods[2], colour=self.black)
        self.assertEqual(r["variant_id"], v.id)
        self.assertEqual(r["unit_price_inc_gst"], 120.0)
        self.assertEqual(r["colour_lump_sum"], 550.0)

    def test_confirm_colour_reprices_existing_lines_and_invoices_lump_once(self):
        items = [SelectionCategoryItem.objects.create(
            project=self.project, name=p.name, catalog_product=p, selection_category=self.cat) for p in self.prods]
        res = confirm_colour(self.project, self.black.id)
        self.assertEqual(len(res["repriced_items"]), 3)
        for it in items:
            it.refresh_from_db()
            self.assertEqual(it.colour_finish_id, self.black.id)
        vb = variation_breakdown(self.project)
        self.assertEqual(vb["colour_total"], 550.0)  # once, not x3
        conf = project_confirmed_colours(self.project)
        self.assertEqual(conf[0]["group_key"], "tapware")
        self.assertEqual(conf[0]["finish_id"], self.black.id)

    def test_cannot_confirm_unavailable_colour(self):
        with self.assertRaises(ValueError):
            confirm_colour(self.project, self.gold.id)


class LinkedGroupTests(ColourMatrixTests):
    def setUp(self):
        super().setUp()
        self.cat2 = SelectionCategory.objects.create(brand=self.brand, key="acc", label="Accessories", phase="internal")
        self.g2 = ColourGroup.objects.create(key="accessories", name="Accessories")
        self.g2.categories.add(self.cat2)
        self.g2.linked_groups.add(self.group)
        self.black2 = ColourFinish.objects.create(group=self.g2, name="Matte Black", slug="black")
        self._row("colour", self.black2.id, "upgrade", "550")

    def test_linked_groups_charge_colour_once_and_match_finish(self):
        res = confirm_colour(self.project, self.black.id)
        self.assertEqual(res["shared_with_groups"], ["Accessories"])
        self.assertEqual(variation_breakdown(self.project)["colour_total"], 550.0)
        self.assertEqual(len(project_confirmed_colours(self.project)), 2)

    def test_preview_lists_products_for_colour(self):
        from apps.projects.pricing import colour_preview
        # The preview mirrors what the client can really pick: products assigned to the project.
        for p in self.prods:
            p.projects.add(self.project)
        pv = colour_preview(self.project, self.black)
        self.assertEqual(pv["lump_sum"], 550.0)
        self.assertEqual(len(pv["products"]), 3)
        self.assertEqual(pv["totals"]["included"], 3)
        self.assertEqual(colour_preview(self.project, self.gold)["totals"]["unavailable"], 3)


def _approve_sof(project):
    """Internal colours open only after SOF is approved."""
    from apps.projects.models import ApprovalStage
    from apps.projects.phase_utils import PHASE_TO_STAGE
    ApprovalStage.objects.update_or_create(
        project=project, stage_key=PHASE_TO_STAGE["sof"], defaults={"status": "approved"})


_base_setup = ColourMatrixTests.setUp


def _setup_with_sof(self):
    _base_setup(self)
    _approve_sof(self.project)


ColourMatrixTests.setUp = _setup_with_sof
