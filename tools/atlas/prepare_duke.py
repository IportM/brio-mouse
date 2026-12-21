"""Prepare a read-only Duke reference; never alter personal imports or source data."""
import argparse
import csv
import hashlib
import json
import os
import shutil
from pathlib import Path
import uuid
import urllib.request
import zipfile

import nrrd
import numpy as np
from scipy import ndimage
from skimage import measure
import trimesh

ROOT = Path(__file__).resolve().parents[2]
BASE = "https://d3mof5o.s3.amazonaws.com/"
LABEL = "DMBA_RCCF_labels_M4D"
MD = "DMBA_N06_md_M4D"
SOURCE_SHAPE = (750, 1260, 600)
DISPLAY_SHAPE = (450, 756, 360)
SOURCE_ORIGIN_LPS = np.array([5.6175, 11.9575, -8.0385])
CITATION = "Mansour et al. (2025), doi:10.1126/sciadv.adq8089"
LICENSE = "CC-BY-NC-SA-4.0"


def sha256(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(8 * 1024**2), b""):
            result.update(chunk)
    return result.hexdigest()


def download(name, directory, expected_bytes=None):
    path = directory / name
    if path.exists():
        if expected_bytes is not None and path.stat().st_size != expected_bytes:
            raise ValueError(f"Existing source has the wrong size: {path}. It was not overwritten.")
        return path
    print(f"[INFO] Downloading {name}", flush=True)
    temporary = path.with_name(path.name + ".part")
    request = urllib.request.Request(BASE + name, headers={"User-Agent": "MouseBrainStudio-Duke/1"})
    with urllib.request.urlopen(request, timeout=60) as response, temporary.open("wb") as out:
        total = int(response.headers.get("Content-Length", 0))
        done = 0
        last = -1
        while chunk := response.read(8 * 1024**2):
            out.write(chunk)
            done += len(chunk)
            progress = int(done * 100 / total) if total else 0
            if progress // 5 != last:
                print(f"[INFO] {name}: {progress}% ({done / 1024**2:.0f} MiB)", flush=True)
                last = progress // 5
    if (expected_bytes is not None and done != expected_bytes) or (total and done != total):
        raise ValueError(f"Incomplete download: {name}; no source was published.")
    temporary.replace(path)
    return path


def validate_header(path, dtype):
    header = nrrd.read_header(str(path))
    types = {"unsigned short": {"unsigned short", "ushort", "uint16"}, "float": {"float"}}
    if tuple(header["sizes"]) != SOURCE_SHAPE or header["type"] not in types[dtype] or header["encoding"] != "raw" \
            or header["space"] != "left-posterior-superior" or header.get("endian") != "little" \
            or not np.allclose(header["space directions"], np.diag([-.015, -.015, .015]), atol=1e-10) \
            or not np.allclose(header["space origin"], SOURCE_ORIGIN_LPS, atol=1e-8) \
            or header["data file"] != path.stem + ".raw":
        raise ValueError(f"Duke geometry changed: review {path.name} before preparing.")
    return header


def canonical_labels(values):
    values = np.asarray(values, dtype=np.uint32)
    sides = np.where(values == 0, 0, np.where(values >= 1000, 2, 1)).astype(np.uint8)
    return np.where(values >= 1000, values - 1000, values).astype("<u4"), sides


def resample_plane(x, shape=None):
    # Original NRRD axes already increase R, A, S. Keep their physical origin.
    shape = shape or DISPLAY_SHAPE
    y, z = np.meshgrid(np.arange(shape[1]) * 25 / 15, np.arange(shape[2]) * 25 / 15, indexing="ij")
    return np.stack([np.full_like(y, x * 25 / 15), y, z])


def structure_table(text, present):
    lines = text.splitlines()
    header_index = next(i for i, line in enumerate(lines) if line.startswith("# ROI\tStructure\t"))
    rows = list(csv.DictReader(lines[header_index + 3:], fieldnames=lines[header_index].split("\t"), delimiter="\t"))
    def integer(value):
        try:
            return int(value)
        except (ValueError, TypeError):
            return None
    leaves = [row for row in rows if integer(row["# ROI"]) in present]
    ancestors = {int(part) for row in leaves for part in row["id_path"].split("/") if part}
    parents = [row for row in rows if integer(row["structure_id"]) in ancestors
               and not row["Structure"].endswith(("_left", "_right"))]
    mapping = {997: 997, **{int(row["structure_id"]): int(row["id32_fSABI"]) for row in parents if int(row["structure_id"]) != 997}}
    structures = {997: {"id": 997, "name": "root", "acronym": "root", "color": "#ffffff", "path": [997], "parentId": None, "parentName": None, "maskValue": 0, "meshAvailable": True}}
    for row in parents + leaves:
        source_id = integer(row["structure_id"])
        if source_id == 997:
            continue
        leaf_id = integer(row["# ROI"])
        id_value = leaf_id if leaf_id in present else mapping[source_id]
        if id_value in structures:
            raise ValueError("Duplicate Duke region identifier.")
        # Preserve source names/colors; only remove machine-name separators and lateral suffix.
        source_name = row["Structure"].removesuffix("_left").removesuffix("_right")
        acronym, name = source_name.split("__", 1)
        path = [mapping[int(part)] for part in row["id_path"].split("/") if part]
        path = list(dict.fromkeys([*path, id_value]))
        structures[id_value] = {"id": id_value, "name": name.replace("_", " "), "acronym": acronym,
            "color": "#" + "".join(f"{int(row[key]):02x}" for key in ("c_r", "c_g", "c_b")),
            "path": path, "parentId": path[-2] if len(path) > 1 else 997, "parentName": None,
            "maskValue": id_value if leaf_id in present else 0, "meshAvailable": True}
    for entry in structures.values():
        parent = structures.get(entry["parentId"])
        entry["parentName"] = parent["name"] if parent else None
        if any(id_value not in structures for id_value in entry["path"]):
            raise ValueError("Incomplete Duke hierarchy.")
    return list(structures.values())


