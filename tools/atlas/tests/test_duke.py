import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import nrrd
import numpy as np
import trimesh

spec = importlib.util.spec_from_file_location("prepare_duke", Path(__file__).resolve().parents[1] / "prepare_duke.py")
duke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(duke)


def table():
    fields = ["# ROI", "Structure", "c_r", "c_g", "c_b", "structure_id", "id32_fSABI", "id_path"]
    return "\n".join(["\t".join(fields), "# column indices", "# descriptions",
        "1\tMOp__Primary_motor_area_left\t38\t143\t69\t985\t9998\t/997"])


class DukeTests(unittest.TestCase):
    def test_labels_preserve_hemispheres_and_do_not_use_allen_ids_as_voxel_values(self):
        values, sides = duke.canonical_labels([0, 1, 154, 1001, 1154])
        np.testing.assert_array_equal(values, [0, 1, 154, 1, 154])
        np.testing.assert_array_equal(sides, [0, 1, 1, 2, 2])
        leaf = duke.structure_table(table(), {1})[-1]
        self.assertEqual(leaf["id"], 1)
        self.assertEqual(leaf["color"], "#268f45")
        self.assertEqual(leaf["path"], [997, 1])

    def test_resampling_uses_physical_voxel_centres_without_normalising_md(self):
        coords = duke.resample_plane(2, (5, 6, 5))
        np.testing.assert_allclose(coords[:, 3, 4], np.array([2, 3, 4]) * 25 / 15)
        values = np.indices((8, 10, 8)).sum(axis=0).astype(np.float32)
        sampled = duke.ndimage.map_coordinates(values, coords, order=1, prefilter=False)
        self.assertAlmostEqual(float(sampled[3, 4]), 15, places=5)

    def test_complete_preparation_with_tiny_synthetic_sources_and_no_network(self):
        shape = (8, 10, 8)
        with tempfile.TemporaryDirectory() as temporary, patch.object(duke, "SOURCE_SHAPE", shape), patch.object(duke, "DISPLAY_SHAPE", (5, 6, 5)):
            root = Path(temporary)
            sources, output = root / "sources", root / "display"
            sources.mkdir()
            values = np.indices(shape).sum(axis=0).astype("<f4")
            labels = np.zeros(shape, dtype="<u2")
            labels[1:4, 1:9, 1:7] = 1
            labels[4:7, 1:9, 1:7] = 1001
            for name, array, kind in ((duke.MD, values, "float"), (duke.LABEL, labels, "unsigned short")):
                # Detached headers and Fortran-order payload match original NRRD storage.
                nrrd.write(str(sources / (name + ".nhdr")), array, header={"space": "left-posterior-superior", "space directions": np.diag([-.015, -.015, .015]), "space origin": duke.SOURCE_ORIGIN_LPS, "encoding": "raw"})
                generated = sources / (name + ".raw")
                self.assertTrue(generated.exists())
            with zipfile.ZipFile(sources / (duke.LABEL + ".zip"), "w") as archive:
                archive.writestr("DMBA_RCCF_labels_lookup.txt", table())
                archive.writestr("README.txt", "Synthetic labels, not anatomical data")
            before = {path.name: duke.sha256(path) for path in sources.iterdir()}
            with patch.object(duke.urllib.request, "urlopen", side_effect=AssertionError("No network permitted")):
                duke.prepare(sources, output)
            manifest = json.loads((output / "manifest.json").read_text())
            grid = manifest["viewer"]["native"]
            self.assertEqual(grid["shape"], [5, 6, 5])
            np.testing.assert_allclose(np.array(grid["affine_mm"])[:3, 3], duke.SOURCE_ORIGIN_LPS * [-1, -1, 1])
            assets = output / "versions" / manifest["version"]
            self.assertEqual((assets / "labels.bin").stat().st_size, 5 * 6 * 5 * 4)
            self.assertEqual(len(list((assets / "regions").glob("*.glb"))), 6)
            mesh = trimesh.load(assets / "brain.glb", force="mesh")
            self.assertGreater(len(mesh.faces), 0)
            for name, digest in before.items():
                self.assertEqual(duke.sha256(sources / name), digest)
            original_manifest = (output / "manifest.json").read_bytes()
            with (sources / (duke.MD + ".raw")).open("r+b") as stream:
                stream.write(b"xxxx")
            with self.assertRaisesRegex(ValueError, "previously recorded"):
                duke.prepare(sources, output)
            self.assertEqual((output / "manifest.json").read_bytes(), original_manifest)


if __name__ == "__main__":
    unittest.main()
