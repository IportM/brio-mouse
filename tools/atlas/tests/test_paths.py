"""Check relocated paths through AST expressions, without loading any atlas."""
import ast
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]
TOOLS = ROOT / "tools" / "atlas"


class AtlasToolPathTests(unittest.TestCase):
    def test_exporters_and_downloader_keep_the_original_project_root(self):
        names = ["check_brainglobe_atlas.py", "export_web_mesh.py", "export_web_slice.py",
                 "export_detailed_meshes.py", "export_detailed_annotations.py"]
        for name in names:
            path = TOOLS / name
            module = ast.parse(path.read_text(encoding="utf8"))
            assignment = next(node for node in module.body if isinstance(node, ast.Assign)
                              and any(isinstance(target, ast.Name) and target.id in ("ROOT", "PROJECT_DIR") for target in node.targets))
            value = eval(compile(ast.Expression(assignment.value), str(path), "eval"), {"Path": Path, "__file__": str(path)})
            self.assertEqual(value, ROOT, name)

    def test_local_helper_imports_stay_next_to_the_scripts(self):
        for name in ("export_web_mesh.py", "export_web_slice.py", "inspect_brainglobe_regions.py"):
            module = ast.parse((TOOLS / name).read_text(encoding="utf8"))
            local = [node.module for node in module.body if isinstance(node, ast.ImportFrom)
                     and node.module in ("atlas_regions", "check_brainglobe_atlas")]
            self.assertTrue(local, name)
            for helper in local:
                self.assertTrue((TOOLS / f"{helper}.py").is_file())


if __name__ == "__main__":
    unittest.main()
