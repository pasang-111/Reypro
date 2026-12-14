import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.accounts.models import Role, User, UserProfile
from apps.brands.models import CompanyBrand
from apps.projects.models import AuditLog, ClientContribution, Notification, ProjectDocument, ReyproProject

MEDIA = tempfile.mkdtemp()


@override_settings(MEDIA_ROOT=MEDIA)
class ContributionTests(APITestCase):
    def setUp(self):
        brand = CompanyBrand.objects.create(name="B", slug="b")
        self.client_user = User.objects.create_user(email="c@x.test", password="x" * 12)
        UserProfile.objects.update_or_create(user=self.client_user, defaults={"role": Role.CLIENT, "is_client": True})
        self.other = User.objects.create_user(email="o@x.test", password="x" * 12)
        self.staff = User.objects.create_user(email="s@x.test", password="x" * 12, is_staff=True)
        self.project = ReyproProject.objects.create(brand=brand, client=self.client_user, title="Lot 9", site_supervisor=self.staff)
        self.project.ensure_approval_stages()
        self.url = f"/api/client/projects/{self.project.pk}/contributions/"

    def _post(self, **extra):
        data = {"phase_key": "onboarding", "title": "Kitchen idea", "body": "Island bench please", **extra}
        return self.client.post(self.url, data, format="multipart")

    def test_client_creates_with_file_audit_and_notification(self):
        self.client.force_authenticate(self.client_user)
        img = SimpleUploadedFile("kitchen.jpg", b"\xff\xd8\xff", content_type="image/jpeg")
        r = self._post(files=img)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.data["files"][0]["file_type"], "image")
        self.assertTrue(AuditLog.objects.filter(action="contribution.created", entity_type="ClientContribution").exists())
        self.assertTrue(Notification.objects.filter(user=self.staff, kind="client_contribution").exists())

    def test_never_advances_workflow(self):
        self.client.force_authenticate(self.client_user)
        before = list(self.project.approval_stages.values_list("stage_key", "status"))
        self._post(phase_key="handover")
        self.assertEqual(before, list(self.project.approval_stages.values_list("stage_key", "status")))

    def test_rejects_bad_phase_empty_and_bad_file(self):
        self.client.force_authenticate(self.client_user)
        self.assertEqual(self._post(phase_key="nope").status_code, 400)
        self.assertEqual(self.client.post(self.url, {"phase_key": "onboarding"}, format="multipart").status_code, 400)
        bad = SimpleUploadedFile("evil.exe", b"MZ")
        self.assertEqual(self._post(files=bad).status_code, 400)

    def test_other_users_cannot_see_or_post(self):
        self.client.force_authenticate(self.client_user)
        self._post()
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(self.url).status_code, 404)
        self.assertEqual(self._post().status_code, 404)

    def test_clients_cannot_use_office_endpoints(self):
        self.client.force_authenticate(self.client_user)
        self.assertEqual(self.client.get("/api/office/contributions/").status_code, 403)

    def test_staff_hide_and_internal_note_not_leaked(self):
        self.client.force_authenticate(self.client_user)
        cid = self._post().data["id"]
        self.client.force_authenticate(self.staff)
        r = self.client.patch(f"/api/office/contributions/{cid}/", {"is_admin_hidden": True, "internal_note": "chase"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.client.force_authenticate(self.client_user)
        self.assertEqual(self.client.get(self.url).data, [])          # hidden from client
        self.client.force_authenticate(self.staff)
        self.assertEqual(self.client.get("/api/office/contributions/?state=hidden").data[0]["internal_note"], "chase")
        self.client.force_authenticate(self.client_user)
        self._post()
        self.assertNotIn("internal_note", self.client.get(self.url).data[0])

    def test_convert_to_document_once(self):
        self.client.force_authenticate(self.client_user)
        f = SimpleUploadedFile("plan.pdf", b"%PDF-1.4", content_type="application/pdf")
        cid = self._post(files=f, phase_key="tender_contract").data["id"]
        self.client.force_authenticate(self.staff)
        r = self.client.post(f"/api/office/contributions/{cid}/convert/")
        self.assertEqual(r.status_code, 200, r.content)
        doc = ProjectDocument.objects.get(pk=r.data["document_ids"][0])
        self.assertEqual(doc.stage_key, "tender_contract")
        self.assertEqual(self.client.post(f"/api/office/contributions/{cid}/convert/").status_code, 409)
        # client can no longer withdraw an adopted item
        self.client.force_authenticate(self.client_user)
        self.assertEqual(self.client.delete(f"{self.url}{cid}/").status_code, 409)

    def test_client_can_withdraw_own(self):
        self.client.force_authenticate(self.client_user)
        cid = self._post().data["id"]
        self.assertEqual(self.client.delete(f"{self.url}{cid}/").status_code, 204)
        self.assertTrue(ClientContribution.objects.get(pk=cid).is_archived)
        self.assertEqual(self.client.get(self.url).data, [])
