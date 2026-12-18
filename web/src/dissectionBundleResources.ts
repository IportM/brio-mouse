import { BufferAttribute, Color, Mesh, type BufferGeometry, type Group } from "three";

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
// Match the existing Float32 output exactly, without repeating sRGB transfer math per vertex.
const srgb8ToLinear = Float32Array.from({ length: 256 }, (_, value) => new Color().setRGB(value / 255, 0, 0).convertSRGBToLinear().r);

export async function compactBundleColors(geometry: BufferGeometry, signal: AbortSignal) {
  const colors = geometry.getAttribute("color"), positions = geometry.getAttribute("position");
  if (!colors || colors.count !== positions.count || colors.count === 0 || ![3, 4].includes(colors.itemSize)) throw new Error("Missing source bundle colors.");
  const channels = colors.itemSize;
  const bytes = colors instanceof BufferAttribute && colors.normalized && colors.array instanceof Uint8Array ? colors.array : undefined;
  const rgba = [colors.getX(0), colors.getY(0), colors.getZ(0), channels === 4 ? colors.getW(0) : 1];
  let uniform = true;
  for (let i = 0; i < colors.count; i++) {
    const offset = i * channels;
    const different = bytes
      ? bytes[offset] !== bytes[0] || bytes[offset + 1] !== bytes[1] || bytes[offset + 2] !== bytes[2] || (channels === 4 && bytes[offset + 3] !== bytes[3])
      : colors.getX(i) !== rgba[0] || colors.getY(i) !== rgba[1] || colors.getZ(i) !== rgba[2] || (channels === 4 && colors.getW(i) !== rgba[3]);
    if (different) { uniform = false; break; }
    if (i % 131072 === 131071) { await yieldToBrowser(); signal.throwIfAborted(); }
  }
  signal.throwIfAborted();
  if (uniform) {
    // One exact material colour replaces repeated per-vertex RGBA, including alpha.
    geometry.deleteAttribute("color");
    return { color: new Color().setRGB(rgba[0], rgba[1], rgba[2]).convertSRGBToLinear(), vertexColors: false, alpha: rgba[3], sourceAlpha: rgba[3] < 1 };
  }
  const linear = new Float32Array(colors.count * channels), color = new Color();
  let alpha = false;
  for (let i = 0; i < colors.count; i++) {
    const offset = i * channels;
    if (bytes) {
      linear[offset] = srgb8ToLinear[bytes[offset]];
      linear[offset + 1] = srgb8ToLinear[bytes[offset + 1]];
      linear[offset + 2] = srgb8ToLinear[bytes[offset + 2]];
    } else color.setRGB(colors.getX(i), colors.getY(i), colors.getZ(i)).convertSRGBToLinear().toArray(linear, offset);
    if (channels === 4) {
      const sourceAlpha = bytes ? bytes[offset + 3] / 255 : colors.getW(i);
      linear[offset + 3] = sourceAlpha; alpha ||= sourceAlpha < 1;
    }
    if (i % 131072 === 131071) { await yieldToBrowser(); signal.throwIfAborted(); }
  }
  signal.throwIfAborted();
  // BufferAttribute retains this array; Float32BufferAttribute would copy it again.
  geometry.setAttribute("color", new BufferAttribute(linear, channels));
  return { color: new Color(1, 1, 1), vertexColors: true, alpha: 1, sourceAlpha: alpha };
}

let pendingDecode: Promise<unknown> = Promise.resolve();
export function bundleGeometryBytes(scene: Group) {
  const buffers = new Set<ArrayBufferLike>();
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    for (const attribute of Object.values(geometry.attributes)) {
      const array = attribute instanceof BufferAttribute ? attribute.array : attribute.data.array;
      buffers.add(array.buffer);
    }
    if (geometry.index) buffers.add(geometry.index.array.buffer);
  });
  return [...buffers].reduce((sum, buffer) => sum + buffer.byteLength, 0);
}

export function withBundleDecodeSlot<T>(signal: AbortSignal, load: () => Promise<T>): Promise<T> {
  const task = pendingDecode.then(() => { signal.throwIfAborted(); return load(); });
  // Keep the slot until decoding/conversion finishes, even after cancellation.
  pendingDecode = task.catch(() => undefined);
  return task;
}

export function createBundleLoadQueue(budget = 256 * 1024 ** 2) {
  type Job = { bytes: number; signal: AbortSignal; run: () => void; cancel: () => void };
  const waiting: Job[] = [];
  let running = 0, bytes = 0;
  const pump = () => {
    while (waiting.length) {
      const next = waiting[0];
      // One oversized file is allowed alone; there is never more than one file ahead.
      if (running && (running >= 2 || bytes + next.bytes > budget)) return;
      waiting.shift(); next.signal.removeEventListener("abort", next.cancel);
      running++; bytes += next.bytes; next.run();
    }
  };
  return <T,>(signal: AbortSignal, load: () => Promise<T>, size = budget): Promise<T> => new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason ?? new DOMException("Cancelled", "AbortError")); return; }
    const job: Job = {
      bytes: Number.isSafeInteger(size) && size > 0 ? size : budget, signal,
      run() {
        void Promise.resolve().then(() => { signal.throwIfAborted(); return load(); }).then(resolve, reject).finally(() => {
          running--; bytes -= job.bytes; pump();
        });
      },
      cancel() {
        const index = waiting.indexOf(job);
        if (index >= 0) { waiting.splice(index, 1); reject(signal.reason ?? new DOMException("Cancelled", "AbortError")); pump(); }
      },
    };
    signal.addEventListener("abort", job.cancel, { once: true }); waiting.push(job); pump();
  });
}

export const withBundleLoadSlot = createBundleLoadQueue();

export function createBundleSceneCache(dispose: (scene: Group) => void, budget = 128 * 1024 ** 2) {
  const idle = new Map<string, { scene: Group; bytes: number }>();
  let bytes = 0;
  return {
    take(key: string) {
      const entry = idle.get(key);
      if (!entry) return undefined;
      idle.delete(key); bytes -= entry.bytes; return entry.scene;
    },
    store(key: string, scene: Group) {
      const previous = idle.get(key);
      if (previous) { idle.delete(key); bytes -= previous.bytes; if (previous.scene !== scene) dispose(previous.scene); }
      const size = bundleGeometryBytes(scene);
      if (size > budget) { dispose(scene); return; }
      idle.set(key, { scene, bytes: size }); bytes += size;
      while (idle.size > 2 || bytes > budget) {
        const [oldKey, old] = idle.entries().next().value!;
        idle.delete(oldKey); bytes -= old.bytes; dispose(old.scene);
      }
    },
    clear() { for (const { scene } of idle.values()) dispose(scene); idle.clear(); bytes = 0; },
  };
}
