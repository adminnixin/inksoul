import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { decodePngToBytes } from '../../src/backend/png-codec.ts';
import { copper, decode, downloadFile, hash, merged, openMaskProject, selectionCoverage, snapshotOra, usePsd } from './mask-project.mjs';

const root = resolve(import.meta.dirname, '../../..');
const source = resolve(import.meta.dirname, '../fixtures/inksoul/ginkgo-caption.ora');
const out = resolve(process.env.QA_OUT || resolve(root, '.cache/m4-13-replay'));
await mkdir(out, { recursive: true });
const sourceBytes = await readFile(source), sourceHash = hash(sourceBytes);
assert.equal(sourceHash, 'a9dbf111588fe25a29a3baa883f05c32a3a87596f94d4712d5764baa6bde758d');
const original = await decode(sourceBytes), fixtureComposite = await merged(sourceBytes);
const selection = copper(original).mask.map(value => value >= 128 ? 255 : 0);
const finalParams = { black:42, gamma:0.78, white:238 };
const ora = resolve(out, 'ginkgo-levels.ora'), png = resolve(out, 'ginkgo-levels.png'), psd = resolve(out, 'ginkgo-levels.psd');

function summarize(doc) {
  const visit = node => node.children ? { ...node, children:node.children.map(visit) } : { ...node,
    mask:node.mask && hash(node.mask), pixels:node.pixels && { rect:node.pixels.rect, rgba:hash(node.pixels.bytes) } };
  return { ...doc, nodes:doc.nodes.map(visit) };
}
function reference(before, mask, { black, gamma, white }) {
  const result = structuredClone(before), { rect, bytes } = copper(result).pixels;
  const bins = Array(256).fill(0);
  let covered = 0, changed = 0;
  for (let pixel = 0; pixel < rect.w * rect.h; pixel++) {
    const offset = pixel * 4, column = rect.x + pixel % rect.w, row = rect.y + Math.floor(pixel / rect.w);
    if ((mask && !mask[row * before.width + column]) || !bytes[offset + 3]) continue;
    covered++;
    bins[Math.floor((2126 * bytes[offset] + 7152 * bytes[offset+1] + 722 * bytes[offset+2] + 5000) / 10000)]++;
    let different = false;
    for (let channel = 0; channel < 3; channel++) {
      const input = bytes[offset + channel];
      const value = input <= black ? 0 : input >= white ? 255 : Math.floor(0.5 + 255 * Math.pow((input-black)/(white-black), 1/gamma));
      if (input !== value) different = true;
      bytes[offset + channel] = value;
    }
    if (different) changed++;
  }
  return { result, bins, covered, changed };
}
function difference(first, second, allowed = null) {
  assert.equal(first.length, second.length);
  let pixels = 0, maxChannel = 0;
  for (let offset = 0; offset < first.length; offset += 4) {
    let delta = 0;
    for (let channel = 0; channel < 4; channel++) delta = Math.max(delta, Math.abs(first[offset + channel] - second[offset + channel]));
    if (!delta) continue;
    if (allowed) assert(allowed[offset / 4], `pixel ${offset / 4} changed outside selection`);
    pixels++; maxChannel = Math.max(delta, maxChannel);
  }
  return { pixels, maxChannel };
}

const browser = await chromium.launch({ channel:'msedge', headless:true });
const errors = [], checks = [];
const pass = message => { checks.push(message); console.log('PASS', message); };
let page;
const row = name => page.locator('.layer-row').filter({has:page.getByText(name, {exact:true})});
const button = id => page.locator(`#${id}`);
const field = name => page.getByRole('spinbutton', {name, exact:true});
const rail = name => page.getByRole('slider', {name, exact:true});
const frame = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
const redoAvailable = () => page.evaluate(() => window.__wpProbe.canRedo());
const snapshot = async () => summarize(await decode(await snapshotOra(page)));
async function openFilter(name = '色阶') {
  await button('topAdjustBtn').click(); await page.getByRole('menuitem', {name, exact:true}).click();
}
async function loadSelection() {
  await row('铜色').locator('.layer-tools-btn').click();
  await page.getByRole('button', {name:/从蒙版载入选区/}).click();
}
async function display() {
  await frame();
  const bytes = await button('boardGL').screenshot({style:'body *:not(:has(#boardGL)):not(#boardGL) { visibility: hidden !important; }'});
  return (await decodePngToBytes(bytes)).data;
}
async function checkChart(expected, scope, log = false) {
  const figure = page.locator('.levels-chart');
  assert((await figure.locator('figcaption').innerText()).includes(`${scope} · ${expected.covered.toLocaleString('zh-CN')} 像素`));
  assert.equal(await figure.getByRole('button', {name:'对数'}).getAttribute('aria-pressed'), String(log));
  const wrong = await figure.locator('path').evaluate((path, { bins, log }) => {
    const scale = count => log ? Math.log(count + 1) : count;
    const peak = scale(Math.max(1, ...bins)), mismatches = [];
    for (const [tone, count] of bins.entries()) {
      const top = 62 * scale(count) / peak;
      for (const height of [0.02,0.3,1,3,7,14,30,48,61.9]) {
        if (Math.abs(top - height) > 0.015 && path.isPointInFill(new DOMPoint(tone + 0.5, 64 - height)) !== (top > height)) mismatches.push([tone,height]);
      }
    }
    return mismatches;
  }, { bins:expected.bins, log });
  assert.deepEqual(wrong, []);
}

