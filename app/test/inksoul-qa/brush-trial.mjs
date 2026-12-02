// Test the built Web preview in disposable Edge contexts. QA_URL and QA_OUT override the defaults.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import '../kernel-shim.mjs';
import { installDomParserShim } from '../xml-shim.mjs';
import { decodeOraToPainting, encodeDocToOra, paintingDataToEncodeDoc } from '../../src/backend/ora.ts';

installDomParserShim();
const url = process.env.QA_URL || 'http://127.0.0.1:4317/';
const out = resolve(process.env.QA_OUT || resolve(import.meta.dirname, '../../../artifacts/m3-2'));
const desktop = { width: 1440, height: 960 };
const report = { url, browser: '', checks: [], errors: [], screenshots: [] };
await mkdir(out, { recursive: true });

function check(name, measurements = {}) {
  report.checks.push({ name, ...measurements });
  console.log('PASS', name, measurements);
}

async function nextPaint(page) {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}

function dialog(page) {
  return page.locator('#brushSettingsView');
}

function paper(page) {
  return dialog(page).locator('canvas.brush-trial-canvas');
}

function mode(page, name) {
  return dialog(page).locator('.brush-trial').getByRole('button', { name, exact: true });
}

async function screenshot(page, name) {
  await nextPaint(page);
  await page.screenshot({ path: resolve(out, name), animations: 'disabled' });
  report.screenshots.push(name);
}

async function ready(page) {
  await page.waitForFunction(() => {
    const session = window.__wpProbe?.session;
    return session?.home && !session.loadingDoc && !session.saving;
  });
}

async function newPage(browser, viewport) {
  const context = await browser.newContext({ locale: 'zh-CN', colorScheme: 'light', viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.on('pageerror', error => report.errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.goto(url);
  await ready(page);
  return page;
}

async function brushTile(page, name, tool = '#toolPen') {
  const button = page.locator(tool);
  const rack = page.locator('#rackSheetMount');
  const tile = rack.locator('.brush-rack-tile').filter({ has: page.getByText(name, { exact: true }) });
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
  if (!await tile.isVisible()) await button.click();
  await tile.waitFor({ state: 'visible' });
  return tile;
}

async function openTrial(page, name = '勾线', tool) {
  const tile = await brushTile(page, name, tool);
  await tile.hover();
  await tile.getByTitle('编辑', { exact: true }).click();
  await paper(page).waitFor({ state: 'visible' });
  assert.equal(await mode(page, '示例笔触').getAttribute('aria-pressed'), 'true');
}

async function closeTrial(page, action = 'Cancel') {
  await page.locator('#brushSettings' + action).click();
  await dialog(page).waitFor({ state: 'hidden' });
  await paper(page).waitFor({ state: 'detached' });
}

function range(page, label) {
  return dialog(page).locator('.brush-settings-row', { has: page.getByText(label, { exact: true }) }).locator('input[type="range"]');
}

async function rangeKeys(page, label, ...keys) {
  const input = range(page, label);
  await input.scrollIntoViewIfNeeded();
  for (const key of keys) await input.press(key);
  return Number(await input.inputValue());
}

async function raster(page, { raw = false } = {}) {
  await nextPaint(page);
  const pixels = await paper(page).evaluate((source, raw) => {
    const { width, height } = source;
    let bytes;
    if (raw) {
      // Compare the actual trial surface, including its alpha channel.
      bytes = source.getContext('2d').getImageData(0, 0, width, height).data;
    } else {
      const copy = document.createElement('canvas');
      copy.width = width;
      copy.height = height;
      const ctx = copy.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0);
      bytes = ctx.getImageData(0, 0, width, height).data;
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  }, raw);
  return Buffer.from(pixels, 'base64');
}

function difference(before, after) {
  assert.equal(before.length, after.length);
  let changed = 0, ink = 0;
  for (let i = 0; i < before.length; i += 4) {
    const dr = before[i] - after[i], dg = before[i + 1] - after[i + 1], db = before[i + 2] - after[i + 2];
    if (Math.abs(dr) + Math.abs(dg) + Math.abs(db) > 3) changed++;
    ink += dr + dg + db;
  }
  return { changed, ink };
}

function effectiveCoverage(empty, sample, width, start, end) {
  const left = Math.floor(start * width), right = Math.floor(end * width);
  let ink = 0;
  for (let row = 0; row < sample.length; row += width * 4) {
    for (let x = left; x < right; x++) {
      const offset = row + x * 4;
      for (let c = 0; c < 3; c++) ink += empty[offset + c] - sample[offset + c];
    }
  }
  return Number((ink / (255 * 3 * (right - left))).toFixed(2));
}

async function documentState(page) {
  await nextPaint(page);
  const state = await page.evaluate(async () => {
    const probe = window.__wpProbe;
    const ora = await probe.session.encodeCurrentOra();
    return {
      dirty: probe.session.dirty,
      home: probe.session.home,
      undo: !document.querySelector('#undoButton').disabled,
      redo: probe.canRedo(),
      bytes: Array.from(new Uint8Array(await ora.arrayBuffer())),
    };
  });
  const { bytes, ...status } = state;
  return { ...status, drawing: (await decodeOraToPainting(new Blob([Uint8Array.from(bytes)]))).data };
}

async function drag(page, start, end) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 18 });
  await page.mouse.up();
}

