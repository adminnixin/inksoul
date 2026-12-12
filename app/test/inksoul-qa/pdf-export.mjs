import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { chromium } from 'playwright';
import { decode, fileMenu, hash, merged, openMaskProject, snapshotOra } from './mask-project.mjs';
import { encodeDocToOra, paintingDataToEncodeDoc } from '../../src/backend/ora.ts';
import { decodePngToBytes } from '../../src/backend/png-codec.ts';

const root = resolve(import.meta.dirname, '../../..');
const out = resolve(process.env.QA_OUT || resolve(root, '.cache/m4-11-replay'));
await mkdir(out, { recursive: true });
await mkdir(resolve(root, '.cache'), { recursive: true });
const temp = await mkdtemp(resolve(root, '.cache/pdf-check-'));
const source = resolve(import.meta.dirname, '../fixtures/inksoul/ginkgo-selection-reused.ora');
const original = await readFile(source);
const sourceHash = hash(original);
assert.equal(sourceHash, 'f94e96b72edc5e31f2a5a4f0c3f08038cd957c1246c6654b14f95e9754822cf7');

// Four quadrants with distinguishable corners, including half alpha and fully transparent.
const w = 96, h = 64, rect = { x: 32, y: 5, w: 26, h: 52 };
function swatch(x, y) {
  if (y < h / 2) return x < w / 2 ? [255, 0, 0, 255] : [0, 255, 0, 128];
  return x < w / 2 ? [0, 0, 255, 255] : [0, 0, 0, 0];
}
const pixels = new Uint8ClampedArray(w * h * 4), base = new Uint8ClampedArray(pixels.length);
const mask = new Uint8Array(w * h);
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const i = y * w + x;
    pixels.set(swatch(x, y), i * 4); base.set([55, 37, 29, 255], i * 4);
    if (x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h) mask[i] = 255;
  }
}
const leaf = (id, name, bytes) => ({ id, name, visible: true, opacity: 1, mode: 'source-over',
  lockAlpha: false, clippingMask: false, pixels: { rect: {x: 0, y: 0, w, h}, bytes } });
const fixture = resolve(temp, 'colors.ora');
const fixtureDoc = paintingDataToEncodeDoc({ width: w, height: h, activeId: 2,
  nodes: [leaf(1, '衬底', base), {...leaf(2, '色块', pixels), clippingMask: true},
    {...leaf(3, '选框', base), visible: false, mask}] });
await writeFile(fixture, new Uint8Array(await (await encodeDocToOra(fixtureDoc, {wroteWith: 'InkSoul QA'})).arrayBuffer()));

const browser = await chromium.launch({channel: 'msedge', headless: true});
let page;
const errors = [], cases = [];
const openSettings = async () => { await fileMenu(page); await page.locator('#menuExportImageConfig').click(); };
async function choose(field, value) {
  await page.locator(`[data-select="${field}"]`).click();
  await page.locator(`[data-id="${value}"]:visible`).click();
}
async function closeSettings() {
  await page.keyboard.press('Escape');
  if (await page.locator('#menuButton').getAttribute('aria-expanded') === 'true') await page.locator('#menuButton').click();
}
const row = name => page.locator('.layer-row').filter({has: page.getByText(name, {exact: true})});
async function downloadFormat(format, path) {
  await fileMenu(page); await page.locator('#menuExportImage').click();
  const wait = page.waitForEvent('download', {timeout: 15000});
  await page.getByRole('button', {name: new RegExp('^导出图片.*' + format, 'i')}).click();
  const file = await wait;
  assert(file.suggestedFilename().toLowerCase().endsWith('.' + format));
  await file.saveAs(path);
}
function expectSwatch(path, area, factor, bg) {
  const width = area.w * factor, height = area.h * factor;
  const rgb = new Uint8ClampedArray(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const color = swatch(area.x + Math.floor(x / factor), area.y + Math.floor(y / factor));
    for (let c = 0; c < 3; c++) rgb[(y * width + x) * 3 + c] = (color[c] * color[3] + bg * (255 - color[3])) / 255;
  }
  return {path, width, height, rgbSha256: hash(rgb), quadrants: true};
}
const state = () => page.evaluate(() => ({dirty: window.__wpProbe.session.dirty, redo: window.__wpProbe.canRedo(),
  tool: window.__wpProbe.tool(), selection: window.__wpProbe.hasSelection(),
  layer: document.querySelector('.layer-row.active')?.getAttribute('data-layer-id')}));
