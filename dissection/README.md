# BRIO Dissection

**BRIO - Brain Research, Imaging and Observation.**
Dissection epochs, textured meshes, BraDiPho annotations and tractography.

Requires Node.js 22+ and Python 3.12 (64-bit).

```bash
git clone https://github.com/IportM/brio-dissection.git
cd brio-dissection/web
npx --yes pnpm@10 install
npx --yes pnpm@10 run setup
npx --yes pnpm@10 run download:data
npx --yes pnpm@10 run dev
```

Open http://127.0.0.1:5174. ANTs and TensorFlow are not required.
Import GLB files, or OBJ files together with their MTL and textures.

Existing GameBrain data: see `MIGRATION.md` before copying anything.
Existing local folders do not need renaming. For an existing checkout, start at `npx` from its `web` folder.
Private data is browser-specific; Delete all never removes built-in specimens.
Source checkpoint: GameBrain `1ba70c9`, tag `integrated-before-split-2026-12-18`.
BraDiPho data keeps its source attribution and licence, displayed in the viewer.
The prepared datasets remain hosted in [BRIO Mouse releases](https://github.com/IportM/brio-mouse/releases/tag/bradipho-data-v1). Downloads use the new address; legacy manifests remain accepted and archive checksums are unchanged.
