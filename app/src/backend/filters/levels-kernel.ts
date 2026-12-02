import type { FilterKernel, FilterParams } from "./kernel.ts";

export interface LevelsParams extends FilterParams {
  black: number;
  white: number;
  gamma: number;
}

export const GAMMA_MIN = 0.1;
export const GAMMA_MAX = 4;

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function levelsHistogram(source: Uint8ClampedArray, selection: Uint8Array | null) {
  const bins = new Uint32Array(256);
  let count = 0;
  for (let offset = 0; offset < source.length; offset += 4) {
    if (!source[offset + 3] || (selection && selection[offset / 4] < 128)) continue;
    const luma = Math.round((2126 * source[offset] + 7152 * source[offset + 1] + 722 * source[offset + 2]) / 10000);
    bins[luma]++;
    count++;
  }
  return { bins, count };
}

export const LevelsKernel = {
  id: "levels",
  defaults(): LevelsParams { return { black: 0, white: 255, gamma: 1 }; },
  bleedRadius() { return 0; },
  bake(source, output, params, selection) {
    const black = Math.round(bounded(params.black, 0, 0, 254));
    const white = Math.round(bounded(params.white, 255, black + 1, 255));
    const gamma = bounded(params.gamma, 1, GAMMA_MIN, GAMMA_MAX);
    output.set(source);
    if (black === 0 && white === 255 && gamma === 1) return;
    const table = new Uint8Array(256);
    for (let value = 0; value < table.length; value++) {
      const normalized = Math.max(0, Math.min(1, (value - black) / (white - black)));
      table[value] = Math.round(255 * normalized ** (1 / gamma));
    }
    for (let offset = 0; offset < source.length; offset += 4) {
      if (!source[offset + 3] || (selection && selection[offset / 4] < 128)) continue;
      output[offset] = table[source[offset]];
      output[offset + 1] = table[source[offset + 1]];
      output[offset + 2] = table[source[offset + 2]];
    }
  },
} satisfies FilterKernel;
