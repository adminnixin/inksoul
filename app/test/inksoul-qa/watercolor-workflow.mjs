import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { encodePngFromBytes } from '../../src/backend/png-codec.ts';
import { FORMAT } from '../../src/backend/format/migrate.ts';
import { width, height, paint, rack, brushTiles, blankPaper, leafPixels, readTrialPixels, trialCoords, boardCoords } from './graphite-replay.mjs';

const name = '湿边水彩', layerName = '湿边水彩 · 一笔与叠染';
const ink = [41, 109, 136];
const average = values => values.reduce((total, value) => total + value, 0) / values.length;
const mean = (pixels, y, from, to) => average(Array.from({ length: to - from }, (_, n) => pixels[(y * width + from + n) * 4 + 3]));
const rounded = value => +value.toFixed(2);
const alphaHash = pixels => createHash('sha256').update(pixels.filter((_, i) => i % 4 === 3)).digest('hex');

async function paintPath(client, coordinates, points, force, cancelSurface) {
  const path = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1], [endX, endY] = points[i];
    const steps = Math.ceil(Math.hypot(endX - x, endY - y) / 3);
    for (let j = 1; j <= steps; j++) path.push([x + (endX - x) * j / steps, y + (endY - y) * j / steps]);
  }
  const start = Date.now() / 1000 - (path.length + 1) * 0.008;
  async function dispatch(type, pos, i, down) {
    await client.send('Input.dispatchMouseEvent', { type, ...coordinates(...pos), pointerType: 'pen', force: down ? force : 0,
      button: type === 'mouseMoved' ? 'none' : 'left', buttons: down ? 1 : 0, timestamp: start + i * 0.008 });
  }
  if (cancelSurface) await cancelSurface.evaluate(el => el.addEventListener('pointerdown', e => { el.dataset.wetPen = String(e.pointerId); }, { once: true }));
  await dispatch('mousePressed', path[0], 0, true);
  for (let i = 1; i < path.length; i++) await dispatch('mouseMoved', path[i], i, true);
  if (cancelSurface) await cancelSurface.evaluate(el => {
    if (!el.dataset.wetPen) throw new Error('No pen in contact');
    el.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'pen', pointerId: Number(el.dataset.wetPen) }));
    delete el.dataset.wetPen;
  });
  await dispatch('mouseReleased', path.at(-1), path.length, false);
}

function section(pixels, y) {
  const across = offset => mean(pixels, y + offset, 56, 264);
  const peak = sign => Math.max(...Array.from({ length: 16 }, (_, i) => across(sign * (i + 3))));
  return { center: rounded(average([-1, 0, 1].map(across))), top: rounded(peak(-1)), bottom: rounded(peak(1)) };
}

async function washes(page, client, coordinates, read) {
  const line = (left, right, row) => [[left, row], [right, row]];
  await paintPath(client, coordinates, line(25, 295, 22), 0.22);
  await paintPath(client, coordinates, line(25, 295, 60), 0.86);
  await paintPath(client, coordinates, [[25, 99], [139, 99], [139, 110], [25, 110]], 0.82);
  await paintPath(client, coordinates, line(180, 295, 99), 0.82);
  await paint(page); const first = await read();
  await paintPath(client, coordinates, line(180, 295, 110), 0.82);
  await paint(page); const pixels = await read();
  const light = section(pixels, 22), heavy = section(pixels, 60);
  for (const band of [light, heavy]) assert(Math.min(band.top, band.bottom) > band.center * 1.65 && band.center > 18, JSON.stringify(band));
  assert(heavy.center > light.center * 1.35, JSON.stringify({ light, heavy }));
  const joined = rounded(mean(pixels, 109, 53, 110));
  const beforeGlaze = rounded(mean(first, 109, 207, 264)), glazed = rounded(mean(pixels, 109, 207, 264));
  assert(glazed > beforeGlaze + 12 && glazed > joined * 1.8, JSON.stringify({ joined, beforeGlaze, glazed }));
  assert.equal(mean(pixels, 139, 52, 266), 0);
  // Read the actual painted hue at a dark rim, allowing 8-bit premultiply rounding.
  const index = (70 * width + 125) * 4;
  const rgb = Array.from(pixels.slice(index, index + 3));
  assert(rgb.every((channel, i) => Math.abs(channel - ink[i]) <= 4), JSON.stringify(rgb));
  return { pixels, first, measurements: { light, heavy, joined, beforeGlaze, glazed, rimRGB: rgb } };
}

