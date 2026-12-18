"""Exercise scientific file I/O in the compact layout, never a real registration."""
import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

import nibabel as nib
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from prepare_native_viewer import prepare
from prepare_native_rgb import prepare_rgb
from prepare_native_fa import prepare_fa
from prepare_native_tractogram import prepare_tractogram
from resource_paths import portable_path, resolve_atlas_resource


class CompactWorkflowIOTest(unittest.TestCase):
    def test_import_attachments_registration_temp_transforms_exports_and_mesh_io(self):
        scratch = Path(__file__).resolve().parents[2] / ".tmp-registration"
        scratch.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="p", dir=scratch) as temporary, contextlib.redirect_stdout(io.StringIO()):
            session = Path(temporary)
            job = session / "registration/imports/0123456789abcdef"
            job.mkdir(parents=True)
            shape = (4, 5, 6)
            values = np.arange(1, np.prod(shape) + 1, dtype=np.float32).reshape(shape)
            affine = np.eye(4)
            image = nib.Nifti1Image(values, affine)
            image.header.set_xyzt_units("mm")
            source = job / "input.nii.gz"
            nib.save(image, source)
            web = job / "web"
            prepare(source, web)
            rgb_source = job / "rgb.nii.gz"
            rgb = nib.Nifti1Image(np.ones((*shape, 3), dtype=np.uint8), affine)
            rgb.header.set_xyzt_units("mm")
            nib.save(rgb, rgb_source)
            self.assertEqual(prepare_rgb(rgb_source, web, web / "native-rgb/1796906000000")["shape"], list(shape))
            fa = prepare_fa(source, web, web / "native-fa/1796906000000")
            np.testing.assert_array_equal(np.asarray(nib.load(web / fa["reference_path"]).dataobj), values)
            header = nib.streamlines.TrkFile.create_empty_header()
            header["dimensions"] = shape
            header["voxel_sizes"] = [1, 1, 1]
            header["voxel_to_rasmm"] = affine
            points = np.array([[0, 0, 0], [1, 2, 3]], dtype=np.float32)
            tract = nib.streamlines.Tractogram([points], affine_to_rasmm=affine)
            tract_source = job / "bundle.trk"
            nib.streamlines.TrkFile(tract, header=header).save(tract_source)
            self.assertEqual(prepare_tractogram(tract_source, web, web / "native-tractograms/1796906000000")["streamline_count"], 1)

            registration = job / "registration"
            registration.mkdir()
            with tempfile.TemporaryDirectory(prefix=".gamebrain-registration-", dir=registration) as work:
                # ANTs native file I/O only; no ants.registration call or anatomical calculation.
                import ants
                target = Path(work) / "input_to_allen_1InverseWarp.nii.gz"
                ants.image_write(ants.from_numpy(values), str(target))
                np.testing.assert_array_equal(ants.image_read(str(target)).numpy(), values)
            transforms = registration / "transforms"
            transforms.mkdir()
            (transforms / "inverse_00_0GenericAffine.mat").write_bytes(b"synthetic transform placeholder")
            # Atlas resolution fallback survives relocation of a portable manifest.
            atlas = resolve_atlas_resource("../../../../old/registration_allen_ccf2017_100um.nii.gz", registration)
            self.assertTrue(atlas.is_file())
            self.assertEqual(portable_path(source, registration), "../input.nii.gz")
            paths = [
                registration / "native-connectivity/9007199254740991/web/overlays/injection/coronal/coronal-0000.webp",
                web / "brain-masks/1796906000000/modalities/0123456789abcdef/slices-masked/coronal/coronal-0000.webp",
                registration / "qc-web/coronal-0000.webp",
            ]
            for path in paths:
                path.parent.mkdir(parents=True, exist_ok=True)
                Image.new("RGB", (2, 2), "white").save(path, format="WEBP", lossless=True)
                with Image.open(path) as restored:
                    self.assertEqual(restored.size, (2, 2))
            modality = job / "modalities/0123456789abcdef"
            modality.mkdir(parents=True)
            nib.save(image, modality / "prepared.nii.gz")
            (modality / "statistics.json").write_text(json.dumps({"mean": float(values.mean())}))
            (modality / "values.csv").write_text("region,mean\nsynthetic,60.5\n")
            import trimesh
            mesh = session / "Mesh/imports/jobs/0123456789abcdef/prepared/08"
            mesh.mkdir(parents=True)
            (mesh / "model.glb").write_bytes(trimesh.Scene(trimesh.creation.box()).export(file_type="glb"))
            self.assertTrue(trimesh.load_scene(mesh / "model.glb", process=False).geometry)
            np.testing.assert_array_equal(np.asarray(nib.load(source).dataobj), values)


if __name__ == "__main__":
    unittest.main()
