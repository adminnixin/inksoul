import { makeBitmap } from "./bitmap.ts";
import type { Rect } from "./backend/workpiece/layer-tiles.ts";

type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export interface Caption {
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
  face: "sans" | "serif";
  bold: boolean;
  align: "left" | "center" | "right";
}
const faces = {
  sans: '"Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif',
  serif: 'Georgia, "Songti SC", SimSun, "Noto Serif CJK SC", serif',
};

function setType(pen: Pen, caption: Caption): void {
  pen.font = `${caption.bold ? "bold" : "normal"} ${caption.size}px ${faces[caption.face]}`;
  pen.fillStyle = caption.color;
  pen.textAlign = caption.align;
  pen.textBaseline = "top";
}

// Anchor and line spacing are always in artwork pixels, including on a scaled preview.
function lines(caption: Caption, visit: (line: string, y: number) => void): void {
  const step = Math.ceil(caption.size * 1.25);
  caption.text.split(/\r\n?|\n/).forEach((line, index) => {
    if (line.trim()) visit(line, caption.y + index * step);
  });
}

export function drawCaption(pen: Pen, caption: Caption): void {
  setType(pen, caption);
  lines(caption, (line, y) => pen.fillText(line, caption.x, y));
}

// Use ink bearings rather than advance width. This preserves overhangs, accents and
// fallback glyphs. Intersect with the artwork before allocating the raster layer.
export function captionBounds(pen: Pen, caption: Caption, width: number, height: number): Rect | null {
  setType(pen, caption);
  let left = width, top = height, right = 0, bottom = 0;
  lines(caption, (line, y) => {
    const m = pen.measureText(line);
    if (m.actualBoundingBoxLeft + m.actualBoundingBoxRight <= 0 || m.actualBoundingBoxAscent + m.actualBoundingBoxDescent <= 0) return;
    const x0 = caption.x - m.actualBoundingBoxLeft, x1 = caption.x + m.actualBoundingBoxRight;
    const y0 = y - m.actualBoundingBoxAscent, y1 = y + m.actualBoundingBoxDescent;
    if (x1 <= 0 || x0 >= width || y1 <= 0 || y0 >= height) return;
    left = Math.min(left, x0); right = Math.max(right, x1);
    top = Math.min(top, y0); bottom = Math.max(bottom, y1);
  });
  if (right <= left || bottom <= top) return null;
  const x = Math.max(0, Math.floor(left) - 2), y = Math.max(0, Math.floor(top) - 2);
  return { x, y, w: Math.min(width, Math.ceil(right) + 2) - x, h: Math.min(height, Math.ceil(bottom) + 2) - y };
}

export function captionPixels(caption: Caption, rect: Rect): { bytes: Uint8ClampedArray; rect: Rect } | null {
  const pen = makeBitmap(rect.w, rect.h).getContext("2d", {willReadFrequently: true})!;
  pen.translate(-rect.x, -rect.y);
  drawCaption(pen, caption);
  const bytes = pen.getImageData(0, 0, rect.w, rect.h).data;
  // A glyph's ink box may meet a corner while every actual pixel is outside it.
  for (let i = 3; i < bytes.length; i += 4) if (bytes[i]) return { bytes, rect };
  return null;
}
