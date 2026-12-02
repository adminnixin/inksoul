// Run against a local InkSoul Web preview. All drawing and preferences live in disposable browser contexts.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import '../kernel-shim.mjs';
import { installDomParserShim } from '../xml-shim.mjs';
import { decodeOraToPainting, encodeDocToOra, paintingDataToEncodeDoc } from '../../src/backend/ora.ts';
import { sizeToSliderPos } from '../../src/ui/brush-size.ts';

installDomParserShim();
const base = process.env.QA_URL || 'http://127.0.0.1:4317/';
const out = resolve(process.env.QA_OUT || resolve(import.meta.dirname, '../../../artifacts/m3-1'));
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const contextOptions = { locale: 'zh-CN', viewport: { width: 1440, height: 960 }, acceptDownloads: true };
const context = await browser.newContext(contextOptions);
await context.addInitScript(() => { window.showSaveFilePicker = undefined; });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
const report = { browser: browser.version(), checks: [], errors: [] };
page.on('pageerror', error => report.errors.push(error.message));
page.setDefaultTimeout(12000);

function check(name, measurements = {}) {
  report.checks.push({ name, ...measurements });
  console.log('PASS', name, measurements);
}
async function openMenu(tab) {
  if (await page.locator('#menuButton').getAttribute('aria-expanded') !== 'true') await page.locator('#menuButton').click();
  await page.locator('[data-menu-tab="' + tab + '"]').click();
}
const toggle = page.locator('#menuMouseSpeedPressure');
async function setSpeed(enabled) {
  await openMenu('settings');
  if (await toggle.isChecked() !== enabled) await toggle.click();
  assert.equal(await toggle.isChecked(), enabled);
  await page.keyboard.press('Escape');
}
async function selectBrush(name, tool = '#toolPen') {
  const button = page.locator(tool);
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
  await button.click();
  await page.locator('#rackSheetMount').getByText(name, { exact: true }).click();
  await page.locator('#sizeSlider').evaluate((slider, position) => {
    slider.value = String(position);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, sizeToSliderPos(32, 60));
}
const ready = p => p.waitForFunction(() => !!window.__wpProbe?.session);
const imported = p => p.waitForFunction(() => window.__wpProbe.session.dirty && window.__wpProbe.session.home?.kind === 'transient');
const decode = async bytes => (await decodeOraToPainting(new Blob([bytes]))).data;
async function snapshot(p = page) {
  const buffer = await p.evaluate(async () => {
    const ora = await window.__wpProbe.session.encodeCurrentOra();
    return Array.from(new Uint8Array(await ora.arrayBuffer()));
  });
  return decode(Uint8Array.from(buffer));
}

// Feed Chromium's normal pointer pipeline with controlled device timestamps. Keep geometry identical across speeds.
async function stroke(stepMs, { y = 465, pointerType = 'mouse', force = 0.5, finishStepMs = stepMs } = {}) {
  const steps = 100, startX = 510, stepX = 4;
  const elapsed = i => Math.min(i, steps / 2) * stepMs + Math.max(0, i - steps / 2) * finishStepMs;
  const start = (Date.now() - elapsed(steps) - 10) / 1000;
  const event = (type, i, button, buttons) => cdp.send('Input.dispatchMouseEvent', {
    type, x: startX + i * stepX, y, timestamp: start + elapsed(i) / 1000, pointerType,
    force: buttons ? force + (pointerType === 'pen' ? 0.015 * Math.sin(i / 8) : 0) : 0, button, buttons,
  });
  await event('mousePressed', 0, 'left', 1);
  for (let i = 1; i <= steps; i++) await event('mouseMoved', i, 'none', 1);
  await event('mouseReleased', steps, 'left', 0);
}

// Mean alpha coverage in the settled middle of the mark, measured in document pixels.
// Counting opacity also distinguishes soft edges and works on erased pixels.
function effectiveWidth(before, after, from = 0.55, to = 0.78) {
  const activePixels = data => data.nodes.find(layer => layer.id === data.activeId).pixels;
  const oldPixels = activePixels(before), newPixels = activePixels(after);
  function alpha(pixels, x, y) {
    if (!pixels) return 0;
    const { rect, bytes } = pixels;
    const dx = x - rect.x, dy = y - rect.y;
    return dx >= 0 && dx < rect.w && dy >= 0 && dy < rect.h ? bytes[(dy * rect.w + dx) * 4 + 3] : 0;
  }
  const columns = [];
  for (let x = 0; x < before.width; x++) {
    let difference = 0;
    for (let y = 0; y < before.height; y++) difference += Math.abs(alpha(newPixels, x, y) - alpha(oldPixels, x, y));
    if (difference > 0) columns.push(difference / 255);
  }
  assert(columns.length > 40, 'Expected a committed stroke on the active layer');
  const middle = columns.slice(Math.floor(columns.length * from), Math.ceil(columns.length * to));
  return Number((middle.reduce((sum, width) => sum + width, 0) / middle.length).toFixed(2));
}
async function measure(before, stepMs, options) {
  await stroke(stepMs, options);
  const width = effectiveWidth(before, await snapshot());
  await page.locator('#undoButton').click();
  assert.deepEqual(await snapshot(), before, 'A single undo must restore every layer and its pixels');
  return width;
}
async function pair(before, options) {
  const slow = await measure(before, 20, options), fast = await measure(before, 2, options);
  return { slow, fast };
}
const sameWidth = ({ slow, fast }) => assert(Math.abs(slow - fast) < 0.35, JSON.stringify({ slow, fast }));

try {
  await page.goto(base);
  await ready(page);
  await openMenu('settings');
  assert.equal(await toggle.isChecked(), false);
  await toggle.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await toggle.scrollIntoViewIfNeeded();
  const box = await toggle.boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= 391);
  await page.screenshot({ path: resolve(out, 'settings-390.png') });
  await page.reload();
  await ready(page);
  await openMenu('settings');
  assert.equal(await toggle.isChecked(), true);
  assert.equal(await toggle.locator('.menu-item-state').innerText(), '开');
  check('opt-in, narrow settings menu and device preference after reload');
  await page.setViewportSize(contextOptions.viewport);
  await setSpeed(false);

  const width = 640, height = 400;
  const props = { visible: true, opacity: 1, mode: 'source-over', clippingMask: false, lockAlpha: false };
  const paper = { rect: { x: 0, y: 0, w: width, h: height }, bytes: new Uint8ClampedArray(width * height * 4).fill(255) };
  const fixture = { width, height, activeId: 2, nodes: [{ ...props, id: 1, name: '纸', pixels: paper }, { ...props, id: 2, name: '笔迹', pixels: null }] };
  const ora = await encodeDocToOra(paintingDataToEncodeDoc(fixture), { wroteWith: 'InkSoul Web QA' });
  await page.locator('#oraFileInput').setInputFiles({ name: '试笔.ora', mimeType: 'application/octet-stream', buffer: Buffer.from(await ora.arrayBuffer()) });
  await imported(page);
  const blank = await snapshot();
  assert.equal(blank.activeId, 2);
  await selectBrush('勾线');
  const fixedMouse = await pair(blank);
  sameWidth(fixedMouse);
  check('regular mouse input gives equal coverage at both speeds', fixedMouse);

  await setSpeed(true);
  const speedMouse = await pair(blank);
  assert(speedMouse.slow > fixedMouse.slow && fixedMouse.fast > speedMouse.fast);
  assert(speedMouse.slow > speedMouse.fast * 1.4);
  check('speed changes the committed width of the Ink brush', speedMouse);
  await stroke(20, { finishStepMs: 2 });
  const accelerated = await snapshot();
  const slowSection = effectiveWidth(blank, accelerated, 0.2, 0.4);
  const fastSection = effectiveWidth(blank, accelerated, 0.82, 0.92);
  assert(slowSection > fastSection * 1.3, JSON.stringify({ slowSection, fastSection }));
  await page.locator('#undoButton').click();
  assert.deepEqual(await snapshot(), blank);
  check('a continuous stroke narrows as the mouse accelerates', { slowSection, fastSection });

  const penOn = await measure(blank, 8, { pointerType: 'pen', force: 0.65 });
  await setSpeed(false);
  const penOff = await measure(blank, 8, { pointerType: 'pen', force: 0.65 });
  assert(Math.abs(penOn - penOff) < 0.2);
  const penLight = await measure(blank, 8, { pointerType: 'pen', force: 0.15 });
  assert(penOff > penLight * 1.4);
  check('simulated pen follows device pressure with the mouse option on or off', { penOn, penOff, penLight });

  await setSpeed(true);
  await selectBrush('固定勾线');
  const fixedBrush = await pair(blank);
  sameWidth(fixedBrush);
  check('fixed-width brush preserves its preset at both speeds', fixedBrush);

  await stroke(8);
  const painted = await snapshot();
  await selectBrush('硬橡皮', '#toolEraser');
  const erased = await pair(painted);
  assert(erased.slow > erased.fast * 1.4);
  check('eraser width responds to speed and each erase undoes in one step', erased);
  await page.locator('#undoButton').click();
  assert.deepEqual(await snapshot(), blank);

  await selectBrush('勾线');
  await openMenu('settings');
  await page.locator('#menuPressureBtn').click();
  await page.getByText('无', { exact: true }).click();
  await page.keyboard.press('Escape');
  const noPressure = await pair(blank);
  sameWidth(noPressure);
  check('global pressure set to none takes precedence', noPressure);
  await openMenu('settings');
  await page.locator('#menuPressureBtn').click();
  await page.getByText('中', { exact: true }).click();
  await page.keyboard.press('Escape');

  await stroke(20, { y: 395 });
  await stroke(2, { y: 485 });
  const firstTwo = await snapshot();
  await stroke(20, { y: 575, finishStepMs: 2 });
  const sample = await snapshot();
  await page.locator('#undoButton').click();
  assert.deepEqual(await snapshot(), firstTwo);
  await page.locator('#redoButton').click();
  assert.deepEqual(await snapshot(), sample);
  await page.mouse.move(30, 30);
  await page.screenshot({ path: resolve(out, 'brush-comparison.png'), clip: { x: 436, y: 339, width: 550, height: 292 } });
  await openMenu('file');
  await page.locator('#menuExportImage').click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: '存为本地 .ora 文件', exact: true }).click();
  const samplePath = resolve(out, 'mouse-speed.ora');
  await (await pending).saveAs(samplePath);
  assert.deepEqual(await decode(await readFile(samplePath)), sample);
  const fresh = await browser.newContext(contextOptions);
  const reopened = await fresh.newPage();
  reopened.on('pageerror', error => report.errors.push(error.message));
  await reopened.goto(base);
  await ready(reopened);
  await reopened.locator('#oraFileInput').setInputFiles(samplePath);
  await imported(reopened);
  assert.deepEqual(await snapshot(reopened), sample);
  await fresh.close();
  check('one-step undo/redo and downloaded ORA reopened with identical layer IDs and pixels');
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = String(error.stack || error);
  console.error(error);
  await page.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await writeFile(resolve(out, 'mouse-speed-test.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
