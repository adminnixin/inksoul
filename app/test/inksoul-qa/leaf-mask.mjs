import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { hash, decode, preview, merged, copper, openMaskProject, snapshotOra, downloadFile, usePsd } from './mask-project.mjs';
const root = resolve(import.meta.dirname, '../../..');
const source = resolve(import.meta.dirname, '../fixtures/inksoul/ginkgo-autumn.ora');
const out = resolve(process.env.QA_OUT || resolve(root, '.cache/m4-2-replay'));
await mkdir(out, { recursive: true });
const file = ext => resolve(out, `ginkgo-masked.${ext}`);
const original = await readFile(source);
const originalHash = '33bee1abbde34b94990cf2e41af00fa417e92511d7afc5643ed2296c35eb3ddc';
assert.equal(hash(original), originalHash);
const before = await decode(original), beforePixels = await merged(original);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
let page;
const errors = [];
const click = selector => page.locator(selector).click();
const snapshot = () => snapshotOra(page);
const open = async path => { page = await openMaskProject(browser, path, errors); };
const row = () => page.locator('.layer-row').filter({ has: page.getByText('铜色', { exact: true }) });
const editor = async () => { await row().locator('.layer-tools-btn').click(); await page.getByRole('button', { name: '灰度图层蒙版', exact: true }).last().click(); };
const download = (label, path) => downloadFile(page, label, path);
async function mark(gray, diameter, points) {
  await page.locator('[data-mask="gray"]').fill(String(gray)); await page.locator('[data-mask="size"]').fill(String(diameter));
  const box = await page.locator('.mask-paper').boundingBox();
  for (const [index, [x,y]] of points.entries()) {
    await page.mouse.move(box.x + x / 640 * box.width, box.y + y / 640 * box.height, { steps: index ? 8 : 1 });
    if (!index) await page.mouse.down();
  }
  await page.mouse.up();
}
try {
  await open(source);
  await row().locator('.layer-vis').click(); const hidden = await merged(await snapshot()); await row().locator('.layer-vis').click();
  await editor(); await click('[data-mask="fill"]'); await click('[data-mask="cancel"]');
  assert.deepEqual(await decode(await snapshot()), before);
  await editor();
  await mark(128, 81, [[229,131],[201,181],[179,228],[149,281],[115,313]]);
  await mark(0, 34, [[225,136],[202,181],[175,232],[144,279],[112,315]]);
  await mark(255, 14, [[159,256],[180,226],[192,207]]);
  await page.screenshot({path:resolve(out, 'mask-editor.png')});
  await click('[data-mask="apply"]');
  const edited = await snapshot(), doc = await decode(edited), mask = copper(doc).mask, rgba = await merged(edited);
  const without = structuredClone(doc); delete copper(without).mask; assert.deepEqual(without, before);
  let black = 0, half = 0, changed = 0, maxHalfError = 0;
  for (let index = 0; index < mask.length; index++) {
    const offset = index * 4;
    let contrast = 0;
    for (let channel = 0; channel < 4; channel++) {
      const pixel = offset + channel;
      contrast = Math.max(contrast, Math.abs(beforePixels[pixel] - hidden[pixel]));
      if (mask[index] === 255) assert.equal(rgba[pixel], beforePixels[pixel]);
      if (mask[index] === 0) assert.equal(rgba[pixel], hidden[pixel]);
      if (mask[index] === 128) maxHalfError = Math.max(maxHalfError, Math.abs(rgba[pixel] - Math.round((128 * beforePixels[pixel] + 127 * hidden[pixel]) / 255)));
    }
    if (contrast > 5 && mask[index] === 0) black++;
    if (contrast > 5 && mask[index] === 128) half++;
    if (rgba.slice(offset,offset+4).some((v,c) => v !== beforePixels[offset+c])) changed++;
  }
  assert(black > 100 && half > 100 && maxHalfError <= 2, JSON.stringify({ black, half, maxHalfError }));
  await click('#undoButton'); assert.deepEqual(await decode(await snapshot()), before);
  await click('#redoButton'); assert.deepEqual(await decode(await snapshot()), doc);
  await download('存为本地 .ora 文件', file('ora'));
  await page.context().close(); await open(file('ora'));
  const reopened = await snapshot(); assert.deepEqual(await decode(reopened), doc); assert.equal(hash(await merged(reopened)), hash(rgba));
  await row().locator('.mask-chip').click(); await page.locator('[data-mask="gray"]').fill('255');
  await click('[data-mask="fill"]'); await click('[data-mask="apply"]');
  const white = await snapshot(); assert.equal(hash(await merged(white)), hash(beforePixels));
  assert(copper(await decode(white)).mask.every(value => value === 255));
  await click('#undoButton'); assert.deepEqual(await decode(await snapshot()), doc);
  await row().locator('.mask-chip').click(); await click('[data-mask="remove"]'); assert.deepEqual(await decode(await snapshot()), before);
  await click('#undoButton'); assert.deepEqual(await decode(await snapshot()), doc);
  await page.screenshot({path:resolve(out, 'reopened.png')});
  await usePsd(page);
  await download(/^导出图片/, file('psd'));
  await writeFile(file('png'), await preview(reopened));
  assert.deepEqual(errors, []); assert.equal(hash(await readFile(source)), originalHash);
  const report = { browser:browser.version(), sourceSha256:originalHash, changed, black, half, maxHalfError, maskSha256:hash(mask), rawCopperSha256:hash(copper(doc).pixels.bytes), compositeSha256:hash(rgba), oraSha256:hash(await readFile(file('ora'))), psdSha256:hash(await readFile(file('psd'))), errors };
  await writeFile(resolve(out,'workflow.json'), JSON.stringify(report,null,2)+'\n'); console.log(report);
} catch (error) { await page?.screenshot({path:resolve(out,'failure.png')}).catch(() => {}); throw error; }
finally { await browser.close(); }
