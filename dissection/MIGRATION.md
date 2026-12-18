# Recover existing data

Keep the integrated GameBrain checkout and its data. Git does not back up datasets.
Do not delete or move any original directory.

From this project's `web` directory, first inspect the copy plan:

```powershell
node scripts/migrate-gamebrain.mjs --from "C:\path\to\GameBrain"
```

Stop both sites. Then repeat with `--apply`. The command refuses running servers,
linked paths and differing destination files. It copies Mesh, Bradipho and only
the Mesh portion of private sessions, preserves session ownership and verifies
each file with SHA-256. A private `migration-report.json` records the copy.
Do not start either application until the command finishes successfully. If
interrupted, rerun it; identical completed files are reused, never overwritten.

Open the new site on **127.0.0.1**, in the same browser as the original site.
Its separate cookie recovers copied sessions only when the old cookie matches
their full ownership digest. A new browser never adopts someone else's data.
Do not clear browser cookies until you have checked your personal epochs.

The source must use the default `.gb` private storage and both servers must be
stopped. Custom storage locations and older unmigrated sessions need a separate
review; do not guess their ownership. Global legacy Mesh assets are preserved,
not silently assigned to the first visitor.

Check textures, epochs, closures, specimen 01/02, atlases and bundles before
retiring the integrated application. This migration never removes NIfTI data,
registrations, diffusion data or original dissection files from GameBrain.
