"""Changing an approved colour: signed variation, difference billed once."""
from apps.projects.models import ColourChange, ProjectInvoice, SelectionCategoryItem

from .test_colour_rules import ColourRuleTests


class ColourChangeTests(ColourRuleTests):
    def approved(self):
        self.add(self.tap_a)
        self.assertEqual(self.checkout().status_code, 200)
        self.lifecycle(self.office, "approve")
        self.assertEqual(self.lifecycle(self.api, "client_sign").status_code, 200)

    def propose(self, finish, reason="Client asked"):
        return self.office.post(f"{self.office_url}/colour-changes/", {
            "group_id": self.group.id, "colour_finish_id": finish.id, "reason": reason}, format="json")

    def sign(self, name="C Client"):
        change = ColourChange.objects.get(status="pending")
        return self.api.post(f"{self.base}/colour-changes/", {"id": change.id, "typed_name": name}, format="json")

    def test_nothing_changes_until_signed_then_only_the_difference_is_billed(self):
        self.approved()
        before = ProjectInvoice.objects.count()
        r = self.propose(self.black)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(SelectionCategoryItem.objects.get().colour, "Chrome")
        self.assertEqual(ProjectInvoice.objects.count(), before)
        self.assertEqual(self.sign("").status_code, 400)
        r = self.sign()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(SelectionCategoryItem.objects.get().colour, "Matte Black")
        self.assertEqual(float(ProjectInvoice.objects.order_by("-id").first().total_incl_gst), 550.0)

    def test_cheaper_colour_records_a_credit_and_keeps_old_invoice(self):
        self.approved()
        self.propose(self.black)
        self.sign()
        total = sum(i.total_incl_gst for i in ProjectInvoice.objects.all())
        self.assertEqual(self.propose(self.chrome).status_code, 200)
        r = self.sign()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["changes"][0]["total"], -550.0)
        self.assertTrue(r.data["changes"][0]["credit_number"].startswith("CN-"))
        self.assertEqual(sum(i.total_incl_gst for i in ProjectInvoice.objects.all()), total)

    def test_needs_reason_and_blocks_ordered_items(self):
        self.approved()
        self.assertEqual(self.propose(self.black, "").status_code, 400)
        SelectionCategoryItem.objects.update(selection_status="ordered")
        r = self.propose(self.black)
        self.assertEqual(r.status_code, 400)
        self.assertIn("ordered", r.data["detail"])


del ColourRuleTests  # so its tests are not collected twice
