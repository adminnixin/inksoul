export type MaskPixelMap = readonly [xx: number, xy: number, offsetX: number, yx: number, yy: number, offsetY: number];

export function remapGray8(source: Uint8Array, width: number, height: number, map: MaskPixelMap): Uint8Array {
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
