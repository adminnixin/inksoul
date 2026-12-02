import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { hash, decode, preview, merged, copper, openMaskProject, snapshotOra, downloadFile } from './mask-project.mjs';

const root = resolve(import.meta.dirname, '../../..');
const cases = {
  move: {stage:'m4-4', input:'m4-3/ginkgo-selection.ora', basename:'ginkgo-moved', oldBuild:'7cb3144f9e19', sha:'359303850c27ada848f2b98ee6ee2bf8257464fcfa2d2568b11f1d8e8e464b8f'},
  '--rotate90': {button:'#lassoRotate90Btn', stage:'m4-5', input:'m4-4/ginkgo-moved.ora', basename:'ginkgo-rotated', oldBuild:'6afafc70d383', sha:'7dc1cc08e8905dcf16e883d320d11b085c77cbd4d478023f70193deeb59bf886'},
  '--flip-horizontal': {button:'#lassoFlipHBtn', stage:'m4-6', input:'m4-5/ginkgo-rotated.ora', basename:'ginkgo-flipped', oldBuild:'e3777d1a92b6', sha:'ce9cc876081c04867fae81eba8277d56b2b8b320d25b2b20bf560b47431cb9d7'},
  '--flip-vertical': {button:'#lassoFlipVBtn', stage:'m4-7', input:'m4-6/ginkgo-flipped.ora', basename:'ginkgo-flipped-vertical', sha:'72dbddb9158cba78441d999525ea762419a0b7a22ff3cab9ec6ede9edb1e9d30'},
  '--rotate90-cw': {button:'#lassoRotate90CWBtn', stage:'m4-8', input:'m4-7/ginkgo-flipped-vertical.ora', basename:'ginkgo-rotated-cw', sha:'417fe4761949c12b10fe8947a39784c0efec64bfa9e5b5c7119c42f9de7ecf55'},
  '--rotate180': {button:'#lassoRotate180Btn', stage:'m4-9', input:'m4-8/ginkgo-rotated-cw.ora', basename:'ginkgo-rotated-180', sha:'450f524bcd87ad5e27e8164a794f701f97c3f16751df4641e71e640a3916c891'},
};
const flags = process.argv.slice(2).filter(arg => arg !== '--check-old-build');
assert(flags.length <= 1 && (!flags.length || Object.hasOwn(cases, flags[0])), 'choose one known transform per replay');
const operation = flags[0] ?? 'move';
const {stage,input,basename,oldBuild,sha,button} = cases[operation];
const horizontal = operation === '--flip-horizontal', vertical = operation === '--flip-vertical', clockwise = operation === '--rotate90-cw';
const halfTurn = operation === '--rotate180';
const flip = horizontal || vertical, rotate = clockwise || halfTurn || operation === '--rotate90';
assert(oldBuild || !process.argv.includes('--check-old-build'), 'no old-build baseline for this command');
const source = resolve(root, 'artifacts', input);
const out = resolve(process.env.QA_OUT || resolve(root, '.cache', stage + '-replay'));
await mkdir(out, { recursive: true });
const original = await readFile(source), sourceSha256 = hash(original);
assert.equal(sourceSha256, sha);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];
let page;
const click = selector => page.locator(selector).click();
const baseline = process.argv.includes('--check-old-build');
const settleFrame = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
async function lift() {
  if (await page.locator('#layersList').isVisible()) await click('#layersButton');
  await page.keyboard.press('l'); await click('#lassoTransformBtn'); await settleFrame();
}
async function translate(dx, dy) {
  const box = await page.locator('#board').boundingBox();
  const scale = Math.min((box.width - 48) / 640, (box.height - 48) / 640);
  const startX = Math.round(box.x + box.width / 2 + (175 - 320) * scale);
  const startY = Math.round(box.y + box.height / 2 + (255 - 320) * scale);
  await page.mouse.move(startX, startY); await page.mouse.down();
  await page.mouse.move(startX + Math.round(dx * scale), startY + Math.round(dy * scale), { steps: 12 });
  await page.mouse.up(); await page.mouse.move(3, 3); await settleFrame();
}
function differences(left, right) {
  assert.equal(left.length, right.length);
  return left.reduce((count, value, index) => count + Number(value !== right[index]), 0);
}
function differentPixels(left, right) {
  assert.equal(left.length, right.length);
  let changed = 0;
  for (let offset = 0; offset < left.length; offset += 4) {
    if (left[offset] !== right[offset] || left[offset+1] !== right[offset+1] || left[offset+2] !== right[offset+2] || left[offset+3] !== right[offset+3]) changed++;
  }
  return changed;
}
const metadata = data => JSON.parse(JSON.stringify(data, (_, value) => ArrayBuffer.isView(value) ? {length:value.byteLength, sha256:hash(value)} : value));
async function verifyMove() {
  page = await openMaskProject(browser, source, errors);
  const row = page.locator('.layer-row').filter({has: page.getByText('铜色', {exact: true})});
  if (!(await row.getAttribute('class')).split(' ').includes('active')) await row.locator('.layer-name').click();
  const opened = await snapshotOra(page), before = await decode(opened), beforePixels = await merged(original);
  assert.equal(hash(await merged(opened)), hash(beforePixels), 'initial composition matches original ORA');
  assert.deepEqual(metadata(before.nodes), metadata((await decode(original)).nodes));
  assert(!await page.evaluate(() => window.__wpProbe.hasSelection()));
  const dx = 48, dy = 27;
  await lift();
  const crop = rotate || flip ? {x: 405, y: 250, width: 315, height: 235} : {x: 390, y: 260, width: 365, height: 270};
  let initialPreview;
  if (flip || clockwise || halfTurn) { await page.mouse.move(3,3); await settleFrame(); initialPreview = await page.screenshot({clip:crop}); }
  if (button) { await click(button); await page.mouse.move(3,3); await settleFrame(); }
  else await translate(dx, dy);
  const floating = await page.screenshot({clip:crop});
  if (initialPreview) assert(!floating.equals(initialPreview), 'the checked area must visibly change after transforming');
  await click('#lassoCommitBtn');
  const moved = await snapshotOra(page), after = await decode(moved), movedPixels = await merged(moved);
  const expected = structuredClone(before), target = copper(expected), oldMask = copper(before).mask;
  const rect = copper(before).pixels.rect;
  if (rotate || flip) {
    const dest = flip || halfTurn ? {...rect} : {x:Math.round(rect.x + (rect.w - rect.h) / 2), y:Math.round(rect.y + (rect.h - rect.w) / 2), w:rect.h, h:rect.w};
    target.pixels.rect = dest;
    const src = copper(before).pixels.bytes;
    for (let row = 0; row < rect.h; row++) for (let col = 0; col < rect.w; col++) {
      const offset = (row * rect.w + col) * 4;
      let destIndex;
      if (vertical) destIndex = (rect.h - 1 - row) * dest.w + col;
      else if (horizontal) destIndex = row * dest.w + rect.w - 1 - col;
      else if (halfTurn) destIndex = rect.w * rect.h - 1 - (row * rect.w + col);
      else if (clockwise) destIndex = col * dest.w + rect.h - 1 - row;
      else destIndex = (rect.w - 1 - col) * dest.w + row;
      target.pixels.bytes.set(src.subarray(offset, offset + 4), destIndex * 4);
    }
  } else { target.pixels.rect.x += dx; target.pixels.rect.y += dy; }
  target.mask = Uint8Array.from(oldMask, (_, index) => {
    const destX = index % before.width, destY = Math.floor(index / before.width);
    let col = destX - dx, row = destY - dy;
    if (vertical) { col = destX; row = 2 * rect.y + rect.h - 1 - destY; }
    else if (horizontal) { col = 2 * rect.x + rect.w - 1 - destX; row = destY; }
    else if (halfTurn) { col = 2 * rect.x + rect.w - 1 - destX; row = 2 * rect.y + rect.h - 1 - destY; }
    else if (clockwise) { col = rect.x + destY - target.pixels.rect.y; row = rect.y + rect.h - 1 - (destX - target.pixels.rect.x); }
    else if (rotate) { col = rect.x + rect.w - 1 - (destY - target.pixels.rect.y); row = rect.y + destX - target.pixels.rect.x; }
    return col >= 0 && col < before.width && row >= 0 && row < before.height ? oldMask[row * before.width + col] : 255;
  });
  const mismatch = differences(copper(after).mask, target.mask);
  const mismatchedCopperPixels = differentPixels(copper(after).pixels.bytes, target.pixels.bytes);
  assert.equal(mismatchedCopperPixels, 0); assert.deepEqual(copper(after).pixels.rect, target.pixels.rect);
  const build = (await (await page.request.get(new URL('/dist/build-meta.json', page.url()).href)).json()).payloadHash;
  const transform = vertical ? {flip:'vertical', axisY:rect.y+rect.h/2} : horizontal ? {flip:'horizontal', axisX:rect.x+rect.w/2} : rotate ? {[halfTurn ? 'angleDegrees' : clockwise ? 'angleCW' : 'angleCCW']:halfTurn ? 180 : 90, sourceCenter:[rect.x+rect.w/2, rect.y+rect.h/2]} : {dx,dy};
  const report = {build, browser:browser.version(), sourceSha256, ...transform, beforeRect:rect, afterRect:copper(after).pixels.rect,
    maskStayedPut: hash(copper(after).mask) === hash(oldMask), mismatchedMaskBytes:mismatch, mismatchedCopperPixels,
    beforeMaskSha256:hash(oldMask), expectedMaskSha256:hash(target.mask), afterMaskSha256:hash(copper(after).mask)};
  if (baseline) {
    assert.equal(build, oldBuild); assert(report.maskStayedPut && mismatch > 0);
    await writeFile(resolve(out, 'baseline.json'), JSON.stringify(report,null,2)+'\n');
    console.log(report); return;
  }
  assert.equal(mismatch, 0); assert.deepEqual(metadata(after), metadata(expected));
  for (let step = 0; step < 3; step++) await click('#undoButton');
  const undone = await snapshotOra(page);
  const undoMismatchPixels = differentPixels(await merged(undone), beforePixels);
  if (undoMismatchPixels) {
    await writeFile(resolve(out,'undo-diagnostic.png'),await preview(undone));
    await writeFile(resolve(out,'moved-diagnostic.png'),await preview(moved));
  }
  const undoneDoc = await decode(undone), undoMismatchMaskBytes = differences(copper(undoneDoc).mask, oldMask);
  assert.deepEqual(metadata(undoneDoc), metadata(before)); assert.equal(undoMismatchPixels, 0); assert.equal(undoMismatchMaskBytes, 0);
  if (vertical || clockwise || halfTurn) {
    const restoredFile = resolve(out, 'ginkgo-restored.ora');
    await downloadFile(page, '存为本地 .ora 文件', restoredFile);
    const restoredPage = await openMaskProject(browser, restoredFile, errors);
    const restored = await snapshotOra(restoredPage), restoredDoc = await decode(restored);
    const restoredReopen = {
      mismatchedCopperPixels:differentPixels(copper(restoredDoc).pixels.bytes, copper(before).pixels.bytes),
      mismatchedMaskBytes:differences(copper(restoredDoc).mask, oldMask),
      mismatchedCompositePixels:differentPixels(await merged(restored), beforePixels),
    };
    assert.deepEqual(metadata(restoredDoc), metadata(before)); assert(Object.values(restoredReopen).every(value => value === 0));
    await restoredPage.context().close();
    Object.assign(report, {restoredReopen, restoredOraSha256:hash(await readFile(restoredFile)), changedMaskBytes:differences(target.mask, oldMask)});
    assert(report.changedMaskBytes > 0);
    if (vertical || halfTurn) { report.changedCopperPixels = differentPixels(target.pixels.bytes,copper(before).pixels.bytes); assert(report.changedCopperPixels > 0); }
    if (clockwise || halfTurn) { assert.equal(report.restoredOraSha256, sourceSha256); report.checkedCopperPixels = rect.w * rect.h; report.checkedMaskBytes = target.mask.length; }
  }
  for (let step = 0; step < 3; step++) await click('#redoButton');
  const redone = await snapshotOra(page), redoneDoc = await decode(redone);
  const redoMismatchMaskBytes = differences(copper(redoneDoc).mask, target.mask), redoMismatchPixels = differentPixels(await merged(redone), movedPixels);
  assert.deepEqual(metadata(redoneDoc), metadata(after)); assert.equal(redoMismatchPixels, 0); assert.equal(redoMismatchMaskBytes, 0);
  const file = resolve(out, basename + '.ora');
  await downloadFile(page, '存为本地 .ora 文件', file);
  const saved = await readFile(file); assert.deepEqual(metadata(await decode(saved)), metadata(after)); assert.equal(hash(await merged(saved)), hash(movedPixels));
  await page.context().close(); page = await openMaskProject(browser, file, errors);
  const reopened = await snapshotOra(page), reopenedDoc = await decode(reopened);
  const reopenMismatchMaskBytes = differences(copper(reopenedDoc).mask, target.mask);
  assert.deepEqual(metadata(reopenedDoc), metadata(after)); assert.equal(reopenMismatchMaskBytes, 0);
  const reopenMismatchPixels = differentPixels(await merged(reopened), movedPixels); assert.equal(reopenMismatchPixels, 0);
  assert.notEqual(hash(beforePixels),hash(movedPixels));
  await page.screenshot({path:resolve(out,'reopened.png')});
  await lift(); await page.mouse.move(3,3); await settleFrame();
  assert.equal(hash(await page.screenshot({clip:crop})), hash(floating), 'transform preview must match lifting the saved result');
  assert.deepEqual(errors, []); assert.equal(hash(await readFile(source)),sourceSha256);
  await writeFile(resolve(out,basename + '.png'), await preview(reopened));
  Object.assign(report, {undoSteps:3, redoSteps:3, undoMismatchPixels, undoMismatchMaskBytes, redoMismatchPixels, redoMismatchMaskBytes, reopenMismatchPixels, reopenMismatchMaskBytes, changedCompositePixels:differentPixels(movedPixels, beforePixels), undoCompositeSha256:hash(await merged(undone)), beforeCompositeSha256:hash(beforePixels),
    movedCompositeSha256:hash(movedPixels), reopenedCompositeSha256:hash(await merged(reopened)), reopenedMaskSha256:hash(copper(reopenedDoc).mask),
    rawCopperSha256:hash(target.pixels.bytes), savedOraSha256:hash(saved), previewCropCompared:true, errors});
  await writeFile(resolve(out,'workflow.json'), JSON.stringify(report,null,2)+'\n'); console.log(report);
}
try { await verifyMove(); } finally { await browser.close(); }
