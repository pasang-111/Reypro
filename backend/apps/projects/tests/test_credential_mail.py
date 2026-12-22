from django.contrib.auth import get_user_model
from django.core import mail
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.brands.models import CompanyBrand
from apps.projects.models import ReyproProject

User = get_user_model()


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class CredentialMailTests(TestCase):
    def setUp(self):
        admin = User.objects.create_superuser(username="boss@t.au", email="boss@t.au", password="x" * 12)
        self.api = APIClient()
        self.api.force_authenticate(admin)
        self.brand = CompanyBrand.objects.create(name="Co", slug="co-cred")
        mail.outbox.clear()

    def create(self, url, **data):
        r = self.api.post(url, data, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([m.subject for m in mail.outbox], ["Your Co login details"])
        body = mail.outbox[0].body
        mail.outbox.clear()
        return User.objects.get(email=data["email"]), body.split("Password: ")[1].split()[0]

    def test_client_gets_working_password_then_project_mail(self):
        user, password = self.create("/api/supervisor/clients/", email="n@t.au", password="")
        self.assertTrue(user.check_password(password))
        login = APIClient().post("/api/auth/login/", {"email": "n@t.au", "password": password}, format="json")
        self.assertEqual(login.status_code, 200)
        ReyproProject.objects.create(brand=self.brand, client=user, title="Lot 1")
        self.assertEqual([m.to[0] for m in mail.outbox], ["n@t.au"])
        self.assertIn("Project assigned", mail.outbox[0].subject)

    def test_staff_gets_typed_password(self):
        user, password = self.create("/api/supervisor/users/", email="s@t.au", password="Typed-Pass-4821", role="supervisor")
        self.assertEqual(password, "Typed-Pass-4821")
        self.assertTrue(user.check_password(password))

    def test_old_account_without_password_gets_one_on_assignment(self):
        user = User.objects.create_user(username="old@t.au", email="old@t.au", password=None)
        mail.outbox.clear()
        ReyproProject.objects.create(brand=self.brand, client=user, title="Lot 2")
        self.assertEqual([m.subject for m in mail.outbox], ["Your Co login details"])
