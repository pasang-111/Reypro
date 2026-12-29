"""Price → office submits → client signs → invoice."""
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.projects.models import ApprovalStage, ProjectInvoice, SelectionPhaseRun

from .test_cart_inclusions import CartBase


class InvoiceAfterDocsTests(CartBase):
    def setUp(self):
        super().setUp()
        boss = get_user_model().objects.create_superuser(username="d@t.au", email="d@t.au", password="x" * 12)
        self.office = APIClient()
        self.office.force_authenticate(boss)
        self.url = f"/api/office/projects/{self.project.pk}"
        self.project.ensure_approval_stages()
        line = self.add(self.sink).data["added"]["id"]
        self.office.patch(f"{self.url}/pricing/{line}/", {"quantity": 2, "unit_price": "150"}, format="json")

    def lifecycle(self, api, action):
        r = api.post(f"{self.url}/selection-lifecycle/",
                     {"action": action, "phase": "internal", "typed_name": "C Client"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)

    def review(self, key, action="approve"):
        stage = ApprovalStage.objects.get(project=self.project, stage_key=key)
        return self.office.post(f"/api/supervisor/stages/{stage.pk}/review/", {"action": action}, format="json")

    def approve_up_to_docs(self):
        ApprovalStage.objects.filter(project=self.project, stage_key__in=[
            "onboarding", "tender_contract", "sof_external", "harvey_norman"]).update(status="approved")
        r = self.review("approved_docs")
        self.assertEqual(r.status_code, 200, r.data)

    def sign_flow(self):
        for api, action in ((self.api, "submit"), (self.office, "approve"), (self.api, "client_sign")):
            self.lifecycle(api, action)

    def run_status(self):
        return SelectionPhaseRun.objects.get(project=self.project, phase="internal").status

    def price_all(self, price):
        for line in self.project.selection_items.all():
            self.office.patch(f"{self.url}/pricing/{line.pk}/", {"unit_price": price}, format="json")

    def test_signature_raises_the_invoice_straight_away(self):
        self.lifecycle(self.api, "submit")
        self.lifecycle(self.office, "approve")
        self.assertFalse(ProjectInvoice.objects.exists())
        self.lifecycle(self.api, "client_sign")
        self.assertEqual(float(ProjectInvoice.objects.get().total_incl_gst), 300.0)
        self.assertEqual(self.run_status(), "awaiting_payment")
        self.approve_up_to_docs()
        self.assertEqual(ProjectInvoice.objects.count(), 1)

    def test_all_included_is_signed_and_invoiced_with_no_balance(self):
        self.price_all("0")
        self.lifecycle(self.api, "submit")
        self.lifecycle(self.office, "approve")
        self.assertEqual(self.run_status(), "awaiting_signature")
        self.lifecycle(self.api, "client_sign")
        inv = ProjectInvoice.objects.get()
        self.assertEqual((inv.status, float(inv.total_incl_gst), float(inv.balance_due)), ("paid", 0.0, 0.0))
        self.assertIn("(Included)", inv.lines.get().description)
        self.assertEqual(self.run_status(), "ready_to_order")
        seen = self.api.get(f"/api/client/projects/{self.project.pk}/invoices/")
        self.assertIn(inv.invoice_number, str(seen.data))

    def test_zero_invoice_does_not_block_a_later_upgrade(self):
        self.price_all("0")
        self.sign_flow()
        line = self.project.selection_items.get()
        line.selection_status, line.is_approved, line.unit_price = "draft", False, 90
        line.price_source = "manual"
        line.save()
        self.sign_flow()
        old, new = ProjectInvoice.objects.order_by("id")
        self.assertEqual((old.status, new.status, float(new.total_incl_gst)), ("void", "pending", 180.0))

    def test_stage_review_cannot_skip_an_all_included_signature(self):
        self.price_all("0")
        self.lifecycle(self.api, "submit")
        ApprovalStage.objects.filter(project=self.project, stage_key__in=[
            "onboarding", "tender_contract", "sof_external"]).update(status="approved")
        self.assertEqual(self.review("harvey_norman").status_code, 400)

    def test_client_sees_product_cards_to_sign(self):
        self.lifecycle(self.api, "submit")
        r = self.api.get(f"{self.url}/selection-lifecycle/?phase=internal")
        card = r.data["lines"][0]
        self.assertEqual((card["state"], card["quantity"], card["unit_price"]), ("upgrade", 2.0, 150.0))

    def test_unsigned_upgrades_cannot_be_stage_approved(self):
        self.lifecycle(self.api, "submit")
        ApprovalStage.objects.filter(project=self.project, stage_key__in=[
            "onboarding", "tender_contract", "sof_external"]).update(status="approved")
        r = self.review("harvey_norman")
        self.assertEqual(r.status_code, 400)
        self.assertIn("sign", r.data["detail"])

    def test_later_upgrade_gets_its_own_invoice(self):
        self.sign_flow()
        first = self.project.selection_items.get()
        second = self.project.selection_items.get()
        second.pk, second.selection_status, second.is_approved = None, "draft", False
        second.quantity, second.unit_price, second.price_source = 1, 40, "manual"
        second.save()
        self.sign_flow()
        a, b = ProjectInvoice.objects.order_by("id")
        self.assertEqual((float(a.total_incl_gst), float(b.total_incl_gst)), (300.0, 40.0))
        self.assertEqual([x.item_id for x in b.lines.all()], [second.pk])
        first.refresh_from_db()
        self.assertEqual(first.selection_status, "awaiting_payment")
        pay = lambda inv: self.office.post(
            f"/api/office/invoices/{inv.pk}/payments/", {"amount": str(inv.total_incl_gst)}, format="json")
        pay(b)
        self.assertEqual(self.run_status(), "awaiting_payment")
        pay(a)
        self.assertEqual(self.run_status(), "ready_to_order")

    def test_client_downloads_pdf_and_sees_payments(self):
        self.sign_flow()
        inv = ProjectInvoice.objects.get()
        self.office.post(f"/api/office/invoices/{inv.pk}/payments/", {"amount": "50"}, format="json")
        base = f"/api/client/projects/{self.project.pk}"
        pdf = self.api.get(f"{base}/invoices/{inv.pk}/pdf/")
        self.assertEqual((pdf.status_code, pdf.content[:4]), (200, b"%PDF"))
        data = self.api.get(f"{base}/payments/").data["invoices"][0]
        self.assertEqual(data["payments"][0]["amount"], 50.0)

    def test_package_prices_survive_later_product_edits(self):
        product = self.sink
        url = f"/api/office/catalogue/products/{product.pk}/packages/"
        code = self.office.get(url).data["packages"][0]["code"]
        r = self.office.put(url, {"packages": {code: {"state": "upgrade", "price": "75"}}}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.office.patch(f"/api/supervisor/catalog-products/{product.pk}/",
                          {"colour_options": ["Matte Black"], "unit_price": "999"}, format="json")
        after = self.office.get(url).data["packages"][0]
        self.assertEqual((after["state"], after["price"], after["varies"]), ("upgrade", 75.0, False))

    def test_command_invoices_older_signed_phases_once(self):
        from io import StringIO
        from django.core.management import call_command

        self.sign_flow()
        ProjectInvoice.objects.all().delete()  # as left by the old "wait for Approved Docs" rule
        SelectionPhaseRun.objects.filter(project=self.project).update(status="approved")
        out = StringIO()
        call_command("invoice_signed", stdout=out)
        self.assertIn("WOULD INVOICE", out.getvalue())
        self.assertFalse(ProjectInvoice.objects.exists())
        call_command("invoice_signed", "--apply", stdout=out)
        call_command("invoice_signed", "--apply", stdout=out)
        self.assertEqual(float(ProjectInvoice.objects.get().total_incl_gst), 300.0)
