from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.projects.catalogue_views import ProductInsightsView


class ProductInsightsTests(TestCase):
    def test_endpoint_runs_for_admin(self):
        admin = get_user_model().objects.create_superuser("insight_admin", "a@example.com", "x")
        request = APIRequestFactory().get("/")
        force_authenticate(request, admin)
        self.assertEqual(ProductInsightsView.as_view()(request).status_code, 200)
