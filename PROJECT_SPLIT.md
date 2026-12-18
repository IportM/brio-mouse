# Project separation

## Safe starting point

- Integrated version: commit `1ba70c9b6f30daffe0ba7b6e26ef5d58d43a3909`.
- Published tag: `integrated-before-split-2026-12-18`.
- Preparation branch: `codex/split-allen-dissection`.
- This branch is still the integrated application, not two finished applications.
- No user data has been moved, deleted, converted or copied by this preparation.

Git protects tracked code only. Ignored local datasets are NOT backed up by the
commit or tag. A separate verified backup is required before actual migration.

## Target ownership

| Project | Responsibilities |
| --- | --- |
| GameBrain (existing repository) | Allen/mouse atlas, native NIfTI spaces, RARE and other scalar images, FA/RGB, streamline tractograms, registration, connectivity, region selection and statistics |
| Dissection (new repository, name to agree) | Mesh imports and epochs, textures, visual closures, BraDiPho specimens, human surface annotations and bundle surfaces |

FA/RGB and native tractograms stay with GameBrain. BraDiPho bundle surfaces stay
with Dissection. Similar names do not make these scientifically interchangeable.
Keep geometry, units, transforms, label tables and texture provenance unchanged.

## First boundary implemented

`web/server/dissectionApi.ts` now owns dissection route dispatch and its upload
disk check. It composes the existing import and asset handlers. It receives the
private workspace root, read-only reference root, Python executable and task
supervisor explicitly. `plugin.ts` remains the integrated coordinator; its global
busy, cancellation and delete-all behavior is retained.

Synthetic tests cover route delegation, private epoch isolation, shared reference
reads, task reset without file deletion, disk rejection and cross-domain busy
protection. No user image imports or registrations are used for these tests.

## Remaining extraction, in order

1. Extract the Dissection application shell from `web/src/App.tsx`: header,
   import dialog, specimen/epoch selection, help, task progress and delete-all.
   Reuse existing controls and styles without redesigning the viewer.
2. Remove the dissection renderer's incidental dependency on Allen/native code:
   `DissectionTractographyLayers.tsx` currently imports `LayeredAtlasRenderer`
   from the mixed `SceneSupport.tsx`. Extract only the required renderer helper.
3. Give each application its own startup, environment checks and dependencies.
   Dissection must not require ANTs or TensorFlow. The current
   `requirements-dissection.txt` includes the shared scientific requirements,
   so copying it as-is would retain that unwanted dependency.
4. Copy the completed Dissection application into a new repository, with its
   applicable tests, notices, attribution and data-download manifest. Initially
   copy small neutral helpers; do not introduce a third shared-package repository.
5. Test both applications independently before removing dissection code from
   GameBrain. Keep the integrated checkpoint available throughout.

Server infrastructure needed by both: browser session ownership, safe file
serving, upload validation, short Windows paths, task supervision/cancellation,
queue and disk protection. Do not copy only the viewer and omit these protections.
The final applications need distinct ports, cookies, browser storage keys,
mutable data roots and exclusive locks. Cookies are scoped by hostname, not port:
different localhost ports alone do not isolate session cookies.

## Data preservation checklist

Local inventory on 2026-12-18 (approximate GiB, not a backup or checksum audit):

| Existing path | Size | Treatment |
| --- | ---: | --- |
| `.gb` | 10.43 | Mixed private sessions; inspect each session's contents and preserve ownership |
| `registration/imports` | 0.66 | Legacy native images and associated results stay with GameBrain |
| `registration/uploads` | 0.01 | Preserve until pending/legacy jobs are identified |
| `registration/sessions` | <0.01 | Legacy session metadata/locks; do not infer ownership from directory names |
| `Diff` | 0.08 | Original diffusion datasets stay with GameBrain |
| `Mesh` | 22.75 | Original/imported/prepared dissection assets go to Dissection |
| `Bradipho` | 34.40 | Reference datasets and prepared assets go to Dissection |

Before migration:

- Stop both applications and confirm no import, conversion or registration runs.
- Create a separate backup with sufficient free space. Inventory every file by
  relative path, byte size and SHA-256; verify the backup against the source.
- Copy, do not move, data into the respective new roots. Verify destination
  checksums before enabling either application. Retain all originals.
- Separate each mixed `.gb` workspace by content while preserving its full owner
  digest and mapping. Preserve native image IDs and dissection asset references.
  Never grant the first visitor ownership of an existing directory.
- Migrate browser/session access explicitly; keep a rollback mapping private and
  outside Git. New cookie names alone would make previous work appear missing.
- Do not point both applications at the same mutable data directory. Do not use
  `GAMEBRAIN_DATA_DIR` as a migration shortcut: current startup can move legacy
  storage automatically. Shared reference assets may only be read-only.
- Verify specimen 01/02, imported epochs/textures/closures, native images and
  registration/tractogram results manually before retiring the integrated app.

BraDiPho release URLs currently belong to the GameBrain distribution. Keep them
working until a deliberate, verified relocation; do not remove published assets
or change dataset licenses as part of the split.

## Scope and limits

No second remote repository has been created yet. No data migration, session
cookie migration, environment split or independent Dissection build is complete.
Public hosting and virtual-machine setup remain outside this work.
