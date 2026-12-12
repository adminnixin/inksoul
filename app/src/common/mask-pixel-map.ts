// Destination pixel index -> source pixel index. Six entries are an exact
// integer permutation, nine entries include the homogeneous denominator.
type RigidMaskMap = readonly [xx: number, xy: number, offsetX: number, yx: number, yy: number, offsetY: number];
export type MaskPixelMap = RigidMaskMap | readonly [...RigidMaskMap, number, number, number];

export function maskMatrix(map?: MaskPixelMap | null): number[] {
  if (map?.length === 9) return [...map];
  return [...(map ?? [1, 0, 0, 0, 1, 0]), 0, 0, 1];
}

// The warp matrix maps destination *centres* to normalized coordinates of a
// cropped leaf. Masks cover the whole document, including the hidden margins.
export function projectMask(rect: {x: number; y: number; w: number; h: number}, inverse: number[]): MaskPixelMap {
  const [a,b,c,d,e,f,g,h,i] = inverse;
  const ox = rect.x - 0.5, oy = rect.y - 0.5;
  const z = i + (g + h) / 2;
  return [
    rect.w * a + ox * g, rect.w * b + ox * h, rect.w * (c + (a+b)/2) + ox * z,
    rect.h * d + oy * g, rect.h * e + oy * h, rect.h * (f + (d+e)/2) + oy * z,
    g, h, z,
  ];
}

/** Match the floating preview. Outside the document a layer mask is white.
 * Interpolate grayscale coverage, never the RGB source artwork. */
export function mappedGray8(map: readonly number[], col: number, row: number, width: number, height: number,
    read: (x: number, y: number) => number, nearest: boolean): number {
  const z = map[6] * col + map[7] * row + map[8];
  if (Math.abs(z) < 1e-9) return 255;
  const x = (map[0] * col + map[1] * row + map[2]) / z;
  const y = (map[3] * col + map[4] * row + map[5]) / z;
  if (!(x > -1 && y > -1 && x < width && y < height)) return 255;
  if (nearest) {
    const u = Math.floor(x + 0.5), v = Math.floor(y + 0.5);
    return u >= 0 && u < width && v >= 0 && v < height ? read(u,v) : 255;
  }
  const u = Math.floor(x), v = Math.floor(y), fx = x - u, fy = y - v;
  const tl = u >= 0 && v >= 0 ? read(u,v) : 255;
  const tr = u+1 < width && v >= 0 ? read(u+1,v) : 255;
  const bl = u >= 0 && v+1 < height ? read(u,v+1) : 255;
  const br = u+1 < width && v+1 < height ? read(u+1,v+1) : 255;
  return Math.round((tl + fx*(tr-tl)) * (1-fy) + (bl + fx*(br-bl)) * fy);
}

export function remapGray8(source: Uint8Array, width: number, height: number, map: MaskPixelMap, nearest = false): Uint8Array {
  if (map.length === 9) {
    const read = (x: number, y: number) => source[y * width + x];
    const pixels = new Uint8Array(source.length);
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++) {
      pixels[i++] = mappedGray8(map, x, y, width, height, read, nearest);
    }
    return pixels;
  }
  const [xx, xy, offsetX, yx, yy, offsetY] = map;
  const result = new Uint8Array(source.length).fill(255);
  if (xx === 1 && yy === 1 && !xy && !yx) {
    const left = Math.max(0, -offsetX), right = Math.min(width, width - offsetX);
    if (right <= left) return result;
    for (let row = Math.max(0, -offsetY); row < Math.min(height, height - offsetY); row++) {
      const start = (row + offsetY) * width + left + offsetX;
      result.set(source.subarray(start, start + right - left), row * width + left);
    }
  } else {
    for (let row = 0; row < height; row++) {
      let srcX = xy * row + offsetX, srcY = yy * row + offsetY;
      for (let col = 0; col < width; col++, srcX += xx, srcY += yx) {
        if (srcX >= 0 && srcX < width && srcY >= 0 && srcY < height) result[row * width + col] = source[srcY * width + srcX];
      }
    }
  }
  return result;
}
