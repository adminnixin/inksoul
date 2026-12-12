// M4.1: edit a copy of the M3.8 illustration via UI; the probe is used only for readback.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { installDomParserShim } from '../xml-shim.mjs';
import { decodeOraToPainting } from '../../src/backend/ora.ts';
import { zipReadEntry } from '../../src/backend/zip.ts';
import { decodePngToBytes } from '../../src/backend/png-codec.ts';
import { sizeToSliderPos } from '../../src/ui/brush-size.ts';
import { brushTiles, paint } from './graphite-replay.mjs';
import { openRack } from './brush-library-workflow.mjs';
import { blade } from './ginkgo-paths.mjs';

installDomParserShim();
const root = resolve(import.meta.dirname, '../../..');
const out = resolve(process.env.QA_OUT || resolve(root, '.cache/m4-1-replay'));
const source = resolve(import.meta.dirname, '../fixtures/inksoul/ginkgo.ora');
const title = 'ginkgo-autumn';
const file = ext => resolve(out, title + '.' + ext);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const originalHash = '7a01e4a56d788b5d27c08f4805cf6cba660f43cc25e55c753ba2fb9aab861886';
const base = '叶形', tint = '铜色', group = '秋色', backup = '原位色样';
const report = { sourceSha256: originalHash, checks: [], errors: [] };
let browser, p;
await mkdir(out, { recursive: true });
const decode = async bytes => (await decodeOraToPainting(new Blob([bytes]))).data;
const merged = async bytes => (await decodePngToBytes(await zipReadEntry(new Blob([bytes]), 'mergedimage.png'))).data;
async function snapshot() {
  const b64 = await p.evaluate(async () => new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer()).toBase64());
  return Buffer.from(b64, 'base64');
}
async function openDoc(path) {
  const ctx = await browser.newContext({ viewport: { width: 1340, height: 848 }, locale: 'zh-CN', serviceWorkers: 'block', acceptDownloads: true });
  await ctx.addInitScript(() => { window.showOpenFilePicker = undefined; window.showSaveFilePicker = undefined; });
  p = await ctx.newPage(); p.setDefaultTimeout(7000);
  p.on('pageerror', e => report.errors.push(e.message));
  await p.goto(process.env.QA_URL || 'http://127.0.0.1:4317/');
  await p.waitForFunction(() => window.__wpProbe?.session.home);
  await menu(); await click('#menuNewArtwork');
  const chooser = p.waitForEvent('filechooser'); await click('#addOpenLocalFile');
  await (await chooser).setFiles(path);
  await p.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  await p.keyboard.press('0');
}
const click = sel => p.locator(sel).click();
const menu = async () => { await click('#menuButton'); await click('[data-menu-tab="file"]'); };
const log = s => { report.checks.push(s); console.log('PASS', s); };
const row = name => p.locator('.layer-row').filter({ has: p.getByText(name, { exact: true }) });
async function panel(open) {
  if (await p.locator('#layersList').isVisible() !== open) await click('#layersButton');
}
async function select(name) {
  await panel(true);
  const r = row(name);
  if (!(await r.getAttribute('class')).split(' ').includes('active')) await r.locator('.layer-name').click();
}
async function rename(name) {
  await click('.layer-row.active .layer-name'); const input = p.locator('.layer-name-input');
  await input.fill(name); await input.press('Enter');
}
async function add(name, isGroup = false) {
  await click('#layerAddBtn'); await click(isGroup ? '#layerAddGroupBtn' : '#layerAddNewBtn'); await rename(name);
}
async function clip(name) {
  const button = row(name).locator('.layer-tools-btn');
  const toggle = p.getByRole('menuitemcheckbox', { name: /剪贴蒙版/ });
  if (!await toggle.isVisible()) await button.click();
  await toggle.click();
  if (await toggle.isVisible()) await button.click();
  await toggle.waitFor({state:'hidden'});
}
async function setColor(color) {
  await click('#activeSwatch'); const field = p.locator('#colorPanel input[maxlength="24"]');
  await field.fill(color); await field.press('Enter'); await click('#colorPanelClose');
}
async function brush(name, folder) {
  await openRack(p); await p.getByRole('button', { name: folder, exact: true }).click(); await brushTiles(p, name).click();
}
async function drag(points) {
  const box = await p.locator('#board').boundingBox();
  const scale = parseInt(await p.locator('#zoomLabel').innerText(), 10) / 100;
  const move = ([x, y], steps = 1) => p.mouse.move(box.x + box.width / 2 + (x - 320) * scale, box.y + box.height / 2 + (y - 320) * scale, { steps });
  await move(points[0]); await p.mouse.down();
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[i-1][0], points[i][1] - points[i-1][1]);
    await move(points[i], Math.max(1, Math.ceil(d / 5)));
  }
  await p.mouse.up(); await paint(p);
}
function findNode(nodes, name) {
  for (const node of nodes) {
    if (node.name === name) return node;
    if (node.children) { const found = findNode(node.children, name); if (found) return found; }
  }
}
function alpha(node, x, y) {
  const { rect, bytes } = node.pixels;
  x -= rect.x; y -= rect.y;
  return x >= 0 && x < rect.w && y >= 0 && y < rect.h ? bytes[(y * rect.w + x) * 4 + 3] : 0;
}
function compare(before, after, isAllowed = () => true) {
  assert.equal(before.length, after.length);
  let changed = 0, outside = 0;
  for (let i = 0; i < before.length; i += 4) {
    if (before[i] === after[i] && before[i+1] === after[i+1] && before[i+2] === after[i+2] && before[i+3] === after[i+3]) continue;
    changed++; if (!isAllowed(i / 4 % 640, Math.floor(i / 4 / 640))) outside++;
  }
  return { changed, outside };
}
async function download(label, path) {
  await menu(); await click('#menuExportImage');
  const wait = p.waitForEvent('download'); await p.getByRole('button', { name: label }).click();
  await (await wait).saveAs(path);
}
async function chooseFormat(format) {
  await menu(); await click('#menuExportImageConfig'); await click('[data-select="fmt"]');
  await click('[data-id="' + format + '"]:visible'); await p.keyboard.press('Escape');
  if (await p.locator('#menuButton').getAttribute('aria-expanded') === 'true') await click('#menuButton');
}
async function maskCheck(doc) {
  const plane = await merged(await snapshot());
  const mask = findNode(doc.nodes, base);
  await panel(true); await clip(tint);
  const off = await merged(await snapshot());
  const result = compare(plane, off, (x, y) => !alpha(mask, x, y));
  assert(result.changed - result.outside > 100, 'Disabling clipping must expose painted pixels beyond the leaf');
  await p.screenshot({path:resolve(out,'mask-off.png')});
  await clip(tint);
  assert.deepEqual(hash(await merged(await snapshot())), hash(plane));
  return result.changed - result.outside;
}
async function createVariant() {
  await select('底色'); await add(group, true);
  const groupId = await row(group).getAttribute('data-layer-id');
  await add(base); await row(base).locator('.layer-tools-btn').click();
  await click('.layer-move-select'); await click('[data-id="' + groupId + '"]:visible');
  await select(base); await panel(false);
  await setColor('#d7b85d'); await p.keyboard.press('l'); await click('#lassoSubSlot'); await click('[data-lasso-sub="freehand"]');
  await drag(blade); await click('[data-verb-sub="fill"]:visible'); await click('#lassoFillCommitBtn'); await p.keyboard.press('b');
  await select(base); await add(tint); await clip(tint); await panel(false);
  const beforeColor = await merged(await snapshot());
  await brush('透明罩染笔', '上色'); await setColor('#aa4d30');
  await p.locator('#sizeSlider').fill(String(sizeToSliderPos(145, 280)));
  await p.locator('#opacitySlider').fill('96');
  for (const path of [
    [[53,299],[103,258],[147,203],[171,143],[185,104]],
    [[76,367],[142,312],[177,241],[194,185],[218,116]],
    [[101,383],[149,345],[199,270],[228,219],[244,158]],
  ]) await drag(path);
  await select(tint); await row(tint).locator('.layer-mode-badge').click(); await click('.layer-mode-select');
  await click('[data-id="multiply"]:visible');
  const slider = p.locator('.layer-adjust-popup input');
  await slider.fill('82'); await p.keyboard.press('Escape');
  await panel(false);
  const colored = await snapshot(); const colorDoc = await decode(colored);
  const mask = findNode(colorDoc.nodes, base), pigment = findNode(colorDoc.nodes, tint);
  assert.equal(pigment.mode, 'multiply'); assert.equal(Math.round(pigment.opacity * 100), 82); assert(pigment.clippingMask);
  report.recolor = compare(beforeColor, await merged(colored), (x, y) => alpha(mask, x, y) > 0 && alpha(pigment, x, y) > 0);
  assert(report.recolor.changed > 5000 && report.recolor.outside === 0, JSON.stringify(report.recolor));
  log('local copper glaze in multiply at 82%; all pixels outside mask and pigment intersection preserved');

  await select(tint); await row(tint).locator('.layer-tools-btn').click();
  await p.locator('.layer-tools-popup button').filter({ hasText: /复制图层/ }).click();
  await rename(backup); await row(backup).locator('.layer-vis').click(); await select(tint); await panel(false);
  const before = await snapshot(); const beforeDoc = await decode(before);
  await p.keyboard.press('l'); await click('#lassoTransformBtn');
  await drag([[167,245],[189,259]]); await click('#lassoCommitBtn'); await paint(p);
  const after = await snapshot(); const afterDoc = await decode(after);
  const a = findNode(beforeDoc.nodes, tint), b = findNode(afterDoc.nodes, tint);
  report.transform = { before: a.pixels.rect, after: b.pixels.rect };
  assert(b.pixels.rect.x > a.pixels.rect.x + 15 && b.pixels.rect.y > a.pixels.rect.y + 8, JSON.stringify(report.transform));
  assert.deepEqual(b.pixels.bytes, a.pixels.bytes);
  const unchanged = structuredClone(afterDoc); Object.assign(findNode(unchanged.nodes, tint), a);
  assert.deepEqual(unchanged, beforeDoc);
  // Lift, drag and commit are separate history entries. Saving during the floating
  // state would settle it, so inspect only after the whole sequence has finished.
  await click('#undoButton'); await p.locator('#lassoCommitBtn').waitFor({state:'visible'});
  await click('#undoButton'); await click('#undoButton');
  assert.deepEqual(await decode(await snapshot()), beforeDoc);
  for (let i=0; i<3; i++) await click('#redoButton');
  assert.deepEqual(await decode(await snapshot()), afterDoc);
  log('integer translation changes only copper layer; three history entries undo and redo lift, drag and commit');
  await p.keyboard.press('b'); await panel(false);
}
try {
  const original = await readFile(source); assert.equal(hash(original), originalHash);
  browser = await chromium.launch({ channel: 'msedge', headless: true }); report.browser = browser.version();
  if (!process.argv.includes('--reexport')) {
    await openDoc(source); const origDoc = await decode(original);
    assert.deepEqual(await decode(await snapshot()), origDoc);
    await createVariant();
    const final = await decode(await snapshot());
    assert.deepEqual(final.nodes.map(n => n.name), ['底色', group, '阴影', '轮廓']);
    for (const n of origDoc.nodes) assert.deepEqual(findNode(final.nodes, n.name), n);
    assert.deepEqual(findNode(final.nodes, group).children.map(n => n.name), [base,tint,backup]);
    assert.equal(findNode(final.nodes, backup).visible, false);
    await download('存为本地 .ora 文件', file('ora')); assert.deepEqual(await decode(await readFile(file('ora'))), final);
    report.beforeReopenDigest = hash(await merged(await snapshot()));
    await p.context().close(); await openDoc(file('ora')); assert.deepEqual(await decode(await snapshot()), final);
    assert.equal(hash(await merged(await snapshot())), report.beforeReopenDigest);
    report.unmaskedOutsideLeaf = await maskCheck(final);
    await p.screenshot({ path: resolve(out, 'ora-layers.png') });
    await panel(false); log('original three layers intact; fresh ORA reopen preserves tree, IDs, clipping, visibility, pixels and composite');
  } else { await openDoc(file('ora')); }
  for (const fmt of ['png','jpg','psd']) {
    await chooseFormat(fmt); await download(/^导出图片/, file(fmt));
  }
  const jpg = await readFile(file('jpg'));
  const jpeg = await p.evaluate(async b64 => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(b64)], { type: 'image/jpeg' }));
    const cv = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = cv.getContext('2d');
    ctx.drawImage(bitmap,0,0); bitmap.close();
    return { width: cv.width, height: cv.height, rgba: new Uint8Array(ctx.getImageData(0,0,cv.width,cv.height).data.buffer).toBase64() };
  }, jpg.toString('base64'));
  const png = await decodePngToBytes(await readFile(file('png'))); assert.deepEqual([png.w,png.h,jpeg.width,jpeg.height], [640,640,640,640]);
  assert.deepEqual(hash(png.data), hash(await merged(await readFile(file('ora')))));
  let totalError = 0, maxError = 0;
  const jpegData = Buffer.from(jpeg.rgba,'base64');
  for(let i=0; i<png.data.length; i++) {
    if (i % 4 === 3) { assert.equal(png.data[i],255); assert.equal(jpegData[i],255); continue; }
    const err = Math.abs(png.data[i]-jpegData[i]); totalError += err; maxError = Math.max(maxError,err);
  }
  for(const offset of [0,639*4,639*640*4,(640*640-1)*4]){
    assert.deepEqual([...png.data.slice(offset,offset+4)],[245,240,223,255]);
    for(let c=0;c<3;c++) assert(Math.abs(jpegData[offset+c]-png.data[offset+c])<=2);
  }
  report.jpeg = { meanAbsoluteRGBError: totalError/(640*640*3), maxChannelError: maxError, corner: [...jpegData.subarray(0,4)] };
  assert(report.jpeg.meanAbsoluteRGBError < 3);
  log('file-menu PNG equals layered composite; JPEG dimensions, opaque background and lossy RGB difference checked');
  report.sha256 = {};
  for(const ext of ['ora','png','jpg','psd']) report.sha256[ext] = hash(await readFile(file(ext)));
  assert.deepEqual(report.errors, []); assert.equal(hash(await readFile(source)), originalHash); report.status='passed';
} catch (err) {
  console.error(err); process.exitCode=1; report.status='failed'; report.failure=String(err.stack).slice(0,2500);
  if (p) await p.screenshot({ path: resolve(out,'last-screen.png') }).catch(()=>{});
} finally {
  await browser?.close(); await writeFile(resolve(out,process.argv.includes('--reexport')?'exports.json':'workflow.json'),JSON.stringify(report,null,2)+'\n');
}
