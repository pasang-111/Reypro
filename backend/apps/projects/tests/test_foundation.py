"""
M1/M2 foundation tests — empty system, setup, resolver, contract gate.
Test data only via factories inside the test DB. No seeding.
"""
from decimal import Decimal
from django.test import TestCase, override_settings
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.accounts.models import UserProfile, Role
from apps.brands.models import CompanyBrand
from apps.projects.models import (
    ReyproProject, InclusionPackage, ProjectContract, PackageAvailability,
    SystemSetting, CatalogProduct,
)
from apps.projects.pricing import (
    project_package, resolve_selection, active_contract, products_for_contract,
)

User = get_user_model()


class EmptySystemTests(TestCase):
    def test_no_packages_after_migrate(self):
        self.assertEqual(InclusionPackage.objects.count(), 0)
        self.assertEqual(ProjectContract.objects.count(), 0)
        self.assertEqual(PackageAvailability.objects.count(), 0)
        self.assertEqual(SystemSetting.objects.count(), 0)

    def test_project_package_none_without_contract(self):
        brand = CompanyBrand.objects.create(name="Test Co", slug="testco")
        user = User.objects.create_user(username="c@t.com", email="c@t.com", password="x"*12)
        UserProfile.objects.update_or_create(user=user, defaults={"role": Role.CLIENT, "is_client": True})
        project = ReyproProject.objects.create(
            brand=brand, client=user, title="Lot 1", inclusion_package=""
        )
        self.assertIsNone(project_package(project))
        self.assertIsNone(active_contract(project))
        self.assertEqual(products_for_contract(project).count(), 0)


@override_settings(SETUP_TOKEN="test-setup-token-abc")
class SetupEndpointTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_status_needs_setup_when_empty(self):
        r = self.client.get("/api/auth/setup/status/")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data["needs_setup"])

    def test_setup_creates_owner_once(self):
        r = self.client.post("/api/auth/setup/", {
            "token": "test-setup-token-abc",
            "email": "owner@example.com",
            "password": "securepass99",
            "first_name": "Owner",
        }, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertIn("access", r.data)
        self.assertEqual(User.objects.count(), 1)
        self.assertTrue(User.objects.get().is_superuser)
        # Second call blocked
        r2 = self.client.post("/api/auth/setup/", {
            "token": "test-setup-token-abc",
            "email": "other@example.com",
            "password": "securepass99",
        }, format="json")
        self.assertEqual(r2.status_code, 403)
        self.assertEqual(User.objects.count(), 1)

    def test_bad_token_rejected(self):
        r = self.client.post("/api/auth/setup/", {
            "token": "wrong",
            "email": "owner@example.com",
            "password": "securepass99",
        }, format="json")
        self.assertEqual(r.status_code, 403)


class ResolverTests(TestCase):
    def setUp(self):
        self.brand = CompanyBrand.objects.create(name="B", slug="b")
        self.user = User.objects.create_user(username="c@t.com", email="c@t.com", password="x"*12)
        UserProfile.objects.update_or_create(user=self.user, defaults={"role": Role.CLIENT, "is_client": True})
        self.project = ReyproProject.objects.create(
            brand=self.brand, client=self.user, title="P1", inclusion_package=""
        )
        self.pkg = InclusionPackage.objects.create(code="essential", name="Essential")
        self.product = CatalogProduct.objects.create(name="Basin Mixer", is_active=True)

    def test_unavailable_without_contract(self):
        r = resolve_selection(self.project, product=self.product)
        self.assertEqual(r["state"], "unavailable")
        self.assertIn("contract", r["message"].lower())

    def test_unavailable_without_matrix_row(self):
        SystemSetting.set("gst_rate", Decimal("0.10"), value_type="decimal")
        c = ProjectContract.objects.create(
            project=self.project, inclusion_package=self.pkg, status="draft", version=1
        )
        c.activate()
        r = resolve_selection(self.project, product=self.product)
        self.assertEqual(r["state"], "unavailable")

    def test_included_and_upgrade(self):
        SystemSetting.set("gst_rate", Decimal("0.10"), value_type="decimal")
        c = ProjectContract.objects.create(
            project=self.project, inclusion_package=self.pkg, status="draft", version=1
        )
        c.activate()
        PackageAvailability.objects.create(
            package=self.pkg, target_type="product", target_id=self.product.id,
            state="included", upgrade_price_inc_gst=None,
        )
        r = resolve_selection(self.project, product=self.product)
        self.assertEqual(r["state"], "included")
        self.assertEqual(r["unit_price_inc_gst"], 0.0)

        PackageAvailability.objects.filter(package=self.pkg, target_id=self.product.id).update(
            state="upgrade", upgrade_price_inc_gst=Decimal("150.00")
        )
        r2 = resolve_selection(self.project, product=self.product)
        self.assertEqual(r2["state"], "upgrade")
        self.assertEqual(r2["unit_price_inc_gst"], 150.0)

    def test_project_package_from_contract_not_mirror(self):
        SystemSetting.set("gst_rate", Decimal("0.10"), value_type="decimal")
        self.project.inclusion_package = "luxury"  # stale mirror must not win
        self.project.save()
        self.assertIsNone(project_package(self.project))
        c = ProjectContract.objects.create(
            project=self.project, inclusion_package=self.pkg, status="draft", version=1
        )
        c.activate()
        self.assertEqual(project_package(self.project), "essential")
        self.assertEqual(self.project.inclusion_package, "essential")