async function paperBox(page) {
  await paper(page).scrollIntoViewIfNeeded();
  const box = await paper(page).boundingBox();
  assert(box && box.width > 100 && box.height > 40);
  return box;
}

function point(box, x, y) {
  return { x: box.x + box.width * x, y: box.y + box.height * y };
}

async function dragPaper(page, start = [0.12, 0.52], end = [0.87, 0.52]) {
  const box = await paperBox(page);
  await drag(page, point(box, ...start), point(box, ...end));
}

function centralAlphaWidth(pixels, width, top, bottom) {
  const left = Math.floor(width * 0.4), right = Math.floor(width * 0.6);
  let alpha = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) alpha += pixels[(y * width + x) * 4 + 3];
  }
  return Number((alpha / (255 * (right - left))).toFixed(2));
}

async function checkManualSizeChange(page) {
  const { width, height } = await paper(page).evaluate(canvas => ({ width: canvas.width, height: canvas.height }));
  const split = Math.floor(height / 2);
  const firstHalf = split * width * 4;
  await rangeKeys(page, '硬度', 'End');
  const oldSize = await rangeKeys(page, '基础', 'Home', 'PageUp', 'PageUp');
  await dragPaper(page, [0.12, 0.27], [0.87, 0.27]);
  const oldStroke = await raster(page, { raw: true });
  const oldWidth = centralAlphaWidth(oldStroke, width, 0, split);
  assert(oldWidth > 1 && centralAlphaWidth(oldStroke, width, split, height) === 0, 'The original mark should stay in the upper half of the trial');

  const newSize = await rangeKeys(page, '基础', 'End', 'PageDown', 'PageDown');
  assert(newSize > oldSize);
  assert((await raster(page, { raw: true })).equals(oldStroke), 'Changing the draft size should preserve every original RGBA byte');
  await dragPaper(page, [0.12, 0.75], [0.87, 0.75]);
  const twoStrokes = await raster(page, { raw: true });
  assert(twoStrokes.subarray(0, firstHalf).equals(oldStroke.subarray(0, firstHalf)), 'Drawing at the new size should preserve every RGBA byte in the first mark');
  const newWidth = centralAlphaWidth(twoStrokes, width, split, height);
  assert(newWidth > oldWidth * 1.8, JSON.stringify({ oldSize, newSize, oldWidth, newWidth }));
  return { oldSize, newSize, oldWidth, newWidth, preservedRgbaBytes: firstHalf };
}

