"""4-hour sessions and role / project authorization."""
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import Role, UserProfile
from apps.brands.models import CompanyBrand
from apps.projects.models import ReyproProject

User = get_user_model()
PASSWORD = "Long-enough-pass-93"


def make(email, role, staff=False):
    user = User.objects.create_user(email=email, password=PASSWORD, is_staff=staff)
    UserProfile.objects.update_or_create(
        user=user, defaults={"role": role, "is_client": role == Role.CLIENT}
    )
    return User.objects.get(pk=user.pk)


class AuthTests(TestCase):
    def setUp(self):
        cache.clear()
        self.brand = CompanyBrand.objects.create(name="Co", slug="co-auth")
        self.owner = make("owner@a.test", Role.CLIENT)
        self.other = make("other@a.test", Role.CLIENT)
        self.supervisor = make("sup@a.test", Role.SUPERVISOR, staff=True)
        self.admin = make("admin@a.test", Role.ADMIN, staff=True)
        self.project = ReyproProject.objects.create(brand=self.brand, client=self.owner, title="Lot")

    def as_user(self, user):
        api = APIClient()
        api.force_authenticate(user)
        return api

    def test_session_is_four_hours_and_does_not_slide(self):
        from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

        api = APIClient()
        data = api.post("/api/auth/login/", {"email": "owner@a.test", "password": PASSWORD}).data
        refresh = RefreshToken(data["refresh"])
        self.assertAlmostEqual(refresh["exp"] - refresh["iat"], 4 * 3600, delta=5)
        again = api.post("/api/auth/refresh/", {"refresh": data["refresh"]})
        self.assertEqual(again.status_code, 200, again.content)
        self.assertNotIn("refresh", again.data)
        self.assertLessEqual(AccessToken(again.data["access"])["exp"], refresh["exp"])

        self.owner.set_password(PASSWORD + "x")
        self.owner.save()
        self.assertEqual(api.post("/api/auth/refresh/", {"refresh": data["refresh"]}).status_code, 401)

    def test_old_long_lived_token_is_rejected(self):
        from datetime import timedelta
        from apps.accounts.session import SessionRefreshToken

        token = SessionRefreshToken.for_user(self.owner)
        token.set_exp(lifetime=timedelta(days=7))
        r = APIClient().post("/api/auth/refresh/", {"refresh": str(token)})
        self.assertEqual(r.status_code, 401)

    def test_project_scope(self):
        for user, path, code in [
            (self.other, f"/api/office/projects/{self.project.id}/variation/", 404),
            (self.owner, f"/api/office/projects/{self.project.id}/variation/", 200),
            (self.supervisor, f"/api/supervisor/projects/{self.project.id}/audit/", 403),
            (self.admin, f"/api/supervisor/projects/{self.project.id}/audit/", 200),
        ]:
            with self.subTest(path=path, user=user.email):
                self.assertEqual(self.as_user(user).get(path).status_code, code)

    def test_staff_accounts_are_admin_only(self):
        body = {"email": "new@a.test", "role": "admin"}
        self.assertEqual(self.as_user(self.supervisor).post("/api/supervisor/users/", body).status_code, 403)
        r = self.as_user(self.admin).post("/api/supervisor/users/", body)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertTrue(User.objects.get(email="new@a.test").has_usable_password())  # emailed to them

    def test_supervisor_has_no_office_rights_and_client_no_staff_rights(self):
        self.assertEqual(self.as_user(self.supervisor).get("/api/office/dashboard/").status_code, 403)
        self.assertEqual(self.as_user(self.owner).get("/api/supervisor/projects/").status_code, 403)
