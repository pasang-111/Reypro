from apps.projects.models import ACTIVE_STAGE_ORDER

from .test_cart_inclusions import CartBase


class ClientPathTests(CartBase):
    def test_hidden_legacy_stages_never_block_the_path(self):
        self.project.ensure_approval_stages()
        self.project.approval_stages.exclude(stage_key__in=["window_selection", "sit"]).update(status="pending")
        done = ["onboarding", "tender_contract", "sof_external", "harvey_norman"]
        self.project.approval_stages.filter(stage_key__in=done).update(status="approved")
        self.project.approval_stages.filter(stage_key__in=["window_selection", "sit"]).update(status="pending")
        data = self.api.get(f"{self.base}/?light=1").data
        self.assertTrue(data["stage_gate"]["approved_docs"]["unlocked"])
        self.assertFalse(data["stage_gate"]["commencement_letter"]["unlocked"])
        self.assertEqual(data["progress_percent"], 40)
        self.assertEqual(data["total_stages"], len(ACTIVE_STAGE_ORDER))
        self.project.recompute_progress_from_stages()
        self.assertEqual(self.project.current_stage, "approved_docs")

    def test_office_and_documents_skip_hidden_stages(self):
        from apps.projects.document_phases import compute_access
        from apps.supervisor.views import ACTIVE_STAGE_ORDER as office_order

        state = {k: ("approved", "") for k in ["onboarding", "tender_contract", "sof_external", "harvey_norman"]}
        self.assertIn("approved_docs", compute_access(state)[0])
        self.assertNotIn("sit", office_order)