def surface(mask, affine, full_shape, offset=(0, 0, 0)):
    if not mask.any():
        raise ValueError("Empty Duke surface.")
    padded = np.pad(mask, 1).astype(np.float32)
    vertices, faces, _, _ = measure.marching_cubes(padded, .5)
    vertices += np.asarray(offset) - 1 - (np.asarray(full_shape) - 1) / 2
    vertices = vertices @ affine[:3, :3].T
    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=True)
    trimesh.smoothing.filter_humphrey(mesh, alpha=.1, beta=.5, iterations=3)
    trimesh.repair.fix_normals(mesh, multibody=True)
    return mesh


def prepare(sources, output):
    opened = []
    try:
        return prepare_display(sources, output, opened)
    finally:
        # Windows must release mapped files even when preparation fails.
        for array in opened:
            array._mmap.close()


def prepare_display(sources, output, opened):
    def mapped(*args, **kwargs):
        array = np.memmap(*args, **kwargs)
        opened.append(array)
        return array
    sources.mkdir(parents=True, exist_ok=True)
    output.mkdir(parents=True, exist_ok=True)
    paths = [download(f"{stem}.nhdr", sources) for stem in (MD, LABEL)]
    validate_header(paths[0], "float")
    validate_header(paths[1], "unsigned short")
    count = int(np.prod(SOURCE_SHAPE))
    paths += [download(MD + ".raw", sources, count * 4), download(LABEL + ".raw", sources, count * 2), download(LABEL + ".zip", sources)]
    print("[INFO] Recording original source hashes (15 um files are retained unchanged)", flush=True)
    provenance = {path.name: {"sha256": sha256(path), "bytes": path.stat().st_size, "url": BASE + path.name} for path in paths}
    previous_path = sources / "source-provenance.json"
    if previous_path.exists() and json.loads(previous_path.read_text()) != provenance:
        raise ValueError("Source files differ from the previously recorded Duke version; no display was replaced.")
    provenance_part = sources / "source-provenance.json.part"
    provenance_part.write_text(json.dumps(provenance, indent=2), encoding="utf8")
    provenance_part.replace(previous_path)
    with zipfile.ZipFile(sources / (LABEL + ".zip")) as archive:
        table = archive.read("DMBA_RCCF_labels_lookup.txt").decode("latin1")
        readme = archive.read("README.txt").decode("utf8")
    version = "v1-" + uuid.uuid4().hex[:12]
    destination = output / "versions" / version
    destination.mkdir(parents=True, exist_ok=False)
    origin_ras = SOURCE_ORIGIN_LPS * [-1, -1, 1]
    affine = np.eye(4)
    affine[:3, :3] *= .025
    affine[:3, 3] = origin_ras
    reference = mapped(sources / (MD + ".raw"), dtype="<f4", mode="r", shape=SOURCE_SHAPE, order="F")
    annotations = mapped(sources / (LABEL + ".raw"), dtype="<u2", mode="r", shape=SOURCE_SHAPE, order="F")
    values = mapped(destination / "native-volume.bin", dtype="<f4", mode="w+", shape=DISPLAY_SHAPE)
    labels = mapped(destination / "labels.bin", dtype="<u4", mode="w+", shape=DISPLAY_SHAPE)
    sides = mapped(destination / "hemispheres.bin", dtype="u1", mode="w+", shape=DISPLAY_SHAPE)
    present = set()
    minimum, maximum = float("inf"), float("-inf")
    for x in range(DISPLAY_SHAPE[0]):
        coords = resample_plane(x)
        values[x] = ndimage.map_coordinates(reference, coords, order=1, prefilter=False, mode="nearest")
        if not np.all(np.isfinite(values[x])):
            raise ValueError("Non-finite MD values; no display was published.")
        minimum, maximum = min(minimum, float(values[x].min())), max(maximum, float(values[x].max()))
        labels[x], sides[x] = canonical_labels(ndimage.map_coordinates(annotations, coords, order=0, prefilter=False, mode="nearest"))
        present.update(int(n) for n in np.unique(labels[x]) if n)
        if x % 25 == 0:
            print(f"[INFO] Resampling to 25 um: {x + 1}/{DISPLAY_SHAPE[0]}", flush=True)
    values.flush(); labels.flush(); sides.flush()
    structures = structure_table(table, present)
    mask = labels > 0
    mask.astype("u1").tofile(destination / "mask.bin")
    surface(mask, affine, DISPLAY_SHAPE).export(destination / "brain.glb", include_normals=True)
    del mask
    boxes = ndimage.find_objects(labels, max_label=max(present))
    mesh_dir = destination / "regions"
    mesh_dir.mkdir()
    for index, entry in enumerate(structures):
        members = [r["id"] for r in structures if r["id"] in present and entry["id"] in r["path"]]
        if not members:
            entry["meshAvailable"] = False
            continue
        bounds = [boxes[id_value - 1] for id_value in members if boxes[id_value - 1] is not None]
        crop = tuple(slice(min(b[i].start for b in bounds), max(b[i].stop for b in bounds)) for i in range(3))
        support = np.isin(labels[crop], members)
        for side, number in (("both", None), ("left", 1), ("right", 2)):
            subset = support if number is None else support & (sides[crop] == number)
            if not subset.any():
                raise ValueError(f"Missing {side} geometry for {entry['name']}")
            surface(subset, affine, DISPLAY_SHAPE, [s.start for s in crop]).export(mesh_dir / f"{entry['id']}-{side}.glb", include_normals=True)
        print(f"[INFO] Region meshes: {index + 1}/{len(structures)} {entry['acronym']}", flush=True)
    sample = np.asarray(values[::5, ::5, ::5]).ravel()
    finite = sample[np.isfinite(sample)]
    nonzero = finite[finite != 0]
    low, high = np.percentile(nonzero if nonzero.size else finite, [1, 99])
    if high <= low:
        low, high = minimum, maximum
    if not np.isfinite(low + high) or high <= low:
        raise ValueError("Invalid Duke display window.")
    x, y, z = DISPLAY_SHAPE
    source_affine = np.diag([.015, .015, .015, 1])
    source_affine[:3, 3] = origin_ras
    viewer = {"import_mode": "native", "mask_available": True, "shape": [y, z, x], "spacing_mm": [.025] * 3,
        "size_mm": [y * .025, z * .025, x * .025], "slice_counts": {"coronal": y, "sagittal": x, "axial": z},
        "planes": {p: {"spacing_mm": .025, "width_mm": w * .025, "height_mm": h * .025} for p, w, h in (("coronal", x, z), ("sagittal", y, z), ("axial", x, y))},
        "native": {"image_kind": "scalar", "shape": list(DISPLAY_SHAPE), "affine_mm": affine.tolist(), "spacing_mm": [.025] * 3,
            "source_shape": list(SOURCE_SHAPE), "source_affine": source_affine.tolist(),
            "source_units": "mm", "assumed_mm": False, "window": [float(low), float(high)], "range": [minimum, maximum]}}
    manifest = {"id": "duke", "version": version, "resolution_um": 25, "source_resolution_um": 15, "citation": CITATION,
        "license": LICENSE, "source_url": "https://doi.org/10.1126/sciadv.adq8089", "viewer": viewer,
        "assets_base": f"/duke/versions/{version}", "structures": structures,
        "provenance": provenance, "processing": "RAS-mm, original physical origin; linear MD and nearest-neighbour labels; smoothed display meshes only. No registration."}
    (destination / "SOURCE_README.txt").write_text(readme, encoding="utf8")
    (destination / "NOTICE.txt").write_text(f"{CITATION}\n{LICENSE}\nhttps://creativecommons.org/licenses/by-nc-sa/4.0/\nDerived display data: see manifest.json processing and provenance.\n", encoding="utf8")
    (destination / "manifest.json").write_text(json.dumps(manifest), encoding="utf8")
    temporary = output / (version + ".json.part")
    temporary.write_text(json.dumps(manifest), encoding="utf8")
    os.replace(temporary, output / "manifest.json")
    print("[OK] Duke ready at 25 um. Original 15 um sources retained. Reload MouseBrainStudio and choose Duke.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--accept-license", action="store_true", help="Acknowledge CC BY-NC-SA 4.0 for Duke data, including derived display files")
    args = parser.parse_args()
    if not args.accept_license:
        parser.error("Read https://creativecommons.org/licenses/by-nc-sa/4.0/ and rerun with --accept-license. This is a multi-GB download and offline preparation.")
    sources = ROOT / "data-source" / "duke" / "original-15um"
    output = ROOT / "web" / "public" / "duke"
    output.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(ROOT).free < 12 * 1024**3:
        parser.error("Keep at least 12 GiB free before preparing Duke. No existing data was changed.")
    lock = output / ".prepare.lock"
    try:
        descriptor = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        parser.error("Duke preparation is already locked. If a previous process crashed, confirm it stopped before removing web/public/duke/.prepare.lock.")
    try:
        with os.fdopen(descriptor, "w") as stream:
            stream.write(str(os.getpid()))
        prepare(sources, output)
    finally:
        lock.unlink(missing_ok=True)
