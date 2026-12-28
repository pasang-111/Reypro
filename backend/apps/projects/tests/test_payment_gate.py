"""Commencement Letter is blocked while upgrades are unpaid."""
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.accounts.models import Role, UserProfile
from apps.projects.models import ApprovalStage, ProjectInvoice

from .test_cart_inclusions import CartBase
from . import test_invoice_after_docs as docs

BEFORE = ["onboarding", "tender_contract", "sof_external", "harvey_norman", "approved_docs"]


class PaymentGateTests(CartBase):
    def setUp(self):
        super().setUp()
        boss = get_user_model().objects.create_superuser(username="d@t.au", email="d@t.au", password="x" * 12)
        self.office = APIClient()
        self.office.force_authenticate(boss)
        self.url = f"/api/office/projects/{self.project.pk}"
        self.project.ensure_approval_stages()
        line = self.add(self.sink).data["added"]["id"]
        self.office.patch(f"{self.url}/pricing/{line}/", {"quantity": 2, "unit_price": "150"}, format="json")

    lifecycle = docs.InvoiceAfterDocsTests.lifecycle
    review = docs.InvoiceAfterDocsTests.review
    approve_up_to_docs = docs.InvoiceAfterDocsTests.approve_up_to_docs

    def invoiced(self):
        for api, action in ((self.api, "submit"), (self.office, "approve"), (self.api, "client_sign")):
            self.lifecycle(api, action)
        self.approve_up_to_docs()
        return ProjectInvoice.objects.get()

    def commence(self, action="approve", api=None, **extra):
        stage = ApprovalStage.objects.get(project=self.project, stage_key="commencement_letter")
        return (api or self.office).post(
            f"/api/supervisor/stages/{stage.pk}/review/", {"action": action, **extra}, format="json")

    def test_unpaid_blocks_approve_and_force_advance(self):
        invoice = self.invoiced()
        for action in ("approve", "override"):
            r = self.commence(action)
            self.assertEqual(r.status_code, 400)
            self.assertIn(invoice.invoice_number, r.data["detail"])
        later = ApprovalStage.objects.get(project=self.project, stage_key="handover")
        r = self.office.post(f"/api/supervisor/stages/{later.pk}/review/", {"action": "override"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_part_payment_still_blocks_and_full_payment_opens(self):
        url = f"/api/office/invoices/{self.invoiced().pk}/payments/"
        self.office.post(url, {"amount": "100"}, format="json")
        self.assertEqual(self.commence().status_code, 400)
        self.office.post(url, {"amount": "200"}, format="json")
        r = self.commence()
        self.assertEqual(r.status_code, 200, r.data)

    def test_admin_exception_needs_a_reason(self):
        self.invoiced()
        self.assertEqual(self.commence(exception_reason="  ").status_code, 400)
        r = self.commence(exception_reason="Paying at settlement")
        self.assertEqual(r.status_code, 200, r.data)

    def test_coordinator_cannot_allow_exception(self):
        self.invoiced()
        user = get_user_model().objects.create_user(username="co@t.au", email="co@t.au", password="x" * 12)
        UserProfile.objects.update_or_create(user=user, defaults={"role": Role.COORDINATOR})
        self.project.selection_coordinator = user
        self.project.save()
        self.office.force_authenticate(user)
        r = self.commence(exception_reason="Please")
        self.assertIn(r.status_code, (400, 403), r.data)
        self.assertFalse(ApprovalStage.objects.filter(
            project=self.project, stage_key="commencement_letter", status="approved").exists())
