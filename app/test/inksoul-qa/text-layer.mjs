import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { decodePngToBytes } from '../../src/backend/png-codec.ts';
import { copper, decode, downloadFile, hash, merged, openMaskProject, selectionCoverage, snapshotOra, usePsd } from './mask-project.mjs';

const root = resolve(import.meta.dirname, '../../..');
const out = resolve(process.env.QA_OUT || resolve(root, '.cache/m4-12-replay'));
await mkdir(out, {recursive: true});
const source = resolve(import.meta.dirname, '../fixtures/inksoul/ginkgo-selection-reused.ora');
const sourceBytes = await readFile(source), sourceHash = hash(sourceBytes);
assert.equal(sourceHash, 'f94e96b72edc5e31f2a5a4f0c3f08038cd957c1246c6654b14f95e9754822cf7');
const original = await decode(sourceBytes), base = await merged(sourceBytes);
const {width, height} = original;
const selectionHash = hash(copper(original).mask.map(gray => gray >= 128 ? 255 : 0));
const output = resolve(out, 'ginkgo-caption.ora'), png = resolve(out, 'ginkgo-caption.png');
const psd = resolve(out, 'ginkgo-caption.psd');
const browser = await chromium.launch({channel: 'msedge', headless: true});
const errors = [], checks = [];
let page;
const pass = message => { checks.push(message); console.log('PASS', message); };
const sheet = () => page.getByRole('dialog', {name: '添加文字'});
const field = name => sheet().locator(`[name="${name}"]`);
const insert = () => sheet().getByRole('button', {name: '插入图层'});
const row = name => page.locator('.layer-row').filter({has: page.getByText(name, {exact: true})});
async function openText() {
  await page.locator('#layerAddBtn').click();
  await page.getByRole('menuitem', {name: '添加文字'}).click();
  await sheet().waitFor();
}
const undo = () => page.locator('#undoButton').click();
const redo = () => page.locator('#redoButton').click();
const state = () => page.evaluate(() => ({ tool: window.__wpProbe.tool(), selected: window.__wpProbe.hasSelection(),
  foreground: getComputedStyle(document.querySelector('#activeSwatch')).backgroundColor,
  active: document.querySelector('.layer-row.active')?.dataset.layerId, redo: window.__wpProbe.canRedo(), dirty: window.__wpProbe.session.dirty }));
