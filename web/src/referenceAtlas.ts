import type { ImportedManifest } from "./data";
import type { DetailedAnnotationStructure } from "./detailedAnnotations";
import type { Hemisphere } from "./regionSelection";

export type ReferenceAtlasAssets = {
  base: string;
  volume: string;
  labels: string;
  hemispheres: string;
  surface: string;
  mask: string;
  regionMesh: (id: number, hemisphere: Hemisphere) => string;
};

export type ReferenceAtlasManifest = {
  id: "duke"; version: string; resolution_um: 25;
  source_resolution_um: 15; citation: string; license: "CC-BY-NC-SA-4.0";
  source_url: string; structures: DetailedAnnotationStructure[];
  viewer: ImportedManifest;
  assets_base: string;
};

export function referenceAtlasAssets(manifest: ReferenceAtlasManifest): ReferenceAtlasAssets {
  const base = manifest.assets_base;
  if (!/^\/duke\/versions\/[a-zA-Z0-9-]+$/.test(base)) throw new Error("Invalid Duke asset location.");
  return { base, volume: `${base}/native-volume.bin`, labels: `${base}/labels.bin`,
    hemispheres: `${base}/hemispheres.bin`, surface: `${base}/brain.glb`, mask: `${base}/mask.bin`,
    regionMesh: (id, hemisphere) => {
      if (!Number.isSafeInteger(id) || id < 1 || !["left", "right", "both"].includes(hemisphere)) throw new Error("Invalid reference region.");
      return `${base}/regions/${id}-${hemisphere}.glb`;
    } };
}

export function validateReferenceAtlas(value: ReferenceAtlasManifest) {
  if (value.id !== "duke" || value.resolution_um !== 25 || value.source_resolution_um !== 15
    || value.license !== "CC-BY-NC-SA-4.0" || !value.version || !Array.isArray(value.structures)
    || !value.viewer?.native || value.viewer.native.assumed_mm) throw new Error("Invalid Duke manifest.");
  referenceAtlasAssets(value);
  const grid = value.viewer.native;
  if (grid.shape.length !== 3 || grid.shape.some((n) => !Number.isSafeInteger(n) || n < 1)
    || grid.shape.reduce((a, b) => a * b, 4) > 512 * 1024 ** 2
    || grid.spacing_mm.some((n) => Math.abs(n - .025) > 1e-8)
    || grid.affine_mm.length !== 4 || grid.affine_mm.some((row) => row.length !== 4 || row.some((n) => !Number.isFinite(n)))) throw new Error("Invalid Duke display grid.");
  const ids = new Set<number>();
  for (const region of value.structures) {
    if (!Number.isSafeInteger(region.id) || region.id < 1 || ids.has(region.id) || !Array.isArray(region.path)
      || !/^#[0-9a-f]{6}$/i.test(region.color)) throw new Error("Invalid Duke structures.");
    ids.add(region.id);
  }
  return value;
}