try {
  page = await openMaskProject(browser, source, errors);
  await row('铜色').locator('.layer-name').click();
  const initial = await snapshotOra(page);
  const before = await decode(initial), base = summarize(before);
  assert.deepEqual(base.nodes, summarize(original).nodes);
  // The archived preview was composited on a different GPU. SwiftShader can
  // round a channel differently before any edits. Check that separately, then
  // require exact outside-selection and undo bytes on the current renderer.
  const baseComposite = await merged(initial);
  const fixtureVsRenderer = difference(fixtureComposite, baseComposite);
  assert(fixtureVsRenderer.maxChannel <= 1, 'Initial composite differs from the fixture by more than one channel level');
  console.log('Initial composite vs archived preview', fixtureVsRenderer);
  const whole = reference(before, null, finalParams), chosen = reference(before, selection, finalParams);
  assert(chosen.changed > 0 && whole.changed > chosen.changed);

  await openFilter('色相 / 饱和度 / 亮度');
  await rail('亮度').evaluate(slider => {
    slider.dispatchEvent(new KeyboardEvent('keydown', {key:'End', bubbles:true})); document.querySelector('#adjustApply').click();
  });
  assert.notEqual(hash(copper(await decode(await snapshotOra(page))).pixels.bytes), hash(copper(before).pixels.bytes));
  await button('undoButton').click(); assert.deepEqual(await snapshot(), base);
  pass('The existing HSB filter keeps its final slider event when Apply is clicked in the same event loop turn');

  await openFilter(); await checkChart(whole, '整层');
  await field('黑场').fill('42'); await field('中间调').fill('0.78'); await field('白场').fill('238');
  await button('adjustApply').click(); assert.deepEqual(await snapshot(), summarize(whole.result));
  await button('undoButton').click(); assert.deepEqual(await snapshot(), base);
  pass('Whole-layer histogram matches the nontransparent source distribution; committed RGB, alpha and every other layer match the independent reference');

  await loadSelection(); assert.equal(hash(await selectionCoverage(page)), hash(selection));
  await row('银杏').locator('.layer-vis').click(); await button('undoButton').click(); assert(await redoAvailable());
  const sourceDisplay = await display();
  await openFilter(); await checkChart(chosen, '选区');
  await field('黑场').fill('73'); await rail('白场').press('Home'); assert.equal(await field('白场').inputValue(), '74');
  await field('黑场').fill('250'); await field('黑场').press('Tab'); assert.equal(await field('黑场').inputValue(), '73');
  await button('adjustReset').click(); assert.equal(await field('白场').inputValue(), '255'); assert.equal(await field('黑场').inputValue(), '0');
  assert.equal(await field('中间调').inputValue(), '1.00');
  await field('中间调').fill('0.4'); await button('adjustCancel').click();
  assert.deepEqual(await snapshot(), base); assert(await redoAvailable());
  await openFilter(); await button('adjustApply').click(); assert(await redoAvailable()); assert.deepEqual(await snapshot(), base);
  pass('Black and white points cannot cross; Reset, Cancel and an identity Apply preserve the artwork and existing redo');

  await openFilter(); const neutral = difference(sourceDisplay, await display()); assert(neutral.maxChannel <= 1);
  await field('黑场').fill('42'); await field('白场').fill('238'); await field('中间调').fill('0.78'); await field('中间调').press('Tab');
  await checkChart(chosen, '选区'); const linearDisplay = await display();
  await page.locator('.levels-chart').getByRole('button', {name:'对数'}).click(); await checkChart(chosen, '选区', true);
  const previewDisplay = await display(); assert.equal(hash(previewDisplay), hash(linearDisplay));
  pass('Linear and logarithmic charts match all 256 independently counted bins; switching scale does not change the painted preview');
  assert(difference(sourceDisplay, previewDisplay).maxChannel > 10);
  await page.mouse.move(2, 2); await page.screenshot({path:resolve(out, 'levels-panel.png')});
  await field('中间调').fill('1.8'); await frame();
  await field('中间调').evaluate(input => {
    input.value = '0.78'; input.dispatchEvent(new Event('input', {bubbles:true})); document.querySelector('#adjustApply').click();
  });
  const screenDelta = difference(previewDisplay, await display()); assert(screenDelta.maxChannel <= 1, `display delta ${screenDelta.maxChannel}`);
  const adjustedOra = await snapshotOra(page), adjusted = summarize(await decode(adjustedOra)), composite = await merged(adjustedOra);
  assert.deepEqual(adjusted, summarize(chosen.result));
  const compositeDelta = difference(baseComposite, composite, selection); assert(compositeDelta.pixels > 1000);
  assert.equal(hash(await selectionCoverage(page)), hash(selection));
  await button('undoButton').click(); const undone = await snapshotOra(page);
  assert.deepEqual(summarize(await decode(undone)), base); assert.equal(hash(await merged(undone)), hash(baseComposite));
  assert.equal(hash(await selectionCoverage(page)), hash(selection));
  await button('redoButton').click(); assert.deepEqual(await snapshot(), adjusted);
  pass('Masked copper preview matches the committed display within one channel level; one undo and one redo restore the exact document pixels, masks, clipping and selection');

  await downloadFile(page, '存为本地 .ora 文件', ora); await downloadFile(page, /^导出图片.*PNG/i, png);
  await usePsd(page); await downloadFile(page, /^导出图片.*PSD/i, psd);
  const saved = await readFile(ora); assert.deepEqual(summarize(await decode(saved)), adjusted); assert.equal(hash(await merged(saved)), hash(composite));
  const exported = await decodePngToBytes(await readFile(png)); assert.equal(exported.w, before.width); assert.equal(exported.h, before.height);
  assert.equal(hash(exported.data), hash(composite)); assert.equal((await readFile(psd)).subarray(0,4).toString(), '8BPS');
  await page.context().close(); page = await openMaskProject(browser, ora, errors); assert.deepEqual(await snapshot(), adjusted);
  assert.equal(hash(await merged(await snapshotOra(page))), hash(composite)); assert(!await page.evaluate(() => window.__wpProbe.hasSelection()));
  pass('Real PNG and ORA downloads preserve the composite. Opening the saved ORA in a fresh browser context preserves the full layer tree and both masks');

  await loadSelection(); await page.keyboard.press('l'); await button('lassoRow1InvertBtn').click(); await page.keyboard.press('b');
  await row('银杏').locator('.layer-name').click(); await row('阴影').locator('.layer-vis').click(); await button('undoButton').click();
  const noOverlapBefore = await snapshot(); assert(await redoAvailable());
  await openFilter(); await checkChart({ covered:0, bins:Array(256).fill(0) }, '选区');
  assert.match(await button('adjustParamsBody').innerText(), /没有本层的非透明像素/); await button('adjustApply').click();
  assert.deepEqual(await snapshot(), noOverlapBefore); assert(await redoAvailable());
  pass('A selection missing the title layer reports zero samples, retains its pixels and leaves redo available');

  await page.keyboard.press('Escape'); await page.setViewportSize({width:360,height:740}); await page.keyboard.press('0');
  if (await button('layersPanelClose').isVisible()) await button('layersPanelClose').click();
  await openFilter(); await field('中间调').fill('1.17'); await field('中间调').press('Tab');
  const panelBox = await button('adjustPanel').boundingBox(), applyBox = await button('adjustApply').boundingBox();
  assert(panelBox.x >= 0 && panelBox.x + panelBox.width <= 360 && panelBox.y >= 0 && applyBox.y + applyBox.height <= 740);
  assert(await button('adjustParamsBody').evaluate(body => body.scrollWidth <= body.clientWidth + 1));
  await page.screenshot({path:resolve(out, 'levels-narrow.png')}); await button('adjustCancel').click(); assert.deepEqual(await snapshot(), noOverlapBefore);
  pass('The 360px-wide panel fits the viewport and accepts exact numeric input without horizontal scrolling');
  assert.deepEqual(errors, []); assert.equal(hash(await readFile(source)), sourceHash);
  const build = (await (await page.request.get(new URL('/dist/build-meta.json', page.url()).href)).json()).payloadHash;
  await writeFile(resolve(out, 'workflow.json'), JSON.stringify({ browser:browser.version(), build, sourceSha256:sourceHash, fixtureVsRenderer,
    width:before.width, height:before.height, target:copper(before).name, targetBounds:copper(before).pixels.rect, params:finalParams,
    wholeLayerNontransparent:whole.covered, selectedNontransparent:chosen.covered, selectedTotal:selection.reduce((sum,value) => sum + Number(!!value),0),
    changedLayerPixels:chosen.changed, changedCompositePixels:compositeDelta.pixels, selectionSha256:hash(selection), neutralDisplay:neutral, previewVsCommit:screenDelta,
    oraSha256:hash(saved), pngSha256:hash(await readFile(png)), psdSha256:hash(await readFile(psd)), compositeRgbaSha256:hash(composite), checks, errors }, null, 2) + '\n');
} catch (error) { await page?.screenshot({path:resolve(out, 'failure.png')}).catch(() => {}); throw error; }
finally { await browser.close(); }