function compare(trial, formal) {
  let count = 0, maximum = 0, different = 0;
  for (let y = 0; y < height; y++) {
    const segments = y < 80 ? [[56, 264]] : [[53, 110], [207, 264]];
    for (const [from, to] of segments) for (let x = from; x < to; x++) {
      const i = (y * width + x) * 4 + 3, d = Math.abs(trial[i] - formal[i]);
      count++; if (d) different++; maximum = Math.max(maximum, d);
    }
  }
  assert(maximum <= 3, JSON.stringify({ count, different, maximum }));
  return { count, different, maximum };
}

async function choosePigment(page) {
  await page.locator('#activeSwatch').click();
  const field = page.locator('#colorPanel input[maxlength="24"]');
  await field.fill('#296d88'); await field.press('Enter');
  await page.waitForFunction(() => document.querySelector('#activeSwatch').style.backgroundColor === 'rgb(41, 109, 136)');
  await page.locator('#colorPanelClose').click();
}

export async function checkWatercolor(page, snapshot, out, { exchangePreset = false } = {}) {
  await page.locator('#oraFileInput').setInputFiles(await blankPaper(layerName, '水彩试样.ora'));
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  const blank = await snapshot(); assert.equal(blank.nodes[1].name, layerName);
  await choosePigment(page); await rack(page, name);
  const tiles = brushTiles(page, name), tile = tiles.first();
  await tile.hover(); await tile.getByTitle('编辑', { exact: true }).click();
  const settings = page.locator('#brushSettingsView'), surface = settings.locator('canvas.brush-trial-canvas');
  const select = settings.locator('#bs-composite');
  assert.equal(await select.getAttribute('data-value'), 'watercolor');
  const readTrial = () => readTrialPixels(page, surface);
  const sample = alphaHash(await readTrial());
  await select.click(); await page.getByText('匀墨（重叠不加深）', { exact: true }).last().click();
  assert.equal(await select.getAttribute('data-value'), 'wash'); assert.notEqual(alphaHash(await readTrial()), sample);
  await select.click(); await page.getByText('水彩湿边', { exact: true }).last().click();
  assert.equal(await select.getAttribute('data-value'), 'watercolor'); assert.equal(alphaHash(await readTrial()), sample);
  const presetPath = resolve(out, 'watercolor-brush.json');
  if (exchangePreset) {
    const download = page.waitForEvent('download'); await settings.getByRole('button', { name: '导出此笔为 JSON 文件' }).click();
    await (await download).saveAs(presetPath);
    const saved = JSON.parse(await readFile(presetPath)); assert.equal(saved.compositeMode, 'watercolor'); assert.equal(saved.minor, FORMAT.brush.minor);
  }
  const client = await page.context().newCDPSession(page);
  try {
    await settings.getByRole('button', { name: '自由试画', exact: true }).click();
    const trialPos = await trialCoords(surface), trial = await washes(page, client, trialPos, readTrial);
    await paintPath(client, trialPos, [[80, 140], [220, 138]], 0.9, surface);
    assert.equal(alphaHash(await readTrial()), alphaHash(trial.pixels));
    await surface.screenshot({ path: resolve(out, 'watercolor-trial.png') });
    await page.locator('#brushSettingsCancel').click(); assert.deepEqual(await snapshot(), blank);
    await rack(page, name);
    if (exchangePreset) {
      const previous = await tiles.count();
      const chooser = page.waitForEvent('filechooser'); await page.locator('#brushRackImport').click(); await (await chooser).setFiles(presetPath);
      await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已导入'));
      assert.equal(await tiles.count(), previous + 1);
      await tiles.last().click();
    } else { await tile.click(); }
    const readBoard = async () => leafPixels(await snapshot()), board = page.locator('#board');
    const { scale, coords } = await boardCoords(page), formal = await washes(page, client, coords, readBoard);
    const comparison = compare(trial.pixels, formal.pixels), painted = await snapshot();
    await paintPath(client, coords, [[80, 140], [220, 138]], 0.9, board); assert.deepEqual(await snapshot(), painted);
    await page.locator('#undoButton').click(); assert.deepEqual(await readBoard(), formal.first);
    await page.locator('#redoButton').click(); assert.deepEqual(await snapshot(), painted);
    await page.mouse.move(8, 8); await paint(page); await page.screenshot({ path: resolve(out, 'watercolor-canvas.png') });
    for (const [file, bytes] of [['trial-ink.png', trial.pixels], ['canvas-ink.png', formal.pixels]]) {
      await writeFile(resolve(out, file), await encodePngFromBytes(bytes, width, height));
    }
    return { trial: trial.measurements, board: formal.measurements, comparison, scale, foreground: '#296d88' };
  } finally { await client.detach(); }
}
