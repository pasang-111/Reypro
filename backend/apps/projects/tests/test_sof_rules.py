"""SOF = everything included & free (no gating). Internal = package matrix. Plus helpers."""
import base64
import io
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import Role, UserProfile
from apps.brands.models import CompanyBrand
from apps.core.image_utils import parse_image_value
from apps.projects.models import (
    CatalogProduct, CatalogProductVariant, ColourFinish, ColourGroup, InclusionPackage,
    ProjectContract, ReyproProject, SelectionCategory, SelectionCategoryItem, SystemSetting,
)

User = get_user_model()


class SofRulesTests(TestCase):
    def setUp(self):
        SystemSetting.set("gst_rate", "0.10", value_type="decimal")
        self.brand = CompanyBrand.objects.create(name="Co", slug="co-sof")
        sup = User.objects.create_user(username="s@sof.test", email="s@sof.test", password="x" * 12, is_staff=True)
        UserProfile.objects.update_or_create(user=sup, defaults={"role": Role.SUPERVISOR})
        cl = User.objects.create_user(username="c@sof.test", email="c@sof.test", password="x" * 12)
        UserProfile.objects.update_or_create(user=cl, defaults={"role": Role.CLIENT, "is_client": True})
        self.project = ReyproProject.objects.create(brand=self.brand, client=cl, title="Lot", inclusion_package="")
        pkg = InclusionPackage.objects.create(code="luxury", name="Luxury")
        ProjectContract.objects.create(project=self.project, inclusion_package=pkg, status="active", version=1)
        self.cat = SelectionCategory.objects.create(brand=self.brand, key="win", label="Windows", phase="sof")
        group = ColourGroup.objects.create(key="frames", name="Frames")
        group.categories.add(self.cat)
        self.black = ColourFinish.objects.create(group=group, name="Black", slug="black")
        self.white = ColourFinish.objects.create(group=group, name="White", slug="white")
        self.p = CatalogProduct.objects.create(
            brand=self.brand, name="Sliding window", sku="W1", phase="sof",
            selection_category=self.cat, is_active=True, unit_price=Decimal("999"))
        self.p.projects.add(self.project)
        for cf in (self.black, self.white):  # NO matrix rows at all
            CatalogProductVariant.objects.create(product=self.p, colour_finish=cf)
        self.api = APIClient()
        self.api.force_authenticate(sup)

    def test_sof_list_all_included_and_free(self):
        r = self.api.get(f"/api/supervisor/catalog-products/?phase=sof&project={self.project.id}")
        self.assertEqual(r.status_code, 200)
        row = r.json()[0]
        self.assertEqual(row["state"], "included")
        self.assertTrue(row["is_available"] if "is_available" in row else True)
        self.assertEqual(row["unit_price"], 0.0)
        self.assertEqual([f["name"] for f in row["finish_options"]], ["Black", "White"])
        self.assertTrue(all(f["state"] == "included" and f["unit_price"] == 0.0 for f in row["finish_options"]))

    def test_sof_submit_never_rejected_or_charged(self):
        r = self.api.post(f"/api/supervisor/projects/{self.project.id}/selections/bulk/", {"lines": [
            {"catalog_product": self.p.id, "name": self.p.name, "phase": "sof", "colour": "Black", "unit_price": 999},
        ]}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        item = SelectionCategoryItem.objects.get(pk=r.json()["ids"][0])
        self.assertEqual(float(item.unit_price), 0.0)
        self.assertEqual(item.price_state, "included")
        self.assertEqual(item.colour_finish_id, self.black.id)

    def test_assign_products_command(self):
        other = ReyproProject.objects.create(brand=self.brand, client=self.project.client, title="Lot 2",
                                             inclusion_package="")
        call_command("assign_products", project=other.id, phase="sof", stdout=io.StringIO())
        self.assertTrue(self.p.projects.filter(pk=other.pk).exists())

    def test_upload_is_downscaled(self):
        from PIL import Image
        import random
        img = Image.new("RGB", (3200, 2400))
        img.putdata([(random.randint(0, 255), random.randint(0, 255), 0) for _ in range(3200 * 2400)])
        buf = io.BytesIO()
        img.save(buf, "PNG")
        raw = buf.getvalue()
        data_url = "data:image/png;base64," + base64.b64encode(raw).decode()
        # tiny cap raise: the test image is > 10MB as PNG noise, so use a JPEG source instead
        buf = io.BytesIO(); img.save(buf, "JPEG", quality=95)
        data_url = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
        kind, f = parse_image_value(data_url)
        self.assertEqual(kind, "file")
        out = Image.open(io.BytesIO(f.read()))
        self.assertLessEqual(max(out.size), 1600)
        self.assertLess(f.size, len(buf.getvalue()))
