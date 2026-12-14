from django.test import SimpleTestCase

from apps.projects.document_phases import (
    compute_access, effective_stage, normalize_stage_key,
    selection_phase_for_stage, visible_stage_keys,
)

A, P, U = ("approved", ""), ("pending", ""), ("under_review", "")


def client_view(doc_stage, state):
    acc, rel = compute_access(state)
    return visible_stage_keys(doc_stage, as_client=True, accessible=acc, released=rel)


class DocumentPhaseVisibilityTests(SimpleTestCase):
    def test_tender_and_sof_docs_pile_up_into_internal(self):
        state = {"onboarding": A, "tender_contract": A, "sof_external": A, "harvey_norman": U}
        self.assertEqual(client_view("tender_contract", state)[:3], ["tender_contract", "sof_external", "harvey_norman"])
        self.assertEqual(client_view("sof_external", state), ["sof_external", "harvey_norman"])

    def test_unapproved_phase_docs_do_not_carry_forward(self):
        state = {"onboarding": A, "tender_contract": A, "sof_external": U}
        self.assertEqual(client_view("sof_external", state), ["sof_external"])

    def test_locked_override_hides_phase(self):
        state = {"onboarding": A, "tender_contract": ("pending", "locked")}
        self.assertEqual(client_view("tender_contract", state), [])

    def test_staff_see_every_later_phase(self):
        self.assertEqual(len(visible_stage_keys("tender_contract", as_client=False)), 11)

    def test_helpers(self):
        self.assertEqual(normalize_stage_key("sof"), "sof_external")
        self.assertIsNone(normalize_stage_key("general"))
        self.assertEqual(effective_stage(""), "onboarding")
        self.assertIsNone(selection_phase_for_stage("tender_contract"))
        self.assertEqual(selection_phase_for_stage("sit"), "internal")