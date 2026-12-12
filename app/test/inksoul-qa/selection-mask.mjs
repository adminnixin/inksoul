import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { hash, decode, preview, merged, copper, openMaskProject, snapshotOra, downloadFile, usePsd } from './mask-project.mjs';

const root = resolve(import.meta.dirname, '../../..');
const out = resolve(process.env.QA_OUT || resolve(root, '.cache/m4-3-replay'));
await mkdir(out, { recursive: true });
const file = ext => resolve(out, `ginkgo-selection.${ext}`);
const source = resolve(import.meta.dirname, '../fixtures/inksoul/ginkgo-masked.ora');
const original = await readFile(source), originalHash = hash(original);
assert.equal(originalHash, '92a8d20bd0642af141db1be07bc62f127bd19f85c09104b97910918f456d91ce');
const before = await decode(original), oldMask = copper(before).mask;
const full = await merged(await readFile(resolve(import.meta.dirname, '../fixtures/inksoul/ginkgo-autumn.ora')));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [], checks = [];
const passed = label => { checks.push(label); console.log('PASS', label); };
let page;
const click = selector => page.locator(selector).click();
const control = name => page.locator(`[data-mask="${name}"]`);
const row = name => page.locator('.layer-row').filter({ has: page.getByText(name, { exact: true }) });
const editor = () => row('铜色').locator('.mask-chip').click();
const doc = async () => decode(await snapshotOra(page));
const draft = async () => Buffer.from(await page.locator('.mask-paper').evaluate(canvas => {
  const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  return Uint8Array.from({length: canvas.width * canvas.height}, (_, index) => rgba[index * 4]).toBase64();
}), 'base64');

async function selectEllipse() {
  await page.keyboard.press('l'); await click('#lassoSubSlot'); await click('[data-lasso-sub="ellipse"]');
  const box = await page.locator('#board').boundingBox();
  const scale = Math.min((box.width - 48) / before.width, (box.height - 48) / before.height);
  const left = box.x + (box.width - before.width * scale) / 2, top = box.y + (box.height - before.height * scale) / 2;
  const start = [Math.round(left + 73.3 * scale), Math.round(top + 143.4 * scale)];
  const end = [Math.round(left + 331.6 * scale), Math.round(top + 389.6 * scale)];
  await page.mouse.move(...start); await page.mouse.down(); await page.mouse.move(...end, { steps: 24 }); await page.mouse.up();
  await page.waitForFunction(() => window.__wpProbe.hasSelection());
  const bounds = [Math.floor((start[0] - left) / scale), Math.floor((start[1] - top) / scale), Math.ceil((end[0] - left) / scale), Math.ceil((end[1] - top) / scale)];
  const [x0, y0, x1, y1] = bounds;
  const mask = Uint8Array.from({ length: before.width * before.height }, (_, index) => {
    const dx = (2 * (index % before.width) + 1 - x0 - x1) / (x1 - x0);
    const dy = (2 * Math.floor(index / before.width) + 1 - y0 - y1) / (y1 - y0);
    return dx * dx + dy * dy <= 1 ? 255 : 0;
  });
  return { mask, bounds };
}

