export const PAPER_SIZE = 256;
let relief: Uint8Array | null = null;

function noise(column: number, row: number, seed: number): number {
  let bits = Math.imul(column, 0x1f123bb5) ^ Math.imul(row, 0x5f356495) ^ seed;
  bits = Math.imul(bits ^ bits >>> 16, 0x7feb352d);
  bits = Math.imul(bits ^ bits >>> 15, 0x846ca68b);
  return ((bits ^ bits >>> 16) >>> 0) / 4294967296;
}

function paperField(column: number, row: number, width: number, height: number, seed: number): number {
  const cellX = Math.floor(column / width), cellY = Math.floor(row / height);
  const maskX = PAPER_SIZE / width - 1, maskY = PAPER_SIZE / height - 1;
  const fractionX = column / width - cellX, fractionY = row / height - cellY;
  const blendX = fractionX * fractionX * (3 - 2 * fractionX), blendY = fractionY * fractionY * (3 - 2 * fractionY);
  const topLeft = noise(cellX & maskX, cellY & maskY, seed), topRight = noise((cellX + 1) & maskX, cellY & maskY, seed);
  const bottomLeft = noise(cellX & maskX, (cellY + 1) & maskY, seed), bottomRight = noise((cellX + 1) & maskX, (cellY + 1) & maskY, seed);
  const top = topLeft + (topRight - topLeft) * blendX, bottom = bottomLeft + (bottomRight - bottomLeft) * blendX;
  return top + (bottom - top) * blendY;
}

export function graphitePaper(): Uint8Array {
  if (relief) return relief;
  relief = new Uint8Array(PAPER_SIZE * PAPER_SIZE);
  for (let row = 0; row < PAPER_SIZE; row++) {
    for (let column = 0; column < PAPER_SIZE; column++) {
      const grit = noise(column, row, 17), tooth = paperField(column, row, 2, 2, 47);
      const fibre = paperField(column + row, row, 8, 2, 113), cloud = paperField(column, row, 8, 8, 173);
      const depth = 0.5 + 1.45 * (grit * 0.33 + tooth * 0.32 + fibre * 0.25 + cloud * 0.10 - 0.5);
      relief[row * PAPER_SIZE + column] = Math.round(255 * Math.max(0, Math.min(1, depth)));
    }
  }
  return relief;
}

const CONTACT_LEAD = 0.23, CONTACT_WIDTH = 0.36, VALLEY_LOSS = 0.32;

export function graphiteDeposit(load: number, depth: number): number {
  const contact = Math.max(0, Math.min(1, (load + CONTACT_LEAD - depth) / CONTACT_WIDTH));
  return load * (1 - VALLEY_LOSS * depth) * contact * contact * (3 - 2 * contact);
}

export const PAPER_DEPTH_GLSL = `
uniform highp sampler2D u_paper;
uniform highp vec2 u_bboxOrigin;
float paperDepth() {
  highp ivec2 cell = (ivec2(gl_FragCoord.xy) + ivec2(u_bboxOrigin)) & ivec2(${PAPER_SIZE - 1});
  return texelFetch(u_paper, cell, 0).r;
}`;

export const GRAPHITE_GLSL = `${PAPER_DEPTH_GLSL}
float graphiteDeposit(float load) {
  float depth = paperDepth();
  float contact = clamp((load + ${CONTACT_LEAD} - depth) / ${CONTACT_WIDTH}, 0.0, 1.0);
  return load * (1.0 - ${VALLEY_LOSS} * depth) * contact * contact * (3.0 - 2.0 * contact);
}`;
