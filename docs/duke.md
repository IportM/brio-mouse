# Duke Mouse Brain Atlas

Duke is an additional read-only reference, not a subject import or a replacement for Allen.
It reuses the native-volume renderer, region tree, hemisphere selection, isolation,
hover previews, slice navigation, zoom and 3D display controls. Personal APIs, tractograms,
RGB attachments and Allen connectivity are not requested in this view.

## Prepare Once

Install the normal MouseBrainStudio dependencies first. From `web/`:

```bash
npx --yes pnpm@10 run prepare:duke -- --accept-license
```

This explicitly downloads about 3.4 GB of original MD/label data plus small metadata.
Keep at least 12 GiB free; meshes and display files need additional space.
Preparation can take time and runs only from this command, never when opening Duke.
The user launches the command and validates anatomy; automated checks use synthetic
fixtures only. Reload MouseBrainStudio and choose **Duke** after completion.
Until then Duke shows an unavailable state with Retry; Allen remains usable.

Original 15 um NRRD headers, raw payloads and label archive are retained in
`data-source/duke/original-15um/`. Sizes and SHA256 hashes are recorded locally;
existing files with unexpected sizes/hashes are refused, not overwritten. These
hashes record local provenance, not publisher-supplied authenticity checksums.

Derived assets live in `web/public/duke/versions/`. A manifest is published only
after success, so interruption cannot replace a working reference. Old versions
are retained. The exclusive `.prepare.lock` prevents concurrent preparations.
After a crash, confirm the process stopped before removing that lock.
These folders are ignored by Git. Delete all personal data does not delete Duke.
Other installations currently need the preparation command; reference-data release
packaging is not implemented yet.

## Scientific Scope

- Floating-point MD is linearly resampled to 25 um without intensity normalisation.
  Window percentiles are sampled; quantitative Duke extraction is not offered yet.
- RCCF labels use nearest-neighbour resampling and a separate hemisphere map.
  Source colours and identifiers are not replaced with Allen IDs.
- Source NRRD orientation is LPS with negative X/Y directions. Display data uses
  canonical RAS millimetres and the original physical origin. Meshes are centred
  for rendering only, without changing voxel-world metadata.
- Brain/region meshes are generated from labels and smoothed for display only.
  They are not original measured surfaces or a quantitative extraction mask.
- The source ontology warns that lateral/bilateral relationships are not a perfect
  tree. Explicit paths and hemisphere maps require manual parent/leaf validation.
- Duke is not Paxinos and RCCF is not the full Allen parcellation. This first version
  has no comparison, coordinate synchronisation, registration, Allen connectivity
  projection or stereotaxic targeting. Bregma coordinate display needs separate
  verification against Duke grids/landmarks.

## Rights And Sources

Mansour et al. (2025), *The Duke Mouse Brain Atlas: MRI and light sheet microscopy
stereotaxic atlas of the mouse brain*, DOI: [10.1126/sciadv.adq8089](https://doi.org/10.1126/sciadv.adq8089).
The article announces **CC BY-NC-SA 4.0** for the data, distinct from its own licence.
The command requires acknowledgement; derived display files retain this licence,
credit and processing notices. The source label README is preserved per version.
This does not relicense Brain Studio software or permit commercial reuse of the atlas.

Before public redistribution, confirm the precise data licence with Duke: the paper
names BY-NC-SA but links to BY-NC, and the label archive has no explicit licence.
The command's acknowledgement is not that confirmation.

Public endpoints come from the
[BrainGlobe packaging script](https://github.com/brainglobe/brainglobe-atlasapi/blob/main/atlas_scripts/duke_mouse.py).
Brain Studio uses original NRRD geometry instead of assuming N5 origins are interchangeable.

## Manual Checks

Inspect all three planes, source colours and parent/leaf boundaries. Test hover and
selection in 2D/3D, Shift-select left/right, Both hemispheres, Isolate/Return, click
empty space and Escape. Check Slice plane, Clipped brain and zoom/pan. Return to
Allen and a personal image to confirm their settings and data are unchanged.
