import assert from 'node:assert/strict';
import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { encodePngFromBytes } from '../../src/backend/png-codec.ts';
import { FORMAT } from '../../src/backend/format/migrate.ts';
import { openRack } from './brush-library-workflow.mjs';
import { blankPaper, brushTiles, boardCoords, leafPixels, paint, readTrialPixels, trialCoords, width, height } from './graphite-replay.mjs';

const twists = [0, 45, 90, 359];
const centerX = i => 40 + 80 * i;

function measurements(rgba) {
  const alpha = (x, y) => rgba[(y * width + x) * 4 + 3] / 255;
  const angles = twists.map((roll, i) => {
    let mass = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (let x = centerX(i) - 23; x < centerX(i) + 24; x++) for (let y = 0; y < 51; y++) {
      const a = alpha(x, y);
      mass += a; sx += a * x; sy += a * y; xx += a * x * x; yy += a * y * y; xy += a * x * y;
    }
    assert(mass > 20);
    const angle = Math.atan2(2 * (xy - sx * sy / mass), xx - yy - (sx * sx - sy * sy) / mass) * 90 / Math.PI;
    const axialError = Math.abs((angle - roll + 810) % 180 - 90);
    assert(axialError < 3, JSON.stringify({ roll, angle }));
    return +angle.toFixed(2);
  });
  const thickness = (row, x0) => {
    let total = 0;
    for (let x = x0; x < x0 + 12; x++) for (let y = row - 20; y <= row + 20; y++) total += alpha(x, y);
    return +(total / 12).toFixed(2);
  };
  const fixed = [thickness(73, 42), thickness(73, 265)];
  const turning = [thickness(116, 42), thickness(116, 265)];
  assert(Math.abs(fixed[1] - fixed[0]) < 1, JSON.stringify(fixed));
  assert(turning[1] > turning[0] * 3 && turning[0] > 1, JSON.stringify(turning));
  return { angles, fixed, turning };
}

async function send(cdp, type, point, twist, down, timestamp) {
  await cdp.send('Input.dispatchMouseEvent', { type, ...point, pointerType: 'pen', twist, force: down ? 0.72 : 0,
    button: type === 'mouseMoved' ? 'none' : 'left', buttons: down ? 1 : 0, timestamp });
}

async function marks(cdp, pos, beforeLast) {
  for (const [i, twist] of twists.entries()) {
    const spot = pos(centerX(i), 26);
    await send(cdp, 'mousePressed', spot, twist, true); await send(cdp, 'mouseReleased', spot, twist, false);
  }
  for (const row of [73, 116]) {
    if (row === 116 && beforeLast) await beforeLast();
    const t0 = Date.now() / 1000 - 0.56;
    await send(cdp, 'mousePressed', pos(25, row), 0, true, t0);
    for (let i = 1; i <= 60; i++) {
      // Hold both endpoint orientations for the width samples, turn through the middle.
      const t = i / 60, twist = row === 73 ? 0 : Math.round(90 * Math.min(1, Math.max(0, 3 * t - 1)));
      await send(cdp, 'mouseMoved', pos(25 + t * 270, row), twist, true, t0 + i * 0.009);
    }
    await send(cdp, 'mouseReleased', pos(295, row), row === 73 ? 0 : 90, false, t0 + 0.55);
  }
}

async function checkCoalesced(page, cdp, pos, snapshot, blank) {
  const board = page.locator('#board');
  await board.evaluate(el => el.addEventListener('pointerdown', e => { el.dataset.rollId = String(e.pointerId); }, { once: true }));
  await send(cdp, 'mousePressed', pos(25, 72), 0, true);
  const points = Array.from({ length: 60 }, (_, i) => ({ ...pos(25 + 4.5 * (i + 1), 72), twist: i < 32 ? 0 : 90 }));
  await board.evaluate((el, points) => {
    const source = { pointerId: Number(el.dataset.rollId), pointerType: 'pen', isPrimary: true, bubbles: true, buttons: 1, pressure: 0.72 };
    const start = performance.now();
    const samples = points.map(({ x, y, twist }, i) => {
      const event = new PointerEvent('pointermove', { ...source, clientX: x, clientY: y, twist });
      Object.defineProperty(event, 'timeStamp', { value: start + i * 9 });
      return event;
    });
    const move = samples.at(-1);
    Object.defineProperty(move, 'getCoalescedEvents', { value: () => samples });
    el.dispatchEvent(move);
  }, points);
  await send(cdp, 'mouseReleased', pos(295, 72), 90, false); await paint(page);
  const ink = leafPixels(await snapshot());
  const at = x => {
    let w = 0;
    for (let y = 45; y < 100; y++) w += ink[(y * width + x) * 4 + 3] / 255;
    return w;
  };
  const early = at(97), late = at(262);
  assert(early > 1 && early < 6 && late > 17, JSON.stringify({ early, late }));
  await page.locator('#undoButton').click(); assert.deepEqual(await snapshot(), blank);

  await board.evaluate(el => el.addEventListener('pointerdown', e => { el.dataset.rollId = String(e.pointerId); }, { once: true }));
  await send(cdp, 'mousePressed', pos(45, 92), 0, true);
  await send(cdp, 'mouseMoved', pos(195, 92), 90, true);
  await board.evaluate(el => el.dispatchEvent(new PointerEvent('pointercancel', {
    bubbles: true, pointerType: 'pen', pointerId: Number(el.dataset.rollId)
  })));
  await send(cdp, 'mouseReleased', pos(195, 92), 90, false);
  assert.deepEqual(await snapshot(), blank);
  assert.equal(await page.evaluate(() => window.__wpProbe.canRedo()), true);
  return { early, late, count: points.length };
}

