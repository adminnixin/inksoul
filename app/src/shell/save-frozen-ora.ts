import { encodeFrozenOra, type FrozenOra, type SavedOra, type WorkerReply } from "./frozen-ora.ts";
import type { PaintingDataNode } from "../backend/workpiece/painting-workpiece.ts";

declare const __INKSOUL_SAVE_WORKER__: string;

// Only transfer arrays already owned by this save. exportData() allocates fresh
// masks and tile regions, and the GL readback is a standalone copy. References,
// desk bytes, recordings and unknown entries may still be in use by the editor.
function ownedBuffers(job: FrozenOra): ArrayBuffer[] {
  const only = new Set<ArrayBuffer>();
  function collect(view?: Uint8Array | Uint8ClampedArray): void {
    if (view && view.buffer instanceof ArrayBuffer) only.add(view.buffer);
  }
  function visit(nodes: PaintingDataNode[]): void {
    for (const node of nodes) {
      if ("children" in node) visit(node.children);
      else { collect(node.mask); collect(node.pixels?.bytes); }
    }
  }
  visit(job.frozen.nodes);
  collect(job.opts.mergedBytes?.data);
  return [...only];
}

export async function saveFrozenOra(job: FrozenOra): Promise<SavedOra> {
  if (typeof __INKSOUL_SAVE_WORKER__ === "undefined" || typeof Worker === "undefined") return encodeFrozenOra(job);
  const buffers = ownedBuffers(job);
  if (buffers.reduce((sum, b) => sum + b.byteLength, 0) < 8 * 1024 * 1024) return encodeFrozenOra(job);
  let worker: Worker;
  try {
    worker = new Worker(new URL("dist/" + __INKSOUL_SAVE_WORKER__, document.baseURI), { name: "InkSoul ORA" });
  } catch { return encodeFrozenOra(job); }

  // A blocked or missing asset must never prevent saving. Once the worker has
  // accepted the transfer, any failure must keep the work dirty, never silently
  // take a replacement snapshot of a different artwork or revision.
  let transferred = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<SavedOra>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("ORA worker startup timeout")), 5000);
      worker.onerror = e => { e.preventDefault(); reject(new Error(e.message || "ORA worker error")); };
      worker.onmessageerror = () => reject(new Error("ORA worker response error"));
      worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
        if ("ready" in data && !transferred) {
          clearTimeout(timer);
          try {
            worker.postMessage(job, buffers);
            transferred = true;
            timer = setTimeout(() => reject(new Error("ORA worker timed out")), 180000);
          } catch (err) { reject(err); }
        } else if ("bytes" in data && data.bytes instanceof Blob && data.bytes.size > 0) resolve(data);
        else reject(new Error("error" in data ? data.error : "Invalid ORA response"));
      };
    });
  } catch (err) {
    if (transferred || buffers.some(b => !b.byteLength)) throw err;
    return encodeFrozenOra(job);
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
