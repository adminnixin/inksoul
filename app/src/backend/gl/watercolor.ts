// Coverage is the union of every dab in this stroke. Pigment includes the
// pressure of those dabs. Shading the union keeps joins and turns free of rings.
const INTERIOR = 0.32, RIM = 1.08, PAPER_BASE = 0.82, PAPER_RANGE = 0.30;

export function watercolorAlpha(coverage: number, pigment: number, depth: number): number {
  const rim = 4 * coverage * (1 - coverage);
  return pigment * (INTERIOR + RIM * rim * rim) * (PAPER_BASE + PAPER_RANGE * depth);
}

export const WATERCOLOR_GLSL = `
float watercolorAlpha(float coverage, float pigment, float depth) {
  float rim = 4.0 * coverage * (1.0 - coverage);
  return pigment * (${INTERIOR} + ${RIM} * rim * rim) * (${PAPER_BASE} + ${PAPER_RANGE} * depth);
}`;