export async function checkBarrel(page, snapshot, out, { exportBrush = false } = {}) {
  await page.locator('#oraFileInput').setInputFiles(await blankPaper('旋锋书写笔', '旋锋笔样.ora'));
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  const blank = await snapshot(); assert.equal(blank.nodes[1].name, '旋锋书写笔');
  await page.locator('#activeSwatch').click();
  const color = page.locator('#colorPanel input[maxlength="24"]');
  await color.fill('#7b4837'); await color.press('Enter'); await page.locator('#colorPanelClose').click();
  await openRack(page);
  await page.getByRole('button', { name: '线描', exact: true }).click(); await brushTiles(page, '平尖书写笔').click();
  await openRack(page); await page.locator('#brushRackNew').click();
  const sheet = page.locator('#brushSettingsView'), toggle = sheet.locator('#bs-followTwist');
  const surface = sheet.locator('.brush-trial-canvas');
  await sheet.locator('#bs-name').fill('旋锋书写笔'); await sheet.locator('#bs-rotation').press('Home');
  assert.equal(await sheet.locator('#bs-rotation').inputValue(), '0');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  const sampleAlpha = async () => (await readTrialPixels(page, surface)).filter((_, i) => i % 4 === 3);
  const fixedSample = await sampleAlpha();
  await toggle.click(); assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.notDeepEqual(await sampleAlpha(), fixedSample);
  await toggle.click(); assert.deepEqual(await sampleAlpha(), fixedSample);
  await toggle.click();
  if (exportBrush) {
    const download = page.waitForEvent('download');
    await sheet.getByRole('button', { name: '导出此笔为 JSON 文件' }).click();
    const dest = resolve(out, 'barrel-pen.json'); await (await download).saveAs(dest);
    const exported = JSON.parse(await readFile(dest)); assert.equal(exported.shape.followTwist, true); assert.equal(exported.minor, FORMAT.brush.minor);
  }
  const cdp = await page.context().newCDPSession(page);
  try {
    await sheet.getByRole('button', { name: '自由试画', exact: true }).click(); await marks(cdp, await trialCoords(surface));
    const trialInk = await readTrialPixels(page, surface), trial = measurements(trialInk);
    await page.locator('#brushSettingsSave').click();
    assert.deepEqual(await snapshot(), blank);
    const pos = (await boardCoords(page)).coords;
    await send(cdp, 'mouseMoved', pos(81, 51), 45, false);
    await page.waitForFunction(() => document.querySelector('#boardCursor').style.transform.includes('rotate(45deg)'));
    const batch = await checkCoalesced(page, cdp, pos, snapshot, blank);
    let beforeLast;
    await marks(cdp, pos, async () => { await paint(page); beforeLast = await snapshot(); });
    await paint(page); const drawn = await snapshot(), boardInk = leafPixels(drawn), board = measurements(boardInk);
    await page.locator('#undoButton').click(); assert.deepEqual(await snapshot(), beforeLast);
    await page.locator('#redoButton').click(); assert.deepEqual(await snapshot(), drawn);
    await writeFile(resolve(out, 'barrel-trial.png'), await encodePngFromBytes(trialInk, width, height));
    await writeFile(resolve(out, 'barrel-canvas.png'), await encodePngFromBytes(boardInk, width, height));
    return { twistDegrees: twists, pressure: 0.72, trial, board, batch };
  } finally { await cdp.detach(); }
}

export async function checkBarrelEraser(page, snapshot, presetFile) {
  await page.locator('#oraFileInput').setInputFiles(await blankPaper('试擦', '橡皮试样.ora'));
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  await page.locator('#layersButton').click(); await page.locator('#layersList [data-layer-id="1"]').click(); await page.locator('#layersPanelClose').click();
  const blank = await snapshot(); assert.equal(blank.activeId, 1);
  const eraser = page.locator('#toolEraser'); await eraser.click(); await eraser.click();
  const chooser = page.waitForEvent('filechooser'); await page.locator('#brushRackImport').click(); await (await chooser).setFiles(presetFile);
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已导入'));
  const tile = brushTiles(page, '旋锋书写笔'); await tile.hover(); await tile.getByTitle('编辑').click();
  assert.equal(await page.locator('#bs-followTwist').getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: '自由试画', exact: true }).click();
  const surface = page.locator('.brush-trial-canvas');
  const cdp = await page.context().newCDPSession(page);
  const erased = (before, after) => Uint8ClampedArray.from(before, (value, index) => index % 4 === 3 ? value - after[index] : 0);
  try {
    const base = await readTrialPixels(page, surface);
    await marks(cdp, await trialCoords(surface));
    const trial = measurements(erased(base, await readTrialPixels(page, surface)));
    await page.locator('#brushSettingsSave').click(); const pos = (await boardCoords(page)).coords;
    let beforeLast;
    await marks(cdp, pos, async () => { await paint(page); beforeLast = await snapshot(); }); await paint(page);
    const finished = await snapshot();
    const white = doc => doc.nodes.find(layer => layer.id === 1).pixels.bytes;
    assert.deepEqual(finished.nodes[0].pixels.rect, { x: 0, y: 0, w: width, h: height });
    const board = measurements(erased(white(blank), white(finished)));
    await page.locator('#undoButton').click(); assert.deepEqual(await snapshot(), beforeLast);
    await page.locator('#redoButton').click(); assert.deepEqual(await snapshot(), finished);
    return { trial, board };
  } finally { await cdp.detach(); }
}
