// Document-space mouse paths for the M3.8 study. The application draws every mark.
const radians = Math.PI / 180;
const base = [319, 425];
const first = -73, last = 69;
function sample(steps, at) {
  return Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
}

function rim(degrees) {
  const a = degrees * radians;
  const scallops = 5 * Math.sin(21 * a + .8) + 3 * Math.cos(39 * a) + 2 * Math.sin(58 * a);
  const cleft = 92 * Math.exp(-Math.abs((degrees - 4) / 6.5));
  const radius = 308 - 51 * a ** 2 - 18 * Math.sin(2 * a) - cleft + scallops;
  return [base[0] + Math.sin(a) * radius, base[1] - Math.cos(a) * radius];
}

// Veins flare outwards: the lower edge of the folded fan curves into its petiole.
export function rib(degrees, t) {
  const [x, y] = rim(degrees);
  const bend = Math.sin(t * Math.PI) * (30 * Math.sin(degrees * radians) - 24) + 6 * Math.sin(t * Math.PI * 2);
  return [base[0] + (x - base[0]) * t ** 1.28 + bend,
    base[1] + (y - base[1]) * t + 15 * Math.sin(t * Math.PI)];
}
export function vein(degrees, from = 0, to = 1, steps = 12) {
  return sample(steps, p => rib(degrees, from + p * (to - from)));
}
export const edge = sample(150, t => rim(first + (last - first) * t));
export const blade = [...vein(first), ...edge.slice(1), ...vein(last, 1, 0).slice(1)];
export const stem = sample(24, t => {
  const s = 1 - t;
  return [s ** 3 * 236 + 3 * s ** 2 * t * 250 + 3 * s * t ** 2 * 314 + t ** 3 * base[0],
    s ** 3 * 563 + 3 * s ** 2 * t * 531 + 3 * s * t ** 2 * 493 + t ** 3 * base[1]];
});

export function fork(angle, delta, start, stop) {
  return sample(12, t => rib(Math.min(last - .6, angle + delta * t ** .86), start + (stop - start) * t));
}

// Small irregular patches along the ageing edge, kept inside the silhouette by the lasso.
export function patina(angle, count) {
  return Array.from({ length: count }, (_, i) => {
    const phase = i * 2.39996;
    const a = angle + Math.sin(phase) * (1 + i / 3);
    const t = .93 + Math.cos(phase + angle) * (.01 + i / 420);
    return [rib(a, t), rib(a + .16, t + .008)];
  });
}
