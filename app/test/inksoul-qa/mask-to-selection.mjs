import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { copper, decode, downloadFile, hash, merged, openMaskProject, preview, selectionCoverage, snapshotOra } from './mask-project.mjs';

const root = resolve(import.meta.dirname, '../../..');
const out = resolve(process.env.QA_OUT || resolve(root, '.cache/m4-10-replay'));
await mkdir(out, { recursive: true });
const source = resolve(import.meta.dirname, '../fixtures/inksoul/ginkgo-masked.ora');
const saved = resolve(out, 'ginkgo-selection-reused.ora');
const original = await readFile(source), before = await decode(original), gray = copper(before).mask;
assert.equal(hash(original), '92a8d20bd0642af141db1be07bc62f127bd19f85c09104b97910918f456d91ce');
const expected = gray.map(value => value >= 128 ? 255 : 0), all = new Uint8Array(gray.length).fill(255);
assert(gray.includes(128) && gray.includes(0) && gray.includes(255));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [], checks = [];
let page;
const pass = message => { checks.push(message); console.log('PASS', message); };
const row = name => page.locator('.layer-row').filter({has: page.getByText(name, {exact: true})});
const menu = name => row(name).locator('.layer-tools-btn').click();
const command = () => page.locator('.layer-tools-popup').getByRole('button', {name: /从蒙版载入选区/});
const control = name => page.locator(`[data-mask="${name}"]`);
async function editor(name) {
  await menu(name);
  await page.locator('.layer-tools-popup').getByRole('button', {name: '灰度图层蒙版', exact: true}).click();
}
async function flatMask(name, value) {
  await editor(name); await control('gray').fill(String(value)); await control('fill').click(); await control('apply').click();
}
const undo = () => page.locator('#undoButton').click();
const redo = () => page.locator('#redoButton').click();

try {
  page = await openMaskProject(browser, source, errors);
  for (const name of ['阴影', '秋色']) {
    await menu(name); assert.equal(await command().count(), 0); await row(name).locator('.layer-tools-btn').click();
  }
  pass('No load command on unmasked layers or groups');
  await page.keyboard.press('l'); await page.locator('#lassoRow1SelectAllBtn').click();
  assert.deepEqual(await selectionCoverage(page), all);
  await row('阴影').locator('.layer-name').click(); await page.keyboard.press('b');
  const beforeLoad = await snapshotOra(page), active = await page.locator('.layer-row.active').getAttribute('data-layer-id');
  assert.equal(active, await row('阴影').getAttribute('data-layer-id'));
  await menu('铜色'); await command().click();
  assert.deepEqual(await selectionCoverage(page), expected);
  assert.equal(await page.evaluate(() => window.__wpProbe.tool()), 'brush');
  assert.equal(await page.locator('.layer-row.active').getAttribute('data-layer-id'), active);
  assert.equal(hash(await snapshotOra(page)), hash(beforeLoad));
  await page.screenshot({path: resolve(out, 'loaded-selection.png')});
  await undo(); assert.deepEqual(await selectionCoverage(page), all);
  await redo(); assert.deepEqual(await selectionCoverage(page), expected);
  pass('Inactive source does not switch painting layer or brush; every selected pixel matches the threshold; one undo/redo restores both selections; encoded artwork unchanged');
  await editor('阴影'); await control('selection').click(); await control('apply').click();
  const reused = await snapshotOra(page), predicted = structuredClone(await decode(beforeLoad));
  predicted.nodes.find(node => node.name === '阴影').mask = expected;
  assert.deepEqual(await decode(reused), predicted);
  await downloadFile(page, '存为本地 .ora 文件', saved);
  await page.context().close(); page = await openMaskProject(browser, saved, errors);
  assert.equal(await page.evaluate(() => window.__wpProbe.hasSelection()), false);
  const reopened = await snapshotOra(page);
  assert.deepEqual(await decode(reopened), predicted);
  assert.equal(hash(await merged(reopened)), hash(await merged(reused)));
  await writeFile(resolve(out, 'ginkgo-selection-reused.png'), await preview(reopened));
  pass('A second layer can reuse the selection; fresh-session ORA preserves both independent masks, original pixels and composite');
  await menu('铜色'); await command().click();
  await flatMask('阴影', 0); await menu('阴影'); await command().click();
  assert.deepEqual(await selectionCoverage(page), expected);
  await undo(); assert.deepEqual(await decode(await snapshotOra(page)), predicted);
  assert(await page.evaluate(() => window.__wpProbe.canRedo()));
  pass('Empty mask keeps the existing selection and adds no undo point');
  await flatMask('阴影', 255); await menu('阴影'); await command().click();
  assert.deepEqual(await selectionCoverage(page), all);
  await undo(); assert.deepEqual(await selectionCoverage(page), expected);
  pass('An all-white mask selects the whole canvas and can be undone independently');
  assert.equal(hash(await readFile(source)), hash(original)); assert.deepEqual(errors, []);
  const build = (await (await page.request.get(new URL('/dist/build-meta.json', page.url()).href)).json()).payloadHash;
  const report = {browser: browser.version(), build, width: before.width, height: before.height,
    selectedPixels: expected.reduce((count, value) => count + Number(value !== 0), 0),
    intermediateGrayPixels: gray.reduce((count, value) => count + Number(value > 0 && value < 255), 0),
    sourceSha256: hash(original), sourceMaskSha256: hash(gray), selectionSha256: hash(expected),
    exportedOraSha256: hash(await readFile(saved)), compositeSha256: hash(await merged(reopened)), checks, errors};
  await writeFile(resolve(out, 'workflow.json'), JSON.stringify(report, null, 2) + '\n');
} catch (error) { await page?.screenshot({path: resolve(out, 'failure.png')}).catch(() => {}); throw error; }
finally { await browser.close(); }
