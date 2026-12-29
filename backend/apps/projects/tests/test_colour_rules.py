"""Mandatory colour consistency and office exceptions."""
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.projects.models import ProjectInvoice

from .test_cart_inclusions import CartBase


class ColourRuleTests(CartBase):
    def setUp(self):
        super().setUp()
        boss = get_user_model().objects.create_superuser(username="cr@t.au", email="cr@t.au", password="x" * 12)
        self.office = APIClient()
        self.office.force_authenticate(boss)
        self.office_url = f"/api/office/projects/{self.project.pk}"
        r = self.api.post(f"{self.base}/colours/select/", {"colour_finish_id": self.chrome.id}, format="json")
        self.assertEqual(r.status_code, 200)

    def checkout(self):
        return self.api.post(f"{self.base}/cart/checkout/", {}, format="json")

    def lifecycle(self, api, action):
        return api.post(f"{self.office_url}/selection-lifecycle/",
                        {"action": action, "phase": "internal", "typed_name": "C"}, format="json")

    def test_mixed_colour_cannot_be_submitted(self):
        self.add(self.tap_a, colour_finish=self.black.id)
        r = self.checkout()
        self.assertEqual(r.status_code, 400)
        self.assertIn("Colours must match", str(r.data))

    def test_matching_colour_submits(self):
        self.add(self.tap_a)
        self.assertEqual(self.checkout().status_code, 200)

    def test_exception_needs_reason_and_charges_the_colour_once(self):
        self.add(self.tap_a)
        self.assertEqual(self.checkout().status_code, 200)
        line = self.project.selection_items.get()
        url = f"{self.office_url}/pricing/{line.pk}/colour-exception/"
        self.assertEqual(self.office.post(url, {"colour_finish_id": self.black.id}, format="json").status_code, 400)
        self.assertEqual(self.api.post(url, {"colour_finish_id": self.black.id, "reason": "x"},
                                       format="json").status_code, 403)
        r = self.office.post(url, {"colour_finish_id": self.black.id, "reason": "Feature tap"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(self.lifecycle(self.office, "approve").status_code, 200)
        self.assertEqual(self.lifecycle(self.api, "client_sign").status_code, 200)
        self.assertEqual(float(ProjectInvoice.objects.get().total_incl_gst), 550.0)
