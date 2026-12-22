"""Lists return every record on request, and staff pages don't query once per row."""
from django.contrib.auth import get_user_model
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from apps.accounts.models import Role, UserProfile
from apps.brands.models import CompanyBrand
from apps.projects.models import ApprovalStage, ReyproProject, SelectionCategoryItem

User = get_user_model()


class ListLoadingTests(TestCase):
    def setUp(self):
        self.brand = CompanyBrand.objects.create(name="Co", slug="co-list")
        admin = User.objects.create_user(username="a@l.test", email="a@l.test", password="x" * 12,
                                         is_staff=True, is_superuser=True)
        UserProfile.objects.update_or_create(user=admin, defaults={"role": Role.ADMIN})
        client = User.objects.create_user(username="c@l.test", email="c@l.test", password="x" * 12)
        UserProfile.objects.update_or_create(user=client, defaults={"role": Role.CLIENT, "is_client": True})
        for i in range(30):
            p = ReyproProject.objects.create(brand=self.brand, client=client, title=f"Lot {i}")
            ApprovalStage.objects.update_or_create(project=p, stage_key="sof_external",
                                                   defaults={"status": "submitted"})
            SelectionCategoryItem.objects.create(project=p, name="Brick", phase="sof", unit_price=2, quantity=3)
        self.api = APIClient()
        self.api.force_authenticate(admin)

    def test_page_size_reaches_records_past_25(self):
        url = "/api/supervisor/projects/"
        self.assertEqual(len(self.api.get(url).data["results"]), 25)
        self.assertEqual(len(self.api.get(url + "?page_size=200").data["results"]), 30)

    def test_approvals_queue_query_count_and_totals(self):
        with CaptureQueriesContext(connection) as q:
            res = self.api.get("/api/supervisor/approvals/?status=submitted")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data["results"]), 30)
        self.assertEqual(res.data["results"][0]["item_count"], 1)
        self.assertEqual(res.data["results"][0]["total_amount"], 6.0)
        self.assertLess(len(q), 15)

    def test_integrity_report_is_one_request(self):
        res = self.api.get("/api/office/reports/?kind=selection_integrity")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data["lines"]), 30)
        self.assertIn("project_title", res.data["lines"][0])