async function moveCurveKey(page) {
  await dialog(page).getByRole('button', { name: '改用曲线', exact: true }).click();
  const editor = dialog(page).locator('.curve-editor');
  const key = editor.locator('.ce-key[data-i="2"]');
  await key.scrollIntoViewIfNeeded();
  const before = await raster(page);
  const box = await key.boundingBox();
  const plot = await editor.locator('.ce-plot').boundingBox();
  const oldValue = Number(await key.getAttribute('data-v'));
  await drag(page, point(box, 0.5, 0.5), { x: box.x + box.width / 2, y: plot.y + plot.height * 0.83 });
  const newValue = Number(await key.getAttribute('data-v'));
  assert(newValue < oldValue - 0.2, 'The midpoint must actually move before comparing brush output');
  const { changed } = difference(before, await raster(page));
  assert(changed > 10, 'The sample should react when the existing curve is edited in place');
  return { oldValue, newValue, changed };
}

async function cancelPenStroke(page, before) {
  const box = await paperBox(page);
  const start = point(box, 0.18, 0.28);
  const end = point(box, 0.79, 0.28);
  await paper(page).evaluate(canvas => {
    canvas.addEventListener('pointerdown', event => { canvas.qaPenId = event.pointerId; }, { once: true });
  });
  const cdp = await page.context().newCDPSession(page);
  const send = (type, x, button, buttons) => cdp.send('Input.dispatchMouseEvent', {
    type, x, y: start.y, button, buttons, pointerType: 'pen', force: buttons ? 0.75 : 0,
  });
  try {
    await send('mousePressed', start.x, 'left', 1);
    for (let i = 1; i <= 12; i++) await send('mouseMoved', start.x + (end.x - start.x) * i / 12, 'none', 1);
    assert(difference(before, await raster(page)).changed > 10, 'A pen mark must be visible during the gesture');
    await paper(page).evaluate(canvas => {
      if (!Number.isInteger(canvas.qaPenId)) throw new Error('The pen pointer did not reach the trial');
      canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerType: 'pen', pointerId: canvas.qaPenId, bubbles: true }));
      delete canvas.qaPenId;
    });
    await send('mouseReleased', end.x, 'left', 0);
    assert((await raster(page)).equals(before), 'Cancelling simulated pen input must discard only the in-progress mark');
  } finally {
    await cdp.detach();
  }
}

async function loadFixture(page) {
  const width = 640, height = 400;
  const props = { visible: true, opacity: 1, mode: 'source-over', clippingMask: false, lockAlpha: false };
  const white = { rect: { x: 0, y: 0, w: width, h: height }, bytes: new Uint8ClampedArray(width * height * 4).fill(255) };
  const data = {
    width, height, activeId: 2,
    nodes: [{ ...props, id: 1, name: '纸', pixels: white }, { ...props, id: 2, name: '笔迹', pixels: null }],
  };
  const ora = await encodeDocToOra(paintingDataToEncodeDoc(data), { wroteWith: 'InkSoul Web QA' });
  await page.locator('#oraFileInput').setInputFiles({
    name: '试画隔离.ora', mimeType: 'application/octet-stream', buffer: Buffer.from(await ora.arrayBuffer()),
  });
  await page.waitForFunction(() => window.__wpProbe.session.dirty && window.__wpProbe.session.home?.kind === 'transient' && !window.__wpProbe.session.loadingDoc);
}

