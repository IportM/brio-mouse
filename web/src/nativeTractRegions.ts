import type { DetailedAnnotationStructure } from "./detailedAnnotations";
import type { SelectedRegion } from "./regionSelection";
import type { TractogramData } from "./nativeTractSlice";

export type TractRegionQuery = { key: string; targets: [number, number][] };
export type TractRegionFilter = TractRegionQuery & { labels: Uint32Array; hemispheres: Uint8Array };
export type TractRegionResult = { key: string; entries: { id: string; mask: Uint8Array; matched: number; total: number }[] };

export function tractRegionTargets(selections: SelectedRegion[], structures: DetailedAnnotationStructure[]): [number, number][] {
  const targets = new Map<number, number>();
  for (const selection of selections) {
    const side = selection.hemisphere === "left" ? 1 : selection.hemisphere === "right" ? 2 : 3;
    const add = (id: number) => targets.set(id, (targets.get(id) ?? 0) | side);
    add(selection.id);
    for (const structure of structures) if (structure.path.includes(selection.id)) add(structure.id);
  }
  return [...targets].sort(([a], [b]) => a - b);
}

export function tractRegionVolume(labels: Uint32Array, hemispheres: Uint8Array, shape: number[], targets: [number, number][]) {
  if (shape.length !== 3 || shape.some((n) => !Number.isSafeInteger(n) || n <= 0)
    || labels.length !== shape[0] * shape[1] * shape[2] || hemispheres.length !== labels.length) throw new Error("Region filter grid mismatch.");
  const allowed = new Map(targets), roi = new Uint8Array(labels.length);
  for (let i = 0; i < labels.length; i++) {
    const side = allowed.get(labels[i]);
    if (labels[i] && side && (side === 3 || ((hemispheres[i] === 1 || hemispheres[i] === 2) && (side & hemispheres[i])))) roi[i] = 1;
  }
  return roi;
}

// Voxel traversal, not point sampling: a long segment must not skip a thin region.
// Integer voxel coordinates are centres; cells have half-open boundaries at +/- 0.5.
function segmentCrosses(positions: Float32Array, a: number, b: number, shape: number[], roi: Uint8Array) {
  let enter = 0, leave = 1;
  for (let axis = 0; axis < 3; axis++) {
    const p = positions[a + axis] + .5, delta = positions[b + axis] - positions[a + axis];
    if (!Number.isFinite(p) || !Number.isFinite(delta)) throw new Error("Invalid trajectory coordinates.");
    if (delta === 0) { if (p < 0 || p >= shape[axis]) return false; }
    else {
      const first = -p / delta, last = (shape[axis] - p) / delta;
      enter = Math.max(enter, Math.min(first, last)); leave = Math.min(leave, Math.max(first, last));
      if (enter > leave) return false;
    }
  }
  const px = positions[a] + .5, py = positions[a + 1] + .5, pz = positions[a + 2] + .5;
  const dx = positions[b] - positions[a], dy = positions[b + 1] - positions[a + 1], dz = positions[b + 2] - positions[a + 2];
  let x = Math.min(shape[0] - 1, Math.max(0, Math.floor(px + dx * enter)));
  let y = Math.min(shape[1] - 1, Math.max(0, Math.floor(py + dy * enter)));
  let z = Math.min(shape[2] - 1, Math.max(0, Math.floor(pz + dz * enter)));
  if (enter === leave) {
    const vx = px + dx * enter, vy = py + dy * enter, vz = pz + dz * enter;
    if (vx < 0 || vx >= shape[0] || vy < 0 || vy >= shape[1] || vz < 0 || vz >= shape[2]) return false;
  }
  const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
  let tx = dx ? (x + (dx > 0 ? 1 : 0) - px) / dx : Infinity;
  let ty = dy ? (y + (dy > 0 ? 1 : 0) - py) / dy : Infinity;
  let tz = dz ? (z + (dz > 0 ? 1 : 0) - pz) / dz : Infinity;
  const limit = shape[0] + shape[1] + shape[2] + 3;
  for (let step = 0; step < limit; step++) {
    if (roi[(x * shape[1] + y) * shape[2] + z]) return true;
    const next = Math.min(tx, ty, tz);
    if (!Number.isFinite(next) || next > leave) break;
    const tolerance = Number.EPSILON * 8 * Math.max(1, Math.abs(next));
    if (tx <= next + tolerance) { x += sx; tx += 1 / Math.abs(dx); }
    if (ty <= next + tolerance) { y += sy; ty += 1 / Math.abs(dy); }
    if (tz <= next + tolerance) { z += sz; tz += 1 / Math.abs(dz); }
    if (x < 0 || x >= shape[0] || y < 0 || y >= shape[1] || z < 0 || z >= shape[2]) break;
  }
  return false;
}

export function tractRegionMask(data: TractogramData, shape: number[], roi: Uint8Array) {
  if (shape.length !== 3 || shape.some((n) => !Number.isSafeInteger(n) || n <= 0) || roi.length !== shape[0] * shape[1] * shape[2]
    || data.positions.length % 3 || data.offsets.length < 1 || data.offsets[0] !== 0 || data.offsets[data.offsets.length - 1] !== data.positions.length / 3) throw new Error("Invalid tractogram filter dimensions.");
  const mask = new Uint8Array(data.offsets.length - 1);
  let matched = 0;
  for (let line = 0; line < mask.length; line++) {
    if (data.offsets[line + 1] < data.offsets[line] + 2) throw new Error("Invalid trajectory offsets.");
    for (let point = data.offsets[line]; point < data.offsets[line + 1] - 1; point++) {
      if (segmentCrosses(data.positions, point * 3, (point + 1) * 3, shape, roi)) { mask[line] = 1; matched++; break; }
    }
  }
  return { mask, matched, total: mask.length };
}

export function writeTractSegmentIndices(offsets: Uint32Array, target: Uint32Array, mask?: Uint8Array | null) {
  if (mask === null) return 0;
  if (mask && mask.length !== offsets.length - 1) throw new Error("Invalid streamline selection.");
  let count = 0;
  for (let line = 0; line < offsets.length - 1; line++) {
    if (mask && !mask[line]) continue;
    for (let point = offsets[line]; point < offsets[line + 1] - 1; point++) {
      if (count + 2 > target.length) throw new Error("Invalid trajectory index capacity.");
      target[count++] = point; target[count++] = point + 1;
    }
  }
  return count;
}
