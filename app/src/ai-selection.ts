import { encodePngFromBytes, type RgbaPlane } from "./backend/png-codec.ts";
import { resampleBytes } from "./backend/algorithms/resample-bytes.ts";
import type { Selection } from "./backend/selection.ts";
import { capabilities, type EditPng, type ImageSize } from "./ai-images.ts";

type Box = { x: number; y: number; w: number; h: number };
export interface EditMapping {
  crop: Box;           // absolute document coordinates
  fitted: Box;         // pixels inside the provider frame, excluding padding
  size: ImageSize;
  coverage: Uint8Array; // original resolution; never inferred from a provider response
}
export interface EditPreview { mapping: EditMapping; png: EditPng }

function asBase64(bytes: Uint8Array): string {
  if (bytes.byteLength > capabilities.maxPng) throw new Error("invalid-request");
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x6000) parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000))));
  return parts.join("");
}

/** Limit both request planes to the fixed provider size. No document metadata,
 * hidden layers or RGB under transparent pixels may pass into the request.
 * The default omits even unselected holes INSIDE the bounding box. */
export async function prepareEdit(
  merged: RgbaPlane, selection: Pick<Selection, "bboxX" | "bboxY" | "bboxW" | "bboxH" | "materializeMaskRegion">,
  size: ImageSize, includeContext: boolean,
): Promise<EditPreview> {
  const [width, height] = capabilities.sizes[size];
  const margin = includeContext ? 32 : 0;
  const x = Math.max(0, selection.bboxX - margin), y = Math.max(0, selection.bboxY - margin);
  const w = Math.min(merged.w, selection.bboxX + selection.bboxW + margin) - x;
  const h = Math.min(merged.h, selection.bboxY + selection.bboxH + margin) - y;
  if (w < 1 || h < 1 || merged.data.length !== merged.w * merged.h * 4) throw new Error("invalid-request");
  const coverage = selection.materializeMaskRegion(x, y, w, h);
  if (coverage.length !== w * h || !coverage.some(Boolean)) throw new Error("invalid-request");
  const scale = Math.min(width / w, height / h);
  const fw = Math.max(1, Math.round(w * scale)), fh = Math.max(1, Math.round(h * scale));
  const ox = Math.floor((width - fw) / 2), oy = Math.floor((height - fh) / 2);
  const source = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8ClampedArray(source.length);
  // Neutral paper also pads extreme aspect ratios. Downsample after redaction:
  // a source sample with zero coverage contributes no original colour at all.
  const paper = 242;
  const image32 = new Uint32Array(source.buffer);
  const mask32 = new Uint32Array(mask.buffer);
  const opaque = new Uint32Array(new Uint8Array([paper, paper, paper, 255]).buffer)[0];
  const protectedPixel = new Uint32Array(new Uint8Array([0, 0, 0, 255]).buffer)[0];
  image32.fill(opaque);
  mask32.fill(protectedPixel);
  for (let dy = 0; dy < fh; dy++) {
    const y0 = Math.floor(dy * h / fh), y1 = Math.ceil((dy + 1) * h / fh);
    for (let dx = 0; dx < fw; dx++) {
      const x0 = Math.floor(dx * w / fw), x1 = Math.ceil((dx + 1) * w / fw);
      let r = 0, g = 0, b = 0, n = 0, selected = false;
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
        const allowed = coverage[sy * w + sx] !== 0;
        selected ||= allowed;
        if (!allowed && !includeContext) continue;
        const src = ((y + sy) * merged.w + x + sx) * 4;
        const a = merged.data[src + 3] / 255;
        r += paper + (merged.data[src] - paper) * a;
        g += paper + (merged.data[src + 1] - paper) * a;
        b += paper + (merged.data[src + 2] - paper) * a;
        n++;
      }
      const d = ((oy + dy) * width + ox + dx) * 4;
      if (n) { source[d] = r / n; source[d + 1] = g / n; source[d + 2] = b / n; }
      if (selected) mask[d + 3] = 0;
    }
  }
  const image = await encodePngFromBytes(source, width, height);
  const alpha = await encodePngFromBytes(mask, width, height, { forceTrueColor: true });
  if (alpha[25] !== 6) throw new Error("invalid-image");
  return {
    mapping: { crop: { x, y, w, h }, fitted: { x: ox, y: oy, w: fw, h: fh }, size, coverage },
    png: { image: asBase64(image), mask: asBase64(alpha) },
  };
}

/** Remove provider padding, return to the exact original coordinates and
 * apply the frozen selection locally, even if the model repainted every pixel. */
export function placeEdit(pixels: RgbaPlane, mapping: EditMapping) {
  const { fitted: f, crop, coverage, size } = mapping;
  const [w, h] = capabilities.sizes[size];
  if (pixels.w !== w || pixels.h !== h || pixels.data.length !== w * h * 4) throw new Error("invalid-image");
  const region = new Uint8ClampedArray(f.w * f.h * 4);
  for (let y = 0; y < f.h; y++) {
    const i = ((y + f.y) * w + f.x) * 4;
    region.set(pixels.data.subarray(i, i + f.w * 4), y * f.w * 4);
  }
  const bytes = resampleBytes(region, f.w, f.h, crop.w, crop.h);
  for (let i = 0; i < coverage.length; i++) {
    const a = Math.round(bytes[4 * i + 3] * coverage[i] / 255);
    if (!a) bytes[4 * i] = bytes[4 * i + 1] = bytes[4 * i + 2] = 0;
    bytes[4 * i + 3] = a;
  }
  return { rect: crop, bytes };
}