let browser, page;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  report.browser = browser.version();
  page = await newPage(browser, desktop);
  const clean = await documentState(page);
  assert.equal(clean.dirty, false);
  assert.equal(clean.undo, false);
  assert.equal(clean.redo, false);

  await openTrial(page);
  assert(await dialog(page).evaluate(el => el.contains(document.activeElement)), 'Opening the settings dialog should move focus into it');
  await screenshot(page, 'brush-trial-desktop.png');
  const initial = await raster(page);
  const original = Number(await range(page, '基础').inputValue());
  const largeSize = await rangeKeys(page, '基础', 'End', 'PageDown', 'PageDown', 'PageDown');
  const large = await raster(page);
  const size = difference(initial, large);
  assert(largeSize > original && size.changed > 50 && size.ink > 100, JSON.stringify({ original, largeSize, size }));
  const softened = await rangeKeys(page, '硬度', 'Home');
  const soft = await raster(page);
  const hardness = difference(large, soft);
  assert.equal(softened, 0);
  assert(hardness.changed > 50 && hardness.ink < -100, JSON.stringify(hardness));
  const opacityValue = await rangeKeys(page, '默认不透明度', 'Home', 'PageUp');
  const faint = await raster(page);
  const opacity = difference(soft, faint);
  assert(opacityValue > 0 && opacityValue < 0.7 && opacity.changed > 50 && opacity.ink < -100, JSON.stringify({ opacityValue, opacity }));
  await rangeKeys(page, '默认不透明度', 'End');
  const curve = await moveCurveKey(page);
  check('sample reacts to draft size, hardness, opacity and custom pressure curve', { original, largeSize, size, hardness, opacity, curve });

  await mode(page, '自由试画').press('Space');
  assert.equal(await mode(page, '自由试画').getAttribute('aria-pressed'), 'true');
  const empty = await raster(page);
  const rasterWidth = await paper(page).evaluate(canvas => canvas.width);
  const coverage = {
    lead: effectiveCoverage(empty, initial, rasterWidth, 0.14, 0.25),
    center: effectiveCoverage(empty, initial, rasterWidth, 0.43, 0.57),
    tail: effectiveCoverage(empty, initial, rasterWidth, 0.75, 0.86),
  };
  assert(coverage.lead > 0 && coverage.tail > 0 && coverage.center > Math.max(coverage.lead, coverage.tail) * 1.2, JSON.stringify(coverage));
  check('calibrated pressure leaves a thinner lead and tail than the center', { coverage });
  await dragPaper(page);
  const free = await raster(page);
  const manual = difference(empty, free);
  assert(manual.changed > 50 && manual.ink > 100, JSON.stringify(manual));
  await cancelPenStroke(page, free);
  await mode(page, '示例笔触').press('Enter');
  await mode(page, '自由试画').press('Enter');
  assert((await raster(page)).equals(free), 'Manual ink should remain available when returning to the free sheet');
  await mode(page, '清空').press('Space');
  assert((await raster(page)).equals(empty), 'Clear should return the brush sheet to its original state');
  const manualResize = await checkManualSizeChange(page);
  await closeTrial(page);
  assert.deepEqual(await documentState(page), clean);
  check('keyboard mode/clear, free drawing and simulated pen cancellation leave the clean artwork unchanged', { manual });
  check('manual size changes preserve old RGBA and change the width of new strokes', manualResize);

  await openTrial(page);
  assert.equal(Number(await range(page, '基础').inputValue()), original);
  assert.equal(await dialog(page).locator('.curve-editor').count(), 0);
  assert((await raster(page)).equals(initial), 'Cancelling draft edits should restore the initial sample');
  const savedSize = await rangeKeys(page, '基础', 'End', 'PageDown', 'PageDown');
  assert(savedSize > original);
  await closeTrial(page, 'Save');
  assert.deepEqual(await documentState(page), clean, 'Saving the brush should not save or edit the artwork');
  await openTrial(page);
  assert.equal(Number(await range(page, '基础').inputValue()), savedSize);
  assert(difference(initial, await raster(page)).ink > 100);
  await closeTrial(page);
  check('Cancel discards the draft and Save retains the modified brush after reopening', { original, savedSize });

  await loadFixture(page);
  const blank = await documentState(page);
  assert.deepEqual(blank.drawing.nodes.map(node => node.id), [1, 2]);
  await drag(page, { x: 510, y: 405 }, { x: 910, y: 405 });
  const first = await documentState(page);
  assert.notDeepEqual(first.drawing, blank.drawing);
  await drag(page, { x: 510, y: 555 }, { x: 910, y: 555 });
  const second = await documentState(page);
  assert.notDeepEqual(second.drawing, first.drawing);
  const undo = page.locator('#undoButton'), redo = page.locator('#redoButton');
  await undo.click();
  const beforeTrial = await documentState(page);
  assert.deepEqual(beforeTrial.drawing, first.drawing);
  assert(beforeTrial.dirty && beforeTrial.undo && beforeTrial.redo);

  await openTrial(page, '硬橡皮', '#toolEraser');
  const eraserSample = await raster(page);
  await mode(page, '自由试画').click();
  const eraserBase = await raster(page);
  assert(difference(eraserBase, eraserSample).ink < -100, 'The eraser example should remove ink from its backing');
  // Cross the backing from top to bottom so the gesture intersects the ink regardless of its exact shape.
  await dragPaper(page, [0.5, 0.08], [0.5, 0.93]);
  const erasure = difference(eraserBase, await raster(page));
  assert(erasure.changed > 50 && erasure.ink < -100, JSON.stringify(erasure));
  await screenshot(page, 'brush-trial-eraser.png');
  await mode(page, '清空').click();
  assert((await raster(page)).equals(eraserBase), 'Clear should re-ink the eraser sheet');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+Shift+z');
  await closeTrial(page);
  assert.deepEqual(await documentState(page), beforeTrial, 'Trial erasing and shortcuts should preserve dirty state, all pixels/IDs and both history directions');
  await redo.click();
  assert.deepEqual((await documentState(page)).drawing, second.drawing);
  await undo.click();
  assert.deepEqual((await documentState(page)).drawing, first.drawing);
  await undo.click();
  assert.deepEqual((await documentState(page)).drawing, blank.drawing);
  check('eraser removes visible trial ink and preserves dirty artwork, exact layer IDs and undo/redo', { erasure });

  const openTimesMs = [];
  for (let i = 0; i < 6; i++) {
    const start = performance.now();
    await openTrial(page);
    assert(difference(empty, await raster(page)).ink > 100);
    openTimesMs.push(Math.round(performance.now() - start));
    await closeTrial(page);
    assert.equal(await page.locator('.brush-trial-canvas').count(), 0);
  }
  check('six consecutive openings render and dispose the trial canvas', { openTimesMs });

  page = await newPage(browser, { width: 390, height: 844 });
  await openTrial(page);
  const layout = await dialog(page).evaluate(el => {
    const body = el.querySelector('#brushSettingsBody'), trial = el.querySelector('.brush-trial');
    const canvas = el.querySelector('.brush-trial-canvas');
    const bounds = canvas.getBoundingClientRect();
    return { width: innerWidth, bodyWidth: body.clientWidth, bodyScrollWidth: body.scrollWidth,
      trialWidth: trial.clientWidth, trialScrollWidth: trial.scrollWidth,
      left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom, height: innerHeight };
  });
  assert(layout.left >= 0 && layout.right <= layout.width + 1 && layout.top >= 0 && layout.bottom <= layout.height, JSON.stringify(layout));
  assert(layout.bodyScrollWidth <= layout.bodyWidth + 1 && layout.trialScrollWidth <= layout.trialWidth + 1, JSON.stringify(layout));
  await screenshot(page, 'brush-trial-390.png');
  await mode(page, '自由试画').click();
  const narrowBlank = await raster(page);
  await dragPaper(page);
  assert(difference(narrowBlank, await raster(page)).ink > 100);
  await closeTrial(page);
  check('390px settings layout fits and supports live drawing in its own session', { layout });

  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = String(error.stack || error);
  console.error(error);
  if (page) await screenshot(page, 'brush-trial-failure.png').catch(() => {});
  process.exitCode = 1;
} finally {
  await writeFile(resolve(out, 'brush-trial-test.json'), JSON.stringify(report, null, 2) + '\n');
  await browser?.close();
}
