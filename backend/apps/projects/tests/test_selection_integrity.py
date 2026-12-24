"""
PART J (M2) — Selection integrity: server-authoritative price, availability on write,
phase pricing_mode, variation_breakdown filter.
"""
from decimal import Decimal
from django.test import TestCase
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.accounts.models import UserProfile, Role
from apps.brands.models import CompanyBrand
from apps.projects.models import (
    ReyproProject, InclusionPackage, ProjectContract, PackageAvailability,
    SystemSetting, CatalogProduct, SelectionCategory, SelectionCategoryItem,
    ProjectWorkflow, ProjectPhase, WorkflowTemplate, PhaseDefinition,
)
from apps.projects.pricing import (
    resolve_selection, variation_breakdown, phase_pricing_mode, apply_resolved_price,
)

User = get_user_model()


class SelectionIntegrityBase(TestCase):
    def setUp(self):
        SystemSetting.set("gst_rate", "0.10", value_type="decimal")
        SystemSetting.set("currency", "AUD")
        self.brand = CompanyBrand.objects.create(name="Test Co", slug="testco-si")
        self.client_user = User.objects.create_user(
            username="client@si.test", email="client@si.test", password="x" * 12
        )
        UserProfile.objects.update_or_create(user=self.client_user, defaults={"role": Role.CLIENT, "is_client": True})
        self.project = ReyproProject.objects.create(
            brand=self.brand, client=self.client_user, title="Lot SI", inclusion_package=""
        )
        # Unlock selection phases so client writes are not blocked by sequential gates
        from apps.projects.models import ApprovalStage
        for key in ("sof_external", "harvey_norman", "window_selection"):
            st, _ = ApprovalStage.objects.get_or_create(
                project=self.project, stage_key=key,
                defaults={"status": "pending", "is_locked": False, "lock_override": "unlocked"},
            )
            ApprovalStage.objects.filter(pk=st.pk).update(
                is_locked=False, lock_override="unlocked", status="pending"
            )
        self.pkg = InclusionPackage.objects.create(
            code="essential", name="Essential", sort_order=1
        )
        self.contract = ProjectContract.objects.create(
            project=self.project,
            inclusion_package=self.pkg,
            status="active",
            version=1,
        )
        self.project.inclusion_package = "essential"
        self.project.save(update_fields=["inclusion_package"])

        self.cat_internal = SelectionCategory.objects.create(
            brand=self.brand, key="kitchen", label="Kitchen", phase="internal", is_active=True
        )
        self.cat_sof = SelectionCategory.objects.create(
            brand=self.brand, key="sof-ext", label="SOF", phase="sof", is_active=True
        )

        self.prod_upgrade = CatalogProduct.objects.create(
            brand=self.brand, name="Upgrade Tap", sku="TAP-UP", phase="internal",
            selection_category=self.cat_internal, is_active=True, unit_price=Decimal("999.00"),
        )
        self.prod_included = CatalogProduct.objects.create(
            brand=self.brand, name="Included Tap", sku="TAP-IN", phase="internal",
            selection_category=self.cat_internal, is_active=True, unit_price=Decimal("50.00"),
        )
        self.prod_unavail = CatalogProduct.objects.create(
            brand=self.brand, name="Hidden Tap", sku="TAP-NO", phase="internal",
            selection_category=self.cat_internal, is_active=True, unit_price=Decimal("200.00"),
        )
        self.prod_sof = CatalogProduct.objects.create(
            brand=self.brand, name="Brick Finish", sku="BRK-1", phase="sof",
            selection_category=self.cat_sof, is_active=True, unit_price=Decimal("300.00"),
        )

        PackageAvailability.objects.create(
            package=self.pkg, target_type="product", target_id=self.prod_upgrade.id,
            state="upgrade", upgrade_price_inc_gst=Decimal("120.00"),
        )
        PackageAvailability.objects.create(
            package=self.pkg, target_type="product", target_id=self.prod_included.id,
            state="included", upgrade_price_inc_gst=None,
        )
        PackageAvailability.objects.create(
            package=self.pkg, target_type="product", target_id=self.prod_sof.id,
            state="upgrade", upgrade_price_inc_gst=Decimal("80.00"),
        )
        # prod_unavail: no matrix row => UNAVAILABLE

        # Project-scoped catalogue assignment (authoritative availability gate)
        for p in (self.prod_upgrade, self.prod_included, self.prod_unavail, self.prod_sof):
            p.projects.add(self.project)

        # Workflow phases with pricing_mode
        tpl = WorkflowTemplate.objects.create(
            brand=self.brand, name="Default SI", status="published", is_default=True
        )
        PhaseDefinition.objects.create(
            template=tpl, key="sof", label="SOF", sort_order=1, kind="selection",
            pricing_mode="none",
        )
        PhaseDefinition.objects.create(
            template=tpl, key="internal", label="Internal", sort_order=2, kind="selection",
            pricing_mode="package_priced",
        )
        # no windows PhaseDefinition — folded into SOF
        wf = ProjectWorkflow.objects.create(
            project=self.project, template=tpl, template_version=tpl.version
        )
        ProjectPhase.objects.create(
            workflow=wf, key="sof", label="SOF", sort_order=1, pricing_mode="none", status="open"
        )
        ProjectPhase.objects.create(
            workflow=wf, key="internal", label="Internal", sort_order=2,
            pricing_mode="package_priced", status="open",
        )
        # windows is not a separate selection phase (folds into SOF)

        self.api = APIClient()
        self.api.force_authenticate(user=self.client_user)


