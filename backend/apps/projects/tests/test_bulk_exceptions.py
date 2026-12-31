from apps.projects.models import CatalogProduct, ProjectContractException
from apps.projects.pricing import active_contract
from apps.projects.tests.test_colour_matrix import ColourMatrixTests
from django.contrib.auth import get_user_model
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.projects.catalogue_views import BulkProjectExceptionView


class BulkExceptionTests(ColourMatrixTests):
    def test_exception_is_saved_once_per_target(self):
        product = CatalogProduct.objects.first()
        admin = get_user_model().objects.create_superuser("bulk_admin", "b@example.com", "x")
        for _ in range(2):
            request = APIRequestFactory().post("/", {
                "project_ids": [self.project.id], "product_ids": [product.id],
                "override": "included", "reason": "agreed"}, format="json")
            force_authenticate(request, admin)
            response = BulkProjectExceptionView.as_view()(request)
            self.assertEqual(response.data["projects"], 1, response.data)
        self.assertEqual(ProjectContractException.objects.filter(
            contract=active_contract(self.project), target_type="product", target_id=product.id).count(), 1)
