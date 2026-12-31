from decimal import Decimal

from apps.projects.colour_rules import assert_consistent
from apps.projects.models import CatalogProduct, SelectionCategoryItem, SelectionUpgradeRequest
from apps.projects.pricing import confirm_colour
from apps.projects.tests.test_colour_matrix import ColourMatrixTests
from apps.projects.upgrade_requests import approve


class UpgradeRequestTests(ColourMatrixTests):
    def test_approved_request_keeps_office_price_and_passes_colour_check(self):
        product = CatalogProduct.objects.first()
        req = SelectionUpgradeRequest.objects.create(
            project=self.project, product=product, colour_finish=self.black)
        approve(req, Decimal("420.00"), None)
        req.refresh_from_db()
        assert_consistent(self.project, SelectionCategoryItem.objects.filter(pk=req.line_id))
        confirm_colour(self.project, self.black.id)
        self.assertEqual(SelectionCategoryItem.objects.get(pk=req.line_id).unit_price, Decimal("420.00"))