try {
  page = await openMaskProject(browser, source, errors);
  await editor(); assert(await control('selection').isDisabled());
  await control('invert').click(); assert.equal(hash(await draft()), hash(oldMask.map(value => 255 - value)));
  await control('back').click(); assert.equal(hash(await draft()), hash(oldMask));
  await control('invert').click(); await control('cancel').click(); assert.deepEqual(await doc(), before);
  passed('No selection disables replacement; invert complements every original gray byte; local undo and cancel preserve source');
  await row('铜色').locator('.layer-vis').click(); const hidden = await merged(await snapshotOra(page)); await row('铜色').locator('.layer-vis').click();
  const { mask, bounds } = await selectEllipse();
  await editor(); await control('selection').click(); assert.equal(hash(await draft()), hash(mask), `ellipse at ${bounds}`);
  await control('invert').click(); assert.equal(hash(await draft()), hash(mask.map(value => 255 - value)));
  await control('back').click(); assert.equal(hash(await draft()), hash(mask));
  await page.screenshot({path: resolve(out, 'selection-editor.png')});
  await control('cancel').click(); assert.deepEqual(await doc(), before);
  passed('Off-center ellipse matches the independent full-canvas mask; inverse, local undo and cancel do not commit');
  await editor(); await control('selection').click(); await control('apply').click();
  const edited = await snapshotOra(page), expected = structuredClone(before); copper(expected).mask = mask;
  assert.deepEqual(await decode(edited), expected);
  const composite = await merged(edited), compositeExpected = new Uint8ClampedArray(full.length);
  let visibleInside = 0, concealedOutside = 0;
  for (let index = 0; index < mask.length; index++) {
    const offset = index * 4;
    compositeExpected.set((mask[index] ? full : hidden).subarray(offset, offset + 4), offset);
    if (full[offset] !== hidden[offset]) { if (mask[index]) visibleInside++; else concealedOutside++; }
  }
  assert.equal(hash(composite), hash(compositeExpected)); assert(visibleInside > 100 && concealedOutside > 100);
  passed('Only copper mask changes; every composite pixel matches unmasked copper inside or hidden copper outside');
  await editor(); await control('selection').click(); await control('apply').click();
  await click('#undoButton'); assert.deepEqual(await doc(), before); assert(await page.evaluate(() => window.__wpProbe.hasSelection()));
  await click('#redoButton'); assert.deepEqual(await doc(), expected);
  passed('Repeated identical apply adds no undo point; one undo restores original gray mask and redo restores ellipse');
  await row('阴影').locator('.layer-tools-btn').click(); await page.getByRole('button', { name: '灰度图层蒙版', exact: true }).last().click();
  await control('selection').click(); await control('invert').click(); await control('apply').click();
  assert.equal(hash((await doc()).nodes.find(node => node.name === '阴影').mask), hash(mask.map(value => 255 - value)));
  await click('#undoButton'); assert.deepEqual((await doc()).nodes, expected.nodes);
  passed('Same live selection creates an inverse mask on a previously unmasked layer; undo removes it');
  await downloadFile(page, '存为本地 .ora 文件', file('ora'));
  await page.context().close(); page = await openMaskProject(browser, file('ora'), errors);
  const reopened = await snapshotOra(page);
  assert.deepEqual((await decode(reopened)).nodes, expected.nodes); assert.equal(hash(await merged(reopened)), hash(composite));
  await editor(); assert(await control('selection').isDisabled()); assert.equal(hash(await draft()), hash(mask));
  await page.setViewportSize({width: 320, height: 640});
  const dialog = page.getByRole('dialog', {name: /灰度图层蒙版/});
  assert(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().left >= 0 && element.getBoundingClientRect().right <= innerWidth));
  await control('apply').scrollIntoViewIfNeeded(); await page.screenshot({path: resolve(out, 'selection-narrow.png')});
  await control('invert').click(); await control('apply').click(); assert.equal(hash(copper(await doc()).mask), hash(mask.map(value => 255 - value)));
  await page.setViewportSize({width: 1330, height: 870});
  await click('#undoButton'); assert.deepEqual((await doc()).nodes, expected.nodes);
  passed('320px layout fits horizontally and can invert and apply the reopened mask');
  await usePsd(page); await downloadFile(page, /^导出图片/, file('psd'));
  await writeFile(file('png'), await preview(reopened)); assert.equal(hash(await readFile(source)), originalHash);
  assert.deepEqual(errors, []); passed('Fresh session reopens editable mask without selection; PSD exports and original file stays unchanged');
  const report = { browser: browser.version(), build: (await (await page.request.get(new URL('/dist/build-meta.json', page.url()).href)).json()).payloadHash,
    bounds, selectedPixels: mask.reduce((sum, value) => sum + Number(value !== 0), 0), visibleInside, concealedOutside, checks, errors,
    sourceSha256: originalHash, maskSha256: hash(mask), compositeSha256: hash(composite), oraSha256: hash(await readFile(file('ora'))), psdSha256: hash(await readFile(file('psd'))) };
  await writeFile(resolve(out, 'workflow.json'), JSON.stringify(report, null, 2) + '\n');
} catch (error) { await page?.screenshot({path: resolve(out, 'failure.png')}).catch(() => {}); throw error; }
finally { await browser.close(); }
