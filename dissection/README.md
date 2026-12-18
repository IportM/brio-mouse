# Dissection

Requires Node.js 22+ and Python 3.12 (64-bit).

If reading this inside GameBrain/dissection, first export from GameBrain/web:
`node scripts/export-dissection.mjs --to ../../Dissection` (the destination must not exist).

```bash
cd web
npx --yes pnpm@10 install
npx --yes pnpm@10 run setup
npx --yes pnpm@10 run download:data
npx --yes pnpm@10 run dev
```

Open http://127.0.0.1:5174. ANTs and TensorFlow are not required.
Import GLB files, or OBJ files together with their MTL and textures.

Existing GameBrain data: see `MIGRATION.md` before copying anything.
Private data is browser-specific; Delete all never removes built-in specimens.
Source checkpoint: GameBrain `1ba70c9`, tag `integrated-before-split-2026-12-18`.
BraDiPho data keeps its source attribution and licence, displayed in the viewer.
