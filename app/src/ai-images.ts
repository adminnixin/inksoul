import { invoke } from "@tauri-apps/api/core";
import { APP_NS } from "./config.ts";
import { decodeImageFile, imageSourceToBytes } from "./shell/image-io.ts";

import capabilities from "../ai-capabilities.json" with { type: "json" };
export { capabilities };
export type ImageSize = keyof typeof capabilities.sizes;
export const imageSizes = Object.keys(capabilities.sizes) as ImageSize[];
export interface EditPng { image: string; mask: string }
export interface GenerateOptions {
  prompt: string;
  size: ImageSize;
  quality: "low" | "medium" | "high";
  moderation: "auto" | "low";
  edit?: EditPng;
}
export interface AIProvider {
  generate(options: GenerateOptions, signal: AbortSignal): Promise<Blob>;
}

type NativeCall = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** Reserving a native job is local. Cancellation before the reservation comes
 * back never starts HTTP, and an old cancellation can only release its own ID. */
export function openAIProvider(call: NativeCall = invoke): AIProvider {
  return {
    async generate(options, signal) {
      signal.throwIfAborted();
      const id = await call("ai_prepare") as string;
      let cancel: (() => void) | undefined;
      try {
        signal.throwIfAborted();
        const interrupted = new Promise<never>((_, reject) => {
          cancel = () => reject(signal.reason);
          signal.addEventListener("abort", cancel, { once: true });
        });
        const raw = await Promise.race([call("ai_generate", { id, options }), interrupted]) as ArrayBuffer | number[];
        signal.throwIfAborted();
        return new Blob([raw instanceof ArrayBuffer ? raw : Uint8Array.from(raw)], { type: "image/png" });
      } catch (error) {
        // Also release unclaimed reservations after a rejected IPC payload.
        await call("ai_cancel", { id }).catch(() => {});
        throw error;
      } finally {
        if (cancel) signal.removeEventListener("abort", cancel);
      }
    },
  };
}

const CACHE = "generated-images@" + APP_NS;
const LAST = "./__inksoul_last_generated.png";
let lastWrite = Promise.resolve();
export const imageCache = {
  async read(): Promise<Blob | null> {
    const hit = await caches.match(LAST, { cacheName: CACHE });
    return hit ? hit.blob() : null;
  },
  save(image: Blob): Promise<void> {
    const write = lastWrite.then(async () => {
      const cache = await caches.open(CACHE);
      await cache.put(LAST, new Response(image));
    });
    lastWrite = write.catch(() => {});
    return write;
  },
  async clear(): Promise<void> { await lastWrite; await caches.delete(CACHE); },
};

export async function decodeAIImage(blob: Blob, expected?: ImageSize) {
  // Check stored results too, before dispatching to a native image decoder.
  if (blob.size < 33 || blob.size > capabilities.maxPng) throw new Error("invalid-image");
  const header = new DataView(await blob.slice(0, 24).arrayBuffer());
  const w = header.getUint32(16), h = header.getUint32(20);
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
      !imageSizes.some(s => (!expected || s === expected) && capabilities.sizes[s][0] === w && capabilities.sizes[s][1] === h)) {
    throw new Error("invalid-image");
  }
  const bitmap = await decodeImageFile(blob).catch(() => { throw new Error("invalid-image"); });
  try {
    if (bitmap.width !== w || bitmap.height !== h) throw new Error("invalid-image");
    return imageSourceToBytes(bitmap);
  } finally { if ("close" in bitmap) bitmap.close(); }
}
