"""Every selection action emails both the client and the admin, once each."""
from django.contrib.auth import get_user_model
from django.core import mail
from django.test import override_settings
from rest_framework.test import APIClient

from apps.projects.models import ProjectDocument

from .test_cart_inclusions import CartBase

User = get_user_model()


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class ActionMailTests(CartBase):
    def setUp(self):
        super().setUp()
        self.admin = User.objects.create_superuser(username="boss@t.au", email="boss@t.au", password="x" * 12)
        self.office = APIClient()
        self.office.force_authenticate(self.admin)
        mail.outbox.clear()

    def assert_both(self, response):
        self.assertLess(response.status_code, 300, getattr(response, "data", None))
        self.assertEqual(sorted(m.to[0] for m in mail.outbox), ["boss@t.au", "c@cart.test"],
                         [m.subject for m in mail.outbox])
        mail.outbox.clear()

    def test_cart_add_change_remove(self):
        added = self.add(self.sink)
        self.assert_both(added)
        url = f"{self.base}/cart/{added.data['added']['id']}/"
        self.assert_both(self.api.patch(url, {"quantity": 3}, format="json"))
        self.assert_both(self.api.delete(url))

    def test_submit_and_every_stage_review(self):
        self.add(self.sink)
        self.project.approval_stages.filter(stage_key="sof_external").update(status="approved")
        mail.outbox.clear()
        self.assert_both(self.api.post(f"{self.base}/cart/checkout/", {}, format="json"))
        stage = self.project.approval_stages.get(stage_key="harvey_norman")
        for action in ("reject", "lock", "reopen", "override"):
            with self.subTest(action):
                self.assert_both(self.office.post(
                    f"/api/supervisor/stages/{stage.id}/review/",
                    {"action": action, "feedback": "note"}, format="json"))

    def test_failed_action_sends_nothing(self):
        self.api.post(f"{self.base}/cart/add/", {}, format="json")
        self.assertEqual(mail.outbox, [])

    def test_hidden_document_never_reaches_client(self):
        ProjectDocument.objects.create(project=self.project, title="margins", is_client_visible=False)
        self.assertNotIn("c@cart.test", [m.to[0] for m in mail.outbox])
