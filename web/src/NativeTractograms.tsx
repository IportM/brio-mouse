import { useEffect, useLayoutEffect, useState } from "react";
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, type Plane } from "three";
import { useThree } from "@react-three/fiber";
import type { TractogramData } from "./nativeTractSlice";
import { tractDirectionColors, tractLinearColors, type TractColorMode } from "./tractDirectionColors";
import { writeTractSegmentIndices } from "./nativeTractRegions";

export type NativeTractogram = {
  id: string; name: string; source_file: string;
  point_count: number; streamline_count: number; segment_count: number;
};

export default function NativeTractogramLines({ entry, visible, color, clipping, onError, onData, renderOrder, colorMode, streamlineMask }: {
  entry: NativeTractogram; visible: boolean; color: string; clipping: Plane | null; colorMode: TractColorMode;
  onError: (id: string, message: string) => void;
  onData: (id: string, data: TractogramData) => void;
  renderOrder: number;
  streamlineMask?: Uint8Array | null;
}) {
  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  const [offsets, setOffsets] = useState<Uint32Array | null>(null);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    const controller = new AbortController();
    let prepared: BufferGeometry | null = null;
    const load = async (file: string) => {
      const response = await fetch(`/api/import/tractograms/${entry.id}/${file}.bin`, { signal: controller.signal });
      if (!response.ok) throw new Error("Could not load tractogram.");
      return response.arrayBuffer();
    };
    void Promise.all([load("positions"), load("offsets")]).then(([positions, offsets]) => {
      if (controller.signal.aborted) return;
      if (positions.byteLength !== entry.point_count * 12 || offsets.byteLength !== (entry.streamline_count + 1) * 4) throw new Error("Invalid tractogram dimensions.");
      const starts = new Uint32Array(offsets);
      if (starts[0] !== 0 || starts[starts.length - 1] !== entry.point_count
        || entry.segment_count !== entry.point_count - entry.streamline_count) throw new Error("Invalid trajectory offsets.");
      const indices = new Uint32Array(entry.segment_count * 2);
      for (let line = 0; line < entry.streamline_count; line++) {
        if (starts[line + 1] <= starts[line] + 1 || starts[line + 1] > entry.point_count) throw new Error("Invalid trajectory length.");
      }
      const points = new Float32Array(positions);
      prepared = new BufferGeometry();
      prepared.setAttribute("position", new BufferAttribute(points, 3));
      prepared.setAttribute("color", new BufferAttribute(tractLinearColors(tractDirectionColors(points, starts)), 3, true));
      prepared.setIndex(new BufferAttribute(indices, 1).setUsage(DynamicDrawUsage));
      prepared.computeBoundingSphere();
      onData(entry.id, { positions: points, offsets: starts });
      setOffsets(starts);
      setGeometry(prepared);
    }).catch((error) => { if (!controller.signal.aborted) onError(entry.id, error instanceof Error ? error.message : "Tractogram unavailable."); });
    return () => { controller.abort(); prepared?.dispose(); };
  }, [entry.id, entry.point_count, entry.segment_count, entry.streamline_count, onError, onData]);
  useLayoutEffect(() => {
    if (!geometry || !offsets) return;
    try {
      const index = geometry.getIndex()!;
      const count = writeTractSegmentIndices(offsets, index.array as Uint32Array, streamlineMask);
      geometry.setDrawRange(0, count);
      if (count) { index.clearUpdateRanges(); index.addUpdateRange(0, count); index.needsUpdate = true; }
    } catch (error) {
      geometry.setDrawRange(0, 0); onError(entry.id, error instanceof Error ? error.message : "Could not filter tractogram.");
    }
    invalidate();
  }, [geometry, offsets, streamlineMask, entry.id, onError, invalidate]);
  if (!geometry) return null;
  // Draw after the translucent context, without disabling opaque slice occlusion.
  return <lineSegments geometry={geometry} visible={visible} renderOrder={renderOrder} raycast={() => undefined}>
    <lineBasicMaterial key={colorMode} color={colorMode === "direction" ? "#ffffff" : color} vertexColors={colorMode === "direction"} transparent opacity={0.95} depthTest depthWrite={false} toneMapped={false} clippingPlanes={clipping ? [clipping] : []} />
  </lineSegments>;
}
