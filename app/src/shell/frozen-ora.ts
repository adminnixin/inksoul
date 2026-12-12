import { encodeDocToOra, paintingDataToEncodeDoc, type EncodeOpts } from "../backend/ora.ts";
import type { PaintingData } from "../backend/workpiece/painting-workpiece.ts";

export interface FrozenOra {
  frozen: PaintingData;
  opts: Omit<EncodeOpts, "preview" | "warn">;
}
export interface SavedOra { bytes: Blob; peek: Blob | null }
export type WorkerReply = { ready: true } | SavedOra | { error: string };

// The foreground fallback and the worker use precisely the same codec.
export async function encodeFrozenOra({ frozen, opts }: FrozenOra): Promise<SavedOra> {
  let peek: Blob | null = null;
  const bytes = await encodeDocToOra(paintingDataToEncodeDoc(frozen), {
    ...opts,
    preview: png => { peek = new Blob([png as unknown as BlobPart], { type: "image/png" }); },
  }) as Blob;
  return { bytes, peek };
}
