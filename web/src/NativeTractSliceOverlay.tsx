import { useEffect, useRef, useState } from "react";
import type { TractogramData, TractSlicePlane } from "./nativeTractSlice";
import type { ImportedManifest } from "./data";
import type { TractColorMode } from "./tractDirectionColors";
import type { TractRegionFilter, TractRegionQuery, TractRegionResult } from "./nativeTractRegions";

type Result = { id: string; segments: Float32Array; colors: Uint8Array; brightness: Uint8Array };
type Query = { type: "slice"; requestId: number; shape: number[]; plane: TractSlicePlane; index: number; thicknessVoxels: number; filter: TractRegionQuery | null };

export default function NativeTractSliceOverlay({ sources, grid, plane, index, layers, opacity, enabled, onError, onCanvasChange, colorMode, thicknessVoxels, lineWidth, depthFade, regionFilter = null, onRegionResult }: {
  sources: Record<string, TractogramData>; grid: NonNullable<ImportedManifest["native"]>; plane: TractSlicePlane; index: number;
  layers: { id: string; color: string; visible: boolean }[]; opacity: number; enabled: boolean; onError: (id: string, error: string) => void;
  onCanvasChange: (canvas: HTMLCanvasElement | null, plane: TractSlicePlane, index: number, thicknessVoxels: number) => void;
  colorMode: TractColorMode;
  thicknessVoxels: number; lineWidth: number; depthFade: boolean;
  regionFilter?: TractRegionFilter | null; onRegionResult?: (result: TractRegionResult) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [result, setResult] = useState<{ plane: TractSlicePlane; index: number; thicknessVoxels: number; filterKey: string | null; results: Result[] } | null>(null);
  const client = useRef<{ add: (id: string, data: TractogramData) => void; removeMissing: (ids: string[]) => void; atlas: (filter: TractRegionFilter | null) => void; query: (plane: TractSlicePlane, index: number, thicknessVoxels: number) => void } | null>(null);
  const current = useRef({ plane, index, thicknessVoxels, regionFilter, onRegionResult });
  current.current = { plane, index, thicknessVoxels, regionFilter, onRegionResult };

  useEffect(() => {
    let worker: Worker;
    try { worker = new Worker(new URL("./nativeTractSlice.worker.ts", import.meta.url), { type: "module" }); }
    catch { onError("slice", "Background tractogram rendering is unavailable."); return; }
    const sent = new Set<string>();
    let sequence = 0, busy = false, latest: Query | null = null;
    const pump = () => { if (!busy && latest) { busy = true; worker.postMessage(latest); } };
    const query = (plane: TractSlicePlane, index: number, thicknessVoxels: number) => {
      const filter = current.current.regionFilter;
      latest = { type: "slice", requestId: ++sequence, shape: grid.shape, plane, index, thicknessVoxels, filter: filter ? { key: filter.key, targets: filter.targets } : null };
      pump();
    };
    worker.onmessage = (event) => {
      const message = event.data;
      if (message.type === "ready") { query(current.current.plane, current.current.index, current.current.thicknessVoxels); return; }
      if (message.type === "error") {
        onError("slice", message.message);
        if (message.requestId !== undefined) busy = false;
        return;
      }
      busy = false;
      if (message.filterResult && message.filterResult.key === current.current.regionFilter?.key) current.current.onRegionResult?.(message.filterResult);
      if (latest && message.requestId === latest.requestId) {
        setResult({ plane: latest.plane, index: latest.index, thicknessVoxels: latest.thicknessVoxels, filterKey: message.filterKey ?? null, results: message.results });
      } else pump();
    };
    worker.onerror = () => { busy = false; onError("slice", "Could not prepare tractogram intersections."); };
    client.current = {
      query,
      removeMissing(ids) {
        const keep = new Set(ids), removed = [...sent].filter((id) => !keep.has(id));
        if (removed.length) { for (const id of removed) sent.delete(id); worker.postMessage({ type: "remove", ids: removed }); }
      },
      atlas(filter) {
        if (!filter) { worker.postMessage({ type: "atlas", atlas: null }); return; }
        const labels = filter.labels.slice(), hemispheres = filter.hemispheres.slice();
        worker.postMessage({ type: "atlas", atlas: { labels, hemispheres, shape: grid.shape } }, [labels.buffer, hemispheres.buffer]);
      },
      add(id, data) {
        if (sent.has(id)) return;
        try {
          const positions = data.positions.slice(), offsets = data.offsets.slice();
          worker.postMessage({ type: "add", id, positions, offsets, affine: grid.affine_mm, shape: grid.shape }, [positions.buffer, offsets.buffer]);
          sent.add(id);
        } catch { onError("slice", "Not enough memory to prepare tractogram intersections."); }
      },
    };
    return () => { client.current = null; worker.terminate(); };
  }, [grid, onError]);

  useEffect(() => {
    client.current?.removeMissing(Object.keys(sources));
    for (const [id, data] of Object.entries(sources)) client.current?.add(id, data);
  }, [sources, grid]);
  useEffect(() => { client.current?.atlas(current.current.regionFilter); }, [grid, regionFilter?.labels, regionFilter?.hemispheres]);
  useEffect(() => { client.current?.query(plane, index, thicknessVoxels); }, [plane, index, grid, thicknessVoxels, regionFilter?.key]);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    target.width = plane === "sagittal" ? grid.shape[1] : grid.shape[0];
    target.height = plane === "axial" ? grid.shape[1] : grid.shape[2];
    const context = target.getContext("2d")!;
    if (!enabled || !result || result.plane !== plane || result.index !== index || result.thicknessVoxels !== thicknessVoxels || result.filterKey !== (regionFilter?.key ?? null)) {
      onCanvasChange(null, plane, index, thicknessVoxels);
      return;
    }
    context.globalAlpha = opacity;
    context.lineWidth = lineWidth;
    context.lineCap = "round";
    for (const layer of layers) {
      if (!layer.visible) continue;
      const entry = result.results.find((entry) => entry.id === layer.id);
      if (!entry) continue;
      const { segments, colors, brightness } = entry;
      // Batch nearby colours to avoid a canvas stroke/gradient per segment.
      const paths = new Map<number, Path2D>();
      for (let i = 0; i < segments.length; i += 4) {
        const c = i / 4 * 3;
        const color = colorMode === "direction" ? (Math.round(colors[c] / 17) << 8) | (Math.round(colors[c + 1] / 17) << 4) | Math.round(colors[c + 2] / 17) : 0;
        const intensity = depthFade ? Math.round(brightness[i / 4] / 17) : 15;
        if (!intensity) continue;
        const key = (color << 4) | intensity;
        let path = paths.get(key);
        if (!path) { path = new Path2D(); paths.set(key, path); }
        const x = segments[i], y = segments[i + 1], u = segments[i + 2], v = segments[i + 3];
        path.moveTo(x, y);
        path.lineTo(Math.abs(u - x) + Math.abs(v - y) < .01 ? u + .01 : u, v);
      }
      for (const [key, path] of paths) {
        const intensity = (key & 15) / 15, color = key >> 4;
        const rgb = colorMode === "direction" ? [(color >> 8) * 17, ((color >> 4) & 15) * 17, (color & 15) * 17]
          : [16, 8, 0].map((shift) => (parseInt(layer.color.slice(1), 16) >> shift) & 255);
        context.strokeStyle = `rgb(${rgb.map((value) => Math.round(value * intensity)).join(",")})`;
        context.stroke(path);
      }
    }
    const snapshot = document.createElement("canvas");
    snapshot.width = target.width; snapshot.height = target.height;
    snapshot.getContext("2d")!.drawImage(target, 0, 0);
    onCanvasChange(snapshot, plane, index, thicknessVoxels);
  }, [result, plane, index, layers, opacity, enabled, grid, onCanvasChange, colorMode, thicknessVoxels, lineWidth, depthFade, regionFilter?.key]);
  return <canvas ref={canvas} className="native-tract-slice-overlay" aria-label={`Tractogram intersections in a ${thicknessVoxels}-voxel slab`}
    data-ready={Boolean(enabled && Object.keys(sources).length > 0 && result?.plane === plane && result?.index === index
      && result.thicknessVoxels === thicknessVoxels && result.filterKey === (regionFilter?.key ?? null) && result.results.length === Object.keys(sources).length)} />;
}
