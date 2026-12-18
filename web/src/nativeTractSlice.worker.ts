import { centeredWorldToVoxels, tractSliceSegments, type TractogramData, type TractSlicePlane } from "./nativeTractSlice";
import { tractDirectionColors } from "./tractDirectionColors";
import { tractRegionMask, tractRegionVolume, type TractRegionQuery } from "./nativeTractRegions";

const bundles = new Map<string, TractogramData>();
let atlas: { labels: Uint32Array; hemispheres: Uint8Array; shape: number[] } | null = null;
let filterKey: string | null = null, roi: Uint8Array | null = null, filterDirty = false;
const matches = new Map<string, ReturnType<typeof tractRegionMask>>();
type Message = {
  type: "add"; id: string; positions: Float32Array; offsets: Uint32Array; affine: number[][]; shape: number[];
} | { type: "atlas"; atlas: typeof atlas }
  | { type: "remove"; ids: string[] }
  | { type: "slice"; requestId: number; shape: number[]; plane: TractSlicePlane; index: number; thicknessVoxels: number; filter?: TractRegionQuery | null };

self.onmessage = (event: MessageEvent<Message>) => {
  const message = event.data;
  try {
    if (message.type === "atlas") {
      atlas = message.atlas; filterKey = null; roi = null; matches.clear(); filterDirty = true;
      self.postMessage({ type: "ready" }); return;
    }
    if (message.type === "remove") {
      for (const id of message.ids) { bundles.delete(id); matches.delete(id); }
      filterDirty = true; self.postMessage({ type: "ready" }); return;
    }
    if (message.type === "add") {
      const colors = tractDirectionColors(message.positions, message.offsets);
      bundles.set(message.id, {
        positions: centeredWorldToVoxels(message.positions, message.affine, message.shape), offsets: message.offsets, colors,
      });
      matches.delete(message.id); filterDirty = true;
      self.postMessage({ type: "ready" });
      return;
    }
    const requestedKey = message.filter?.key ?? null;
    if (requestedKey !== filterKey) {
      matches.clear(); roi = null; filterKey = requestedKey; filterDirty = true;
      if (message.filter) {
        if (!atlas || atlas.shape.some((n, i) => n !== message.shape[i])) throw new Error("Registered labels are unavailable for tractogram filtering.");
        roi = tractRegionVolume(atlas.labels, atlas.hemispheres, message.shape, message.filter.targets);
      }
    }
    if (filterKey && !roi) throw new Error("Registered labels are unavailable for tractogram filtering.");
    if (roi) for (const [id, data] of bundles) {
      if (!matches.has(id)) { matches.set(id, tractRegionMask(data, message.shape, roi)); filterDirty = true; }
    }
    const results = [...bundles].map(([id, data]) => {
      const colors: number[] = [];
      const brightness: number[] = [];
      const segments = tractSliceSegments(data, message.shape, message.plane, message.index, colors, { thicknessVoxels: message.thicknessVoxels, brightness, streamlineMask: matches.get(id)?.mask });
      return { id, segments, colors: new Uint8Array(colors), brightness: new Uint8Array(brightness) };
    });
    const filterResult = filterKey && filterDirty ? { key: filterKey, entries: [...matches].map(([id, value]) => ({ id, ...value, mask: value.mask.slice() })) } : undefined;
    self.postMessage({ type: "slice", requestId: message.requestId, results, filterKey, filterResult }, {
      transfer: [...results.flatMap((entry) => [entry.segments.buffer, entry.colors.buffer, entry.brightness.buffer]), ...(filterResult?.entries.map((entry) => entry.mask.buffer) ?? [])],
    });
    filterDirty = false;
  } catch (error) {
    self.postMessage({ type: "error", requestId: message.type === "slice" ? message.requestId : undefined,
      message: error instanceof Error ? error.message : "Could not prepare tractogram intersections." });
  }
};
