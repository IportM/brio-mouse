"""Dependency checks are synthetic: no image imports or registrations."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import probe_environment
import check_environment


class EnvironmentDependenciesTest(unittest.TestCase):
    def test_setup_and_browser_use_the_same_dependency_list(self):
        self.assertIs(check_environment.PACKAGES, probe_environment.PACKAGES)
        packages = dict(probe_environment.PACKAGES)
        self.assertEqual(packages["nrrd"], "pynrrd")
        self.assertEqual(packages["ants"], "antspyx")
        for module in ("pymeshlab", "mapbox_earcut", "shapely", "networkx"):
            self.assertNotIn(module, packages)

    def test_missing_nrrd_is_detected_before_a_job_starts(self):
        with patch.object(probe_environment.importlib.util, "find_spec",
                          side_effect=lambda name: None if name == "nrrd" else object()):
            report = probe_environment.probe()
        missing = [entry for entry in report["checks"] if entry["status"] == "missing"]
        self.assertEqual(missing, [{"module": "nrrd", "package": "pynrrd", "status": "missing"}])

    def test_installed_but_broken_imaging_dependency_is_not_reported_ready(self):
        def verify(name):
            if name == "ants":
                raise ImportError("incompatible binary")
        with patch.object(probe_environment.importlib.util, "find_spec", return_value=object()), \
                patch.object(probe_environment.importlib, "import_module", side_effect=verify):
            report = probe_environment.probe(verify=True)
        ants = next(entry for entry in report["checks"] if entry["module"] == "ants")
        self.assertEqual(ants["status"], "broken")
        self.assertIn("incompatible binary", ants["error"])


if __name__ == "__main__":
    unittest.main()