try {
  page = await openMaskProject(browser, source, errors);
  await row('阴影').locator('.layer-vis').click();
  const hidden = hash(await merged(await snapshotOra(page)));
  await page.locator('#undoButton').click();
  assert.notEqual(hidden, hash(await merged(original)));
  await openSettings(); await choose('fmt', 'pdf');
  assert(await page.locator('[data-role="pdf-page"]').isVisible());
  assert(await page.locator('[data-select="tgt"]').isDisabled());
  await closeSettings();
  const before = await state(), artwork = await decode(original);
  assert(before.redo && before.dirty);
  const pdf = resolve(out, 'ginkgo-a4.pdf');
  await downloadFormat('pdf', pdf);
  assert.deepEqual(await state(), before);
  assert.deepEqual(await decode(await snapshotOra(page)), artwork);
  await page.locator('#redoButton').click();
  assert.equal(hash(await merged(await snapshotOra(page))), hidden);
  const rgba = await merged(original);
  assert(rgba.every((v, i) => i % 4 !== 3 || v === 255));
  cases.push({path: pdf, width: artwork.width, height: artwork.height,
    rgbSha256: hash(rgba.filter((_, i) => i % 4 !== 3)), render: resolve(out, 'ginkgo-a4-page.png')});
  console.log('PASS layered ORA, dirty state, tool, active layer and redo history survive export');

  await page.context().close();
  page = await openMaskProject(browser, fixture, errors);
  await row('色块').locator('.layer-name').click();
  await openSettings(); await choose('tgt', 'clipboard');
  const clipboardLabel = await page.locator('[data-select="tgt"]').innerText();
  await choose('fmt', 'pdf');
  assert(await page.locator('[data-select="tgt"]').isDisabled());
  assert.match(await page.locator('[data-select="tgt"]').innerText(), /文件/);
  await closeSettings(); await openSettings(); await choose('fmt', 'png');
  assert.equal(await page.locator('[data-select="tgt"]').innerText(), clipboardLabel);
  await choose('fmt', 'pdf'); await choose('scope', 'active'); await closeSettings();
  const landscape = resolve(temp, 'active-landscape.pdf');
  await downloadFormat('pdf', landscape);
  const white = expectSwatch(landscape, {x: 0, y: 0, w, h}, 1, 255);
  cases.push(white);
  console.log('PASS file target and prior clipboard preference; active clipped layer downloaded');

  // All three formats share the active-layer compositor. Check PNG losslessly and
  // the middle of each flat-color patch in the lossy JPEG.
  for (const format of ['png', 'jpg']) {
    await openSettings(); await choose('fmt', format); await choose('tgt', 'file');
    await page.locator('input[name="expbg"][value="#ffffff"]').check(); await closeSettings();
    const path = resolve(temp, 'active.' + format);
    await downloadFormat(format, path);
    const bytes = await readFile(path);
    if (format === 'png') {
      const png = await decodePngToBytes(bytes);
      assert.equal(hash(png.data.filter((_, i) => i % 4 !== 3)), white.rgbSha256);
    } else {
      assert.deepEqual([...bytes.subarray(0, 2)], [255, 216]);
      const colors = await page.evaluate(async encoded => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(encoded)], {type: 'image/jpeg'}));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0); bitmap.close();
        return [[.25,.25],[.75,.25],[.25,.75],[.75,.75]].map(([x,y]) =>
          [...ctx.getImageData(canvas.width * x, canvas.height * y, 1, 1).data].slice(0, 3));
      }, bytes.toString('base64'));
      const expected = [[255,0,0],[127,255,127],[0,0,255],[255,255,255]];
      assert(colors.every((v, i) => v.every((c, j) => Math.abs(c - expected[i][j]) <= 3)));
    }
  }
  console.log('PASS PNG and JPEG export the active clipped layer');
  await row('选框').locator('.layer-tools-btn').click();
  await page.locator('.layer-tools-popup').getByRole('button', {name: /从蒙版载入选区/}).click();
  assert((await state()).selection);
  await openSettings(); await choose('fmt', 'pdf'); await page.locator('input[name="clipsel"]').check();
  await page.locator('input[name="expbg"][value="#000000"]').check(); await choose('up', '2'); await closeSettings();
  assert((await state()).selection, 'Escape closing export settings must keep the crop selection');
  // Also exercise the bundled compressor on hosts without CompressionStream.
  await page.evaluate(() => { globalThis.CompressionStream = undefined; });
  const portrait = resolve(temp, 'cropped-portrait.pdf');
  await downloadFormat('pdf', portrait);
  assert((await state()).selection);
  cases.push(expectSwatch(portrait, rect, 2, 0));
  await page.keyboard.press('Escape');
  assert(!(await state()).selection, 'Escape on the canvas still deselects');
  await page.locator('#undoButton').click();
  assert((await state()).selection);
  const build = (await (await page.request.get(new URL('/dist/build-meta.json', page.url()).href)).json()).payloadHash;
  assert.deepEqual(errors, []); assert.equal(hash(await readFile(source)), sourceHash);
  const verified = JSON.parse(execFileSync(process.env.QA_PYTHON || 'python', [resolve(import.meta.dirname, 'verify-pdf.py')], {
    input: JSON.stringify(cases), encoding: 'utf8', timeout: 60000,
  }));
  await writeFile(resolve(out, 'workflow.json'), JSON.stringify({browser: browser.version(), build, source: basename(source),
    sourceSha256: sourceHash, artworkAndRedoPreserved: true, clipboardPreferencePreserved: true,
    activeLayerPngAndJpeg: true, ...verified, errors}, null, 2) + '\n');
  console.log('PASS independent PDF parsing, all RGB bytes, A4 layout, rendered page margins and orientation for all three cases');
} catch (error) {
  await page?.screenshot({path: resolve(temp, 'failure.png')}).catch(() => {});
  throw error;
} finally { await browser.close(); }
