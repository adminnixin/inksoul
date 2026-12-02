import assert from 'node:assert/strict';
import '../kernel-shim.mjs';
import { encodeDocToOra, paintingDataToEncodeDoc } from '../../src/backend/ora.ts';

const width = 320, height = 144;
const rows = { light: 17, medium: 44, heavy: 72, overlay: 100, ramp: 128 };

const paint = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));

export const brushTiles = (page, name) => page.locator('#rackSheetMount .brush-rack-tile').filter({ has: page.getByText(name, { exact: true }) });
const pencilTiles = page => brushTiles(page, '材质铅笔');
async function rack(page, name = '材质铅笔') {
  const pen = page.locator('#toolPen');
  if (await pen.getAttribute('aria-pressed') !== 'true') await pen.click();
  if (!await brushTiles(page, name).first().isVisible()) await pen.click();
  await brushTiles(page, name).first().waitFor({ state: 'visible' });
}

function leafPixels(doc) {
  assert.equal(doc.activeId, 2);
  const pixels = doc.nodes.find(layer => layer.id === 2).pixels, output = new Uint8ClampedArray(width * height * 4);
  if (pixels) {
    const { rect, bytes } = pixels;
    for (let row = 0; row < rect.h; row++) output.set(bytes.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), ((row + rect.y) * width + rect.x) * 4);
  }
  return output;
}
async function stroke(client, coords, row, pressure, cancelOn) {
  const from = 22, to = 298, steps = 69, tick = 9;
  const start = (Date.now() - (steps + 2) * tick) / 1000;
  const send = (type, index, buttons) => {
    const progress = index / steps, position = coords(from + (to - from) * progress, row);
    return client.send('Input.dispatchMouseEvent', { type, ...position, pointerType: 'pen', force: buttons ? (typeof pressure === 'number' ? pressure : pressure(progress)) : 0,
      button: type === 'mouseMoved' ? 'none' : 'left', buttons, timestamp: start + (index + (buttons ? 0 : 1)) * tick / 1000 });
  };
  if (cancelOn) await cancelOn.evaluate(el => el.addEventListener('pointerdown', event => { el.dataset.cancelPenId = String(event.pointerId); }, { once: true }));
  await send('mousePressed', 0, 1);
  for (let index = 1; index <= steps; index++) await send('mouseMoved', index, 1);
  if (cancelOn) await cancelOn.evaluate(el => {
    if (!el.dataset.cancelPenId) throw new Error('No pen contact to cancel');
    el.dispatchEvent(new PointerEvent('pointercancel', { pointerType: 'pen', pointerId: Number(el.dataset.cancelPenId), bubbles: true }));
    delete el.dataset.cancelPenId;
  });
  await send('mouseReleased', steps, 0);
}
const alpha = (pixels, column, row) => pixels[4 * (row * width + column) + 3];
function band(pixels, row, from = 52, to = 268) {
  const samples = [];
  for (let col = from; col < to; col++) for (let vertical = -3; vertical <= 3; vertical++) samples.push(alpha(pixels, col, row + vertical));
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  return { mean: +mean.toFixed(2), exposed: +(samples.filter(value => value === 0).length / samples.length).toFixed(4),
    deviation: +Math.sqrt(samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / samples.length).toFixed(2) };
}
function assess(pixels, firstPass) {
  const values = Object.fromEntries(Object.entries(rows).map(([key, row]) => [key, band(pixels, row)]));
  const first = band(firstPass, rows.overlay), rampStart = band(pixels, rows.ramp, 45, 83), rampEnd = band(pixels, rows.ramp, 239, 277);
  assert(values.light.mean > 10 && values.light.deviation > 12 && values.light.exposed > 0.16 && values.light.exposed < 0.80, JSON.stringify(values));
  assert(values.medium.mean > values.light.mean + 25 && values.heavy.mean > values.medium.mean + 25 && values.heavy.mean > values.light.mean * 3, JSON.stringify(values));
  assert(values.heavy.exposed < 0.03 && values.heavy.deviation > 3, JSON.stringify(values.heavy));
  assert(values.overlay.mean > first.mean * 1.30 && Math.abs(values.overlay.exposed - first.exposed) < 0.006, JSON.stringify({ first, values }));
  assert(rampEnd.mean > rampStart.mean + 70, JSON.stringify({ rampStart, rampEnd }));
  for (let col = 52; col < 268; col++) for (let vertical = -3; vertical <= 3; vertical++) {
    const row = rows.overlay + vertical, original = alpha(firstPass, col, row), layered = alpha(pixels, col, row);
    assert(layered >= original); if (!original) assert.equal(layered, 0);
  }
  return { ...values, firstPass: first, rampStart, rampEnd };
}
async function bands(page, client, coords, read) {
  for (const [row, force] of [[rows.light, 0.20], [rows.medium, 0.52], [rows.heavy, 0.90], [rows.overlay, 0.20]]) await stroke(client, coords, row, force);
  await paint(page); const single = await read();
  await stroke(client, coords, rows.overlay, 0.20);
  await stroke(client, coords, rows.ramp, progress => 0.14 + progress * 0.80);
  await paint(page); const result = await read();
  return { pixels: result, measurements: assess(result, single) };
}

export async function blankPaper(layerName = '材质铅笔 · 压力样带', filename = '纸纹试样.ora') {
  const paper = new Uint8ClampedArray(width * height * 4).fill(255);
  const props = { visible: true, opacity: 1, mode: 'source-over', clippingMask: false, lockAlpha: false };
  const fixture = { width, height, activeId: 2, nodes: [{ ...props, id: 1, name: '纸白', pixels: { rect: { x: 0, y: 0, w: width, h: height }, bytes: paper } }, { ...props, id: 2, name: layerName, pixels: null }] };
  const blob = await encodeDocToOra(paintingDataToEncodeDoc(fixture), { wroteWith: 'InkSoul QA' });
  return { name: filename, mimeType: 'application/octet-stream', buffer: Buffer.from(await blob.arrayBuffer()) };
}
export async function readTrialPixels(page, surface) {
  await paint(page);
  return Uint8ClampedArray.from(await surface.evaluate(cv => Array.from(cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data)));
}
export async function trialCoords(surface) {
  await surface.scrollIntoViewIfNeeded(); const box = await surface.boundingBox();
  return (column, row) => ({ x: box.x + column * box.width / width, y: box.y + row * box.height / height });
}
export async function boardCoords(page) {
  const region = await page.locator('#board').boundingBox();
  const scale = parseFloat(await page.locator('#zoomLabel').innerText()) / 100;
  assert(scale >= 1 && Number.isInteger(scale), 'Expected an integer fit for the small comparison sheet');
  return { scale, coords: (column, row) => ({ x: region.x + (region.width - width * scale) / 2 + column * scale, y: region.y + (region.height - height * scale) / 2 + row * scale }) };
}
export function compareCores(trial, board) {
  let maxCoreError = 0, testedPixels = 0, differing = 0;
  for (const row of [rows.light, rows.medium, rows.heavy, rows.overlay]) for (let col = 52; col < 268; col++) for (let vertical = -3; vertical <= 3; vertical++) {
    const diff = Math.abs(alpha(trial, col, row + vertical) - alpha(board, col, row + vertical));
    testedPixels++; if (diff) differing++; maxCoreError = Math.max(maxCoreError, diff);
  }
  assert(maxCoreError <= 2, JSON.stringify({ maxCoreError, differing, testedPixels }));
  return { maxCoreError, differing, testedPixels };
}
export { width, height, rows, paint, pencilTiles, rack, leafPixels, stroke, band, bands };