class ResolverPriceOnWriteTests(SelectionIntegrityBase):
    def test_forged_unit_price_ignored(self):
        """Client-sent unit_price must not be stored; resolver price wins."""
        r = self.api.post(
            f"/api/client/projects/{self.project.id}/selections/",
            {
                "catalog_product": self.prod_upgrade.id,
                "phase": "internal",
                "unit_price": "1.00",  # forged
                "name": "Ignored Name",
                "supplier": "Evil Co",
                "product_code": "HACK",
            },
            format="json",
        )
        self.assertIn(r.status_code, (200, 201), r.data)
        item = SelectionCategoryItem.objects.get(project=self.project, catalog_product=self.prod_upgrade)
        self.assertEqual(Decimal(str(item.unit_price)), Decimal("120.00"))
        self.assertEqual(item.price_state, "upgrade")
        self.assertNotEqual(item.supplier, "Evil Co")
        self.assertEqual(item.name, "Upgrade Tap")  # catalogue name

    def test_unavailable_rejected_no_line(self):
        before = SelectionCategoryItem.objects.filter(project=self.project).count()
        r = self.api.post(
            f"/api/client/projects/{self.project.id}/selections/",
            {"catalog_product": self.prod_unavail.id, "phase": "internal"},
            format="json",
        )
        self.assertEqual(r.status_code, 422, r.data)
        self.assertEqual(
            SelectionCategoryItem.objects.filter(project=self.project).count(), before
        )

    def test_no_contract_rejected(self):
        self.contract.status = "draft"
        self.contract.save(update_fields=["status"])
        r = self.api.post(
            f"/api/client/projects/{self.project.id}/selections/",
            {"catalog_product": self.prod_included.id, "phase": "internal"},
            format="json",
        )
        self.assertIn(r.status_code, (403, 422), r.data)

    def test_included_price_zero(self):
        r = self.api.post(
            f"/api/client/projects/{self.project.id}/selections/",
            {"catalog_product": self.prod_included.id, "phase": "internal"},
            format="json",
        )
        self.assertIn(r.status_code, (200, 201), r.data)
        item = SelectionCategoryItem.objects.get(catalog_product=self.prod_included)
        self.assertEqual(Decimal(str(item.unit_price or 0)), Decimal("0"))
        self.assertEqual(item.price_state, "included")


class PhasePricingModeTests(SelectionIntegrityBase):
    def test_phase_pricing_mode_lookup(self):
        self.assertEqual(phase_pricing_mode(self.project, "sof"), "none")
        self.assertEqual(phase_pricing_mode(self.project, "internal"), "package_priced")
        self.assertEqual(phase_pricing_mode(self.project, "windows"), "none")  # alias → sof

    def test_sof_upgrade_is_priced(self):
        """SOF is open and free, except items the package marks as upgrades."""
        r = self.api.post(
            f"/api/client/projects/{self.project.id}/selections/",
            {"catalog_product": self.prod_sof.id, "phase": "sof"},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["price_state"], "upgrade")
        self.assertEqual(r.data["unit_price"], "80.00")

    def test_non_priced_included_stores_zero(self):
        # Mark SOF product as included so it can be saved
        PackageAvailability.objects.filter(
            package=self.pkg, target_type="product", target_id=self.prod_sof.id
        ).update(state="included", upgrade_price_inc_gst=None)
        r = self.api.post(
            f"/api/client/projects/{self.project.id}/selections/",
            {"catalog_product": self.prod_sof.id, "phase": "sof"},
            format="json",
        )
        self.assertIn(r.status_code, (200, 201), r.data)
        item = SelectionCategoryItem.objects.get(catalog_product=self.prod_sof)
        self.assertEqual(Decimal(str(item.unit_price or 0)), Decimal("0"))

    def test_variation_breakdown_excludes_non_priced(self):
        # Internal upgrade line
        self.api.post(
            f"/api/client/projects/{self.project.id}/selections/",
            {"catalog_product": self.prod_upgrade.id, "phase": "internal"},
            format="json",
        )
        # Force a legacy non-zero SOF line into DB (simulates old data)
        SelectionCategoryItem.objects.create(
            project=self.project,
            name="Legacy SOF",
            phase="sof",
            selection_category=self.cat_sof,
            unit_price=Decimal("500.00"),
            quantity=1,
            catalog_product=self.prod_sof,
        )
        bd = variation_breakdown(self.project)
        names = [m["name"] for m in bd["model_lines"]]
        self.assertIn("Upgrade Tap", names)
        self.assertNotIn("Legacy SOF", names)
        self.assertEqual(Decimal(str(bd["model_total"])), Decimal("120.00"))


class DisplayMatchesStoredTests(SelectionIntegrityBase):
    def test_list_price_matches_stored_line(self):
        r = self.api.post(
            f"/api/client/projects/{self.project.id}/selections/",
            {"catalog_product": self.prod_upgrade.id, "phase": "internal"},
            format="json",
        )
        self.assertIn(r.status_code, (200, 201), r.data)
        stored = SelectionCategoryItem.objects.get(catalog_product=self.prod_upgrade)
        resolved = resolve_selection(self.project, product=self.prod_upgrade)
        self.assertEqual(
            Decimal(str(stored.unit_price)),
            Decimal(str(resolved["unit_price_inc_gst"])),
        )
        bd = variation_breakdown(self.project)
        line = next(m for m in bd["model_lines"] if m["id"] == stored.id)
        self.assertEqual(Decimal(str(line["unit"])), Decimal(str(stored.unit_price)))
