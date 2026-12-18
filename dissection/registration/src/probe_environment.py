"""Probe only mesh dependencies; no ANTs, NIfTI or TensorFlow is needed."""
import importlib
import importlib.util
import json
import struct
import sys

MODULES = {"numpy": "numpy", "scipy": "scipy", "trimesh": "trimesh", "PIL": "Pillow", "pymeshlab": "pymeshlab", "mapbox_earcut": "mapbox-earcut", "shapely": "shapely", "networkx": "networkx"}
checks = []
for module, package in MODULES.items():
    status, error = "available", None
    try:
        if importlib.util.find_spec(module) is None:
            status = "missing"
        elif "--verify" in sys.argv:
            importlib.import_module(module)
    except Exception as exc:
        status, error = "broken", str(exc)[-500:]
    checks.append({"module": module, "package": package, "status": status, "error": error})
print("GAMEBRAIN_ENV=" + json.dumps({"python": sys.executable, "version": sys.version.split()[0], "compatible": sys.version_info[:2] == (3, 12) and struct.calcsize("P") == 8, "verified": "--verify" in sys.argv, "checks": checks, "resourcesMissing": []}))