function expand(layer, w = width, h = height) {
  const full = Buffer.alloc(w * h * 4), {rect, bytes} = layer.pixels;
  for (let y = 0; y < rect.h; y++) {
    full.set(bytes.subarray(4 * y * rect.w, 4 * (y + 1) * rect.w), 4 * ((rect.y + y) * w + rect.x));
  }
  return full;
}
const serif = 'Georgia, "Songti SC", SimSun, "Noto Serif CJK SC", serif';
const sans = '"Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
// Independent full-artwork reference. No cropped surface, bounds calculations or InkSoul text renderer.
async function reference({font, align, color, rows}, w = width, h = height) {
  const b64 = await page.evaluate(({width, height, font, align, color, rows}) => {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    ctx.textAlign = align; ctx.textBaseline = 'top'; ctx.font = font; ctx.fillStyle = color;
    for (const [line, x, y] of rows) ctx.fillText(line, x, y);
    return new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer).toBase64();
  }, {width:w, height:h, font, align, color, rows});
  return Buffer.from(b64, 'base64');
}
async function previewInk() {
  const b64 = await sheet().locator('.caption-ink').evaluate(canvas => new Uint8Array(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.buffer).toBase64());
  return Buffer.from(b64, 'base64');
}
function checkComposite(art, ink) {
  let covered = 0, maxDelta = 0;
  for (let i = 0; i < base.length; i += 4) {
    assert.equal(base[i + 3], 255); assert.equal(art[i + 3], 255);
    const a = ink[i + 3];
    if (a) covered++;
    for (let c = 0; c < 3; c++) {
      const value = Math.round((ink[i + c] * a + base[i + c] * (255 - a)) / 255);
      const delta = Math.abs(value - art[i + c]);
      if (!a) assert.equal(delta, 0);
      maxDelta = Math.max(maxDelta, delta);
    }
  }
  assert(covered > 100 && maxDelta <= 2, `coverage ${covered}, max RGB delta ${maxDelta}`);
  return {covered, uncovered: width * height - covered, maxDelta};
}
try {
  page = await openMaskProject(browser, source, errors);
  await row('铜色').locator('.layer-name').click();
  await row('铜色').locator('.layer-tools-btn').click();
  await page.getByRole('button', {name: /从蒙版载入选区/}).click();
  await page.keyboard.press('b'); await row('阴影').locator('.layer-vis').click(); await undo();
  const priorState = await state(), before = await decode(await snapshotOra(page));
  assert(priorState.selected && priorState.redo); assert.deepEqual(before.nodes, original.nodes);
  assert.equal(hash(await selectionCoverage(page)), selectionHash);
  await openText(); assert(await insert().isDisabled());
  const rgb = priorState.foreground.match(/\d+/g).map(Number);
  assert.equal(await field('color').inputValue(), '#' + rgb.slice(0, 3).map(value => value.toString(16).padStart(2, '0')).join(''));
  await field('text').fill(' \n　'); assert(await insert().isDisabled());
  await field('text').fill('草稿'); await field('size').fill('0'); assert(await insert().isDisabled());
  await field('text').fill('x'); await field('size').fill('24'); await field('y').fill('640'); assert(await insert().isDisabled());
  await field('y').fill('40'); assert(await insert().isEnabled());
  await field('text').focus(); await field('text').dispatchEvent('keydown', {key:'Escape', isComposing:true});
  assert(await sheet().isVisible()); await page.keyboard.press('Escape'); await sheet().waitFor({state:'detached'});
  assert.deepEqual(await state(), priorState); assert.deepEqual(await decode(await snapshotOra(page)), before);
  assert.equal(hash(await selectionCoverage(page)), selectionHash);
  pass('Empty text, invalid size and invisible text are gated; composition Escape keeps the draft, normal Escape preserves selection, painting and redo');

  await page.keyboard.press('Shift+T'); await sheet().waitFor();
  await field('text').fill('银杏\nGinkgo biloba');
  await sheet().getByText('宋体', {exact:true}).click(); await sheet().getByText('居右', {exact:true}).click();
  await field('size').fill('26'); await field('color').fill('#695035');
  const surface = sheet().locator('.caption-ink');
  await surface.click({position: {x: 20, y: 30}}); const box = await surface.boundingBox();
  await page.mouse.move(box.x + box.width * .5, box.y + box.height * .5); await page.mouse.down();
  await page.mouse.move(box.x + box.width * .91, box.y + box.height * .8, {steps: 5}); await page.mouse.up();
  assert(Math.abs(Number(await field('x').inputValue()) - width * .91) < 3);
  assert(Math.abs(Number(await field('y').inputValue()) - height * .8) < 3);
  await field('x').fill('586'); await field('y').fill('507');
  const expected = await reference({font: `26px ${serif}`, align:'right', color:'#695035', rows:[['银杏',586,507],['Ginkgo biloba',586,540]]});
  assert.equal(hash(await previewInk()), hash(expected), 'live preview vs full-size reference');
  await page.screenshot({path:resolve(out, 'text-placement.png')});
  await page.setViewportSize({width:360, height:740});
  await page.screenshot({path:resolve(out, 'text-narrow.png'), animations:'disabled'});
  await page.setViewportSize({width:1330, height:870});
  await insert().click(); await sheet().waitFor({state:'detached'});
  const stamped = await snapshotOra(page), painted = await decode(stamped), layer = painted.nodes.at(-1);
  assert.deepEqual(painted.nodes.slice(0, -1), before.nodes); assert.equal(layer.name, '银杏');
  assert.equal(painted.activeId, layer.id); assert.equal((await state()).tool, 'brush'); assert((await state()).selected);
  assert.equal(hash(expand(layer)), hash(expected), 'cropped new layer vs independently drawn full surface');
  assert.equal((await state()).foreground, priorState.foreground); assert.equal(hash(await selectionCoverage(page)), selectionHash);
  const composite = await merged(stamped), compositeCheck = checkComposite(composite, expected);
  pass('Pointer placement and numeric coordinates agree; Chinese and Latin preview and committed top layer match the independent reference, with all original layers and masks intact');
  await undo(); assert.deepEqual(await decode(await snapshotOra(page)), before); assert.deepEqual(await state(), priorState);
  assert.equal(hash(await selectionCoverage(page)), selectionHash);
  await redo(); assert.deepEqual(await decode(await snapshotOra(page)), painted); assert.equal(hash(await merged(await snapshotOra(page))), hash(composite));
  pass('One undo restores the selected source layer, its pixels and active selection; one redo restores the caption with the same layer ID and pixels');
  await downloadFile(page, '存为本地 .ora 文件', output);
  await downloadFile(page, /^导出图片.*PNG/i, png);
  await usePsd(page); await downloadFile(page, /^导出图片.*PSD/i, psd);
  assert.equal((await readFile(psd)).subarray(0, 4).toString(), '8BPS');
  assert.deepEqual(await decode(await readFile(output)), painted);
  const exported = await decodePngToBytes(await readFile(png));
  assert.equal(exported.w, width); assert.equal(exported.h, height); assert.equal(hash(exported.data), hash(composite));
  await page.context().close(); page = await openMaskProject(browser, output, errors);
  const reopened = await snapshotOra(page); assert.deepEqual(await decode(reopened), painted); assert.equal(hash(await merged(reopened)), hash(composite));
  await row('银杏').locator('.layer-vis').click(); assert.equal(hash(await merged(await snapshotOra(page))), hash(base)); await undo();
  pass('Actual ORA and PNG exports preserved layer tree and composite; a fresh browser session reopened the ORA, and hiding only its caption recovered the source image');

  await page.setViewportSize({width:360, height:740}); await page.keyboard.press('Shift+T'); await sheet().waitFor();
  await field('text').fill('Áy\n\n秋<枝>&'); await field('size').fill('31'); await field('color').fill('#316052');
  await sheet().getByText('居中', {exact:true}).click(); await field('bold').check();
  await field('x').fill('9'); await field('y').fill('553');
  const edge = await reference({font:`bold 31px ${sans}`, align:'center', color:'#316052', rows:[['Áy',9,553],['秋<枝>&',9,631]]});
  assert.equal(hash(await previewInk()), hash(edge));
  const boxOK = await sheet().evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1; });
  assert(boxOK);
  const actionBox = await insert().boundingBox(), dialogBox = await sheet().boundingBox();
  assert(actionBox.y >= dialogBox.y && actionBox.y + actionBox.height <= dialogBox.y + dialogBox.height, 'submit is visible without scrolling');
  await insert().click();
  const clipped = (await decode(await snapshotOra(page))).nodes.at(-1); assert.equal(hash(expand(clipped)), hash(edge));
  assert(Array.from({length:height}, (_, y) => edge[(y * width) * 4 + 3]).some(a => a));
  assert(edge.subarray((height - 1) * width * 4).some((v, i) => i % 4 === 3 && v));
  pass('360px-wide dialog supports insertion; centered bold text, an empty line, accents and two clipped edges match the independent full-canvas reference');
  // A file switch can also come from the host while a modal draft is open. Drive the
  // normal session replacement and its unsaved-changes confirmation here.
  await page.keyboard.press('Shift+T'); await sheet().waitFor();
  await field('text').fill('换画测试'); await field('x').fill('420'); await field('y').fill('405');
  await field('size').fill('34'); await field('color').fill('#315445');
  await page.evaluate(() => { window.replacementDone = window.__wpProbe.session.newTransientDoc({w: 1537, h: 313}); });
  await page.getByRole('button', {name:'丢弃修改', exact:true}).click();
  assert(await page.evaluate(() => window.replacementDone));
  await insert().click(); assert(await sheet().isVisible()); assert.equal(await field('text').inputValue(), '换画测试');
  assert.equal(await field('y').getAttribute('max'), '313'); assert.equal(await field('y').inputValue(), '313');
  assert.match(await sheet().getByRole('status').innerText(), /预览已更新/);
  const empty = await decode(await snapshotOra(page)); assert.equal(empty.nodes.length, 1); assert.equal(empty.nodes[0].pixels, null);
  assert.equal(await sheet().locator('.caption-ink').evaluate(canvas => canvas.width), 1024);
  await field('x').fill('1300'); await field('y').fill('39');
  const wideReference = await reference({font:`34px ${sans}`, align:'left', color:'#315445', rows:[['换画测试',1300,39]]}, 1537, 313);
  await insert().click(); const wide = await decode(await snapshotOra(page));
  assert.equal(wide.width, 1537); assert.equal(wide.height, 313); assert.equal(wide.nodes.length, 2);
  assert.equal(hash(expand(wide.nodes[1], 1537, 313)), hash(wideReference));
  pass('Changing artwork during a draft refreshes the preview and keeps the text; only a second confirmation writes to the new 1537 × 313 artwork, at full resolution');
  assert.equal(hash(await readFile(source)), sourceHash); assert.deepEqual(errors, []);
  const build = (await (await page.request.get(new URL('/dist/build-meta.json', page.url()).href)).json()).payloadHash;
  await writeFile(resolve(out, 'workflow.json'), JSON.stringify({build, browser:browser.version(), width, height, sourceSha256:sourceHash,
    oraSha256:hash(await readFile(output)), pngSha256:hash(await readFile(png)), psdSha256:hash(await readFile(psd)), textRgbaSha256:hash(expected),
    caption:{text:'银杏\nGinkgo biloba', size:26, x:586, y:507, align:'right', color:'#695035'},
    compositeRgbaSha256:hash(composite), originalSelectionSha256:selectionHash, ...compositeCheck, checks, errors}, null, 2) + '\n');
} finally { await browser.close(); }
