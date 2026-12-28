"""Price → client signs → Approved Docs approved → invoice."""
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

    def test_signature_alone_does_not_invoice_and_docs_approval_does(self):
        for api, action in ((self.api, "submit"), (self.office, "approve"), (self.api, "client_sign")):
            self.lifecycle(api, action)
        self.assertFalse(ProjectInvoice.objects.exists())
        early = self.office.post(f"{self.url}/invoices/", {"phase": "internal"}, format="json")
        self.assertEqual(early.status_code, 400)
        self.approve_up_to_docs()
        self.assertEqual(float(ProjectInvoice.objects.get().total_incl_gst), 300.0)
        self.assertEqual(SelectionPhaseRun.objects.get(project=self.project, phase="internal").status,
                         "awaiting_payment")

    def test_signature_after_docs_invoices_at_once(self):
        self.approve_up_to_docs()
        self.assertFalse(ProjectInvoice.objects.exists())
        for api, action in ((self.api, "submit"), (self.office, "approve"), (self.api, "client_sign")):
            self.lifecycle(api, action)
        self.assertEqual(ProjectInvoice.objects.count(), 1)

    def test_force_advance_of_docs_invoices_signed_work(self):
        for api, action in ((self.api, "submit"), (self.office, "approve"), (self.api, "client_sign")):
            self.lifecycle(api, action)
        self.assertEqual(self.review("approved_docs", "override").status_code, 200)
        self.assertEqual(ProjectInvoice.objects.count(), 1)

    def test_unsigned_upgrades_cannot_be_stage_approved(self):
        self.lifecycle(self.api, "submit")
        ApprovalStage.objects.filter(project=self.project, stage_key__in=[
            "onboarding", "tender_contract", "sof_external"]).update(status="approved")
        r = self.review("harvey_norman")
        self.assertEqual(r.status_code, 400)
        self.assertIn("sign", r.data["detail"])
