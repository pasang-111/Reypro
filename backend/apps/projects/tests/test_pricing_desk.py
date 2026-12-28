from django.contrib.auth import get_user_model
from django.core import mail
from django.test import override_settings
from rest_framework.test import APIClient

from apps.projects.models import ApprovalStage, ProjectInvoice

from .test_cart_inclusions import CartBase


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class PricingDeskTests(CartBase):
    def test_office_prices_line_and_client_cannot_change_quantity(self):
        line = self.add(self.sink).data["added"]["id"]
        self.assertEqual(self.api.patch(f"{self.base}/cart/{line}/", {"quantity": 9}, format="json").status_code, 403)
        boss = get_user_model().objects.create_superuser(username="b@t.au", email="b@t.au", password="x" * 12)
        office = APIClient()
        office.force_authenticate(boss)
        url = f"/api/office/projects/{self.project.pk}/pricing/"
        r = office.patch(f"{url}{line}/", {"quantity": 3, "unit_price": "100"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        row = [x for p in r.data["phases"] for x in p["lines"] if x["id"] == line][0]
        self.assertEqual((row["quantity"], row["unit_price"], row["manual"]), (3.0, 100.0, True))
        self.assertEqual(sum(p["total"] for p in r.data["phases"]), 300.0)
        self.assertEqual(self.api.get(url).status_code, 403)
        self.assertFalse(ProjectInvoice.objects.exists())

    def test_price_sign_then_invoice_shows_to_office_and_client(self):
        ApprovalStage.objects.update_or_create(
            project=self.project, stage_key="approved_docs", defaults={"status": "approved"})
        line = self.add(self.sink).data["added"]["id"]
        boss = get_user_model().objects.create_superuser(username="b2@t.au", email="b2@t.au", password="x" * 12)
        office = APIClient()
        office.force_authenticate(boss)
        base = f"/api/office/projects/{self.project.pk}"
        office.patch(f"{base}/pricing/{line}/", {"quantity": 2, "unit_price": "150"}, format="json")
        for api, action in ((self.api, "submit"), (office, "approve"), (self.api, "client_sign")):
            r = api.post(f"{base}/selection-lifecycle/",
                         {"action": action, "phase": "internal", "typed_name": "C Client"}, format="json")
            self.assertEqual(r.status_code, 200, (action, r.data))
        invoice = ProjectInvoice.objects.get()
        self.assertEqual(float(invoice.total_incl_gst), 300.0)
        listed = office.get("/api/office/invoices/").data["results"]
        self.assertEqual([x["invoice_number"] for x in listed], [invoice.invoice_number])
        mine = self.api.get(f"/api/client/projects/{self.project.pk}/invoices/")
        self.assertIn(invoice.invoice_number, str(mine.data))
        pay = self.api.get(f"/api/client/projects/{self.project.pk}/payments/")
        self.assertEqual(pay.status_code, 200)
        self.assertIn(invoice.invoice_number, str(pay.data["invoices"]))

    def test_client_is_emailed_at_every_invoice_step(self):
        ApprovalStage.objects.update_or_create(
            project=self.project, stage_key="approved_docs", defaults={"status": "approved"})
        line = self.add(self.sink).data["added"]["id"]
        boss = get_user_model().objects.create_superuser(username="b3@t.au", email="b3@t.au", password="x" * 12)
        office = APIClient()
        office.force_authenticate(boss)
        base = f"/api/office/projects/{self.project.pk}"
        office.patch(f"{base}/pricing/{line}/", {"unit_price": "150"}, format="json")

        def client_mail(call):
            mail.outbox.clear()
            with self.captureOnCommitCallbacks(execute=True):
                response = call()
            self.assertLess(response.status_code, 300, response.data)
            return [m.subject for m in mail.outbox if m.to == ["c@cart.test"]]

        def step(api, action):
            return client_mail(lambda: api.post(
                f"{base}/selection-lifecycle/",
                {"action": action, "phase": "internal", "typed_name": "C"}, format="json"))

        self.assertTrue(step(self.api, "submit"))
        self.assertTrue(step(office, "approve"))
        signed = step(self.api, "client_sign")
        inv = ProjectInvoice.objects.get()
        self.assertIn(f"New invoice issued: {inv.invoice_number}", signed)
        pay = f"/api/office/invoices/{inv.pk}/payments/"
        for amount, title in (("50", "Part payment received"), ("100", "Payment received")):
            self.assertEqual(client_mail(lambda: office.post(pay, {"amount": amount}, format="json")),
                             [f"{title}: {inv.invoice_number}"])
