from django.test import SimpleTestCase
from apps.projects.phase_utils import normalize_phase, validate_phase, UnknownPhase, phase_filter_values


class PhaseUtilsTests(SimpleTestCase):
    def test_canonical(self):
        self.assertEqual(normalize_phase("sof"), "sof")
        self.assertEqual(normalize_phase("internal"), "internal")
        # windows folds into SOF
        self.assertEqual(normalize_phase("windows"), "sof")

    def test_legacy_aliases(self):
        self.assertEqual(normalize_phase("sof_external"), "sof")
        self.assertEqual(normalize_phase("product_selection"), "internal")
        self.assertEqual(normalize_phase("harvey_norman"), "internal")
        self.assertEqual(normalize_phase("window_selection"), "sof")

    def test_required_rejects_unknown(self):
        with self.assertRaises(UnknownPhase):
            validate_phase("not-a-phase")

    def test_filter_values_include_legacy_windows_under_sof(self):
        vals = phase_filter_values("sof")
        self.assertIn("sof", vals)
        self.assertIn("sof_external", vals)
        self.assertIn("windows", vals)
        self.assertIn("window_selection", vals)

    def test_sit_not_a_selection_phase(self):
        self.assertIsNone(normalize_phase("sit"))
        with self.assertRaises(UnknownPhase):
            validate_phase("sit")
