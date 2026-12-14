from django.test import TestCase
from django.contrib.auth import get_user_model
from apps.brands.models import CompanyBrand
from apps.projects.models import ReyproProject, ApprovalStage
from apps.projects.workflow import transition_stage, can_enter_sit, IllegalTransition, phase_access_for_project

User = get_user_model()


class WorkflowTests(TestCase):
    def setUp(self):
        self.brand = CompanyBrand.objects.create(name="Test Brand", slug="test-brand")
        self.client_user = User.objects.create_user(email="c@test.com", password="x")
        self.staff = User.objects.create_user(email="s@test.com", password="x", is_staff=True)
        self.project = ReyproProject.objects.create(
            brand=self.brand, client=self.client_user, title="Lot 1"
        )
        self.project.ensure_approval_stages()

    def _stage(self, key):
        return self.project.approval_stages.get(stage_key=key)

    def test_approve_sof_unlocks_internal(self):
        sof = self._stage("sof_external")
        transition_stage(sof, to_status="submitted", actor=self.client_user)
        transition_stage(sof, to_status="under_review", actor=self.staff)
        transition_stage(sof, to_status="approved", actor=self.staff)
        internal = self._stage("harvey_norman")
        self.assertFalse(internal.is_locked)

    def test_illegal_transition(self):
        sof = self._stage("sof_external")
        with self.assertRaises(IllegalTransition):
            transition_stage(sof, to_status="approved", actor=self.staff)

    def test_sit_not_required(self):
        ok, reason = can_enter_sit(self.project)
        self.assertFalse(ok)
        self.assertIn("not required", reason.lower())

    def test_phase_access_shape(self):
        access = phase_access_for_project(self.project)
        # sof + internal only (windows folded into sof; SIT not a selection phase)
        self.assertEqual(len(access), 2)
        self.assertEqual(access[0]["phase"], "sof")
        self.assertEqual(access[1]["phase"], "internal")
