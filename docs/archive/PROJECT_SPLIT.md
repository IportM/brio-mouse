# Project separation

> Historical extraction record. The temporary `dissection/` source snapshot and its
> export commands have since been removed from BRIO Mouse. Their preserved code is
> maintained in [BRIO Dissection](https://github.com/IportM/brio-dissection).
> Original local datasets remain untouched. See [current architecture](../development.md).

## Safe starting point

- Integrated version: commit `1ba70c9b6f30daffe0ba7b6e26ef5d58d43a3909`.
- Published tag: `integrated-before-split-2026-12-18`.
- Preparation branch: `codex/split-allen-dissection`.
- The mouse application and the standalone Dissection application now have separate entry points, servers and setup commands.
- Local standalone repository: `C:\Users\Mat_Game\Desktop\Game_Dev\Dissection`.
- The `dissection/` source snapshot in this branch can recreate that repository using `web/scripts/export-dissection.mjs --to EMPTY_DIRECTORY`.
- Original datasets remain in place. A separate local copy of 10,161 files (71,626,070,054 bytes, about 66.7 GiB) was verified by SHA-256 in the new project. Its private `migration-report.json` records the copy; datasets are not committed to either Git repository.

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

`dissection/web/server/dissectionApi.ts` owns dissection route dispatch and its
upload disk check. The standalone `sessionApi.ts` composes it with session
ownership, queue, disk protection, dependency checks, cancellation and deletion.
The mouse `plugin.ts` no longer routes dissection operations, and its delete-all
operation preserves existing Mesh files for rollback or later migration.

Synthetic tests cover route delegation, private epoch isolation, shared reference
reads, task reset without file deletion, disk rejection and cross-domain busy
protection. No user image imports or registrations are used for these tests.

## Extraction completed

1. Dissection has its own React shell with imports, specimen/epoch selection,
   guided help, performance recording, task controls, reset and deletion. Viewer,
   annotation and bundle components are copied from the integrated application.
2. `LayeredSceneRenderer.tsx` removes the renderer's dependency on the mixed
   Allen/native scene helpers. Geometry, textures and scientific data are unchanged.
3. Dissection has mesh-only Python requirements and its own setup/probe. Allen
   no longer requires mesh preparation packages or downloads BraDiPho in setup.
4. The standalone directory has no imports into its parent GameBrain checkout.
   It builds on its own and owns its data-download manifest. Existing published
   dataset release URLs remain unchanged.
5. Allen's UI and active server no longer include dissection. The old unused
   dissection source modules/tests remain temporarily in this branch as a recovery
   aid; deleting those files is deferred until the user validates the new app.

Server infrastructure needed by both: browser session ownership, safe file
serving, upload validation, short Windows paths, task supervision/cancellation,
queue and disk protection. Do not copy only the viewer and omit these protections.
The applications use distinct ports (5173 and 5174), cookies, mutable data roots
and exclusive locks. Browser settings are isolated by their different origins.
Dissection can adopt the previous browser cookie only when its digest matches
an explicitly copied session. It never adopts unowned data.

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

## Verification and remaining work

- Both production builds pass. Synthetic tests cover migration hashes,
  destination conflicts, ownership recovery, deletion boundaries, independent
  bundled-server startup and the complete Dissection interface on desktop/mobile.
- No user import or registration was launched for verification. The user must
  check personal epoch recovery in their usual browser and validate real imports
  and scientific appearance. Windows was tested here, not macOS/Linux.
- The standalone app's first local launch reuses the already installed Python
  through `GAMEBRAIN_PYTHON`; a clean installation uses its own mesh-only setup.
- Published project names: BRIO Mouse (`IportM/brio-mouse`, formerly `IportM/GameBrain`)
  and BRIO Dissection (`IportM/brio-dissection`). The integrated snapshot tag is retained.
  Local folders and legacy cookies/environment variables keep their existing names
  to preserve paths and browser ownership.
- BraDiPho release assets remain in the renamed `brio-mouse` repository. The
  downloader uses that canonical host and still accepts historical manifests.
  Published archives, labels and checksums are not rewritten or moved.
- Both apps have independent compute queues. On the same host, avoid starting
  two heavy calculations simultaneously until their combined memory use is measured.
- Do not delete the original datasets or the integrated checkpoint yet. The
  verified local copy is on the same drive, not an off-machine backup.
- Public hosting and virtual-machine setup remain outside this work.
