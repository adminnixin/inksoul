import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { blankPaper, paint, rack, pencilTiles, bands, leafPixels, readTrialPixels, trialCoords, boardCoords, compareCores } from './graphite-replay.mjs';

export async function checkGraphiteWebview(page, snapshot, out) {
  await page.locator('#oraFileInput').setInputFiles(await blankPaper());
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  const pristine = await snapshot(); assert.equal(pristine.nodes[1].name, '材质铅笔 · 压力样带');
  await rack(page); const tile = pencilTiles(page).first(); await tile.hover(); await tile.getByTitle('编辑', { exact: true }).click();
  const dialog = page.locator('#brushSettingsView'), surface = dialog.locator('canvas.brush-trial-canvas');
  await surface.waitFor({ state: 'visible' });
  assert.equal(await dialog.locator('#bs-paperGrain').getAttribute('aria-pressed'), 'true');
  const client = await page.context().newCDPSession(page);
  try {
    await dialog.getByRole('button', { name: '自由试画', exact: true }).click();
    const trial = await bands(page, client, await trialCoords(surface), () => readTrialPixels(page, surface));
    await surface.screenshot({ path: resolve(out, 'graphite-native-trial.png') });
    await page.locator('#brushSettingsCancel').click(); assert.deepEqual(await snapshot(), pristine);
    await rack(page); await tile.click();
    const { scale, coords } = await boardCoords(page);
    const board = await bands(page, client, coords, async () => leafPixels(await snapshot()));
    const comparison = compareCores(trial.pixels, board.pixels); const painted = await snapshot();
    await page.locator('#undoButton').click(); assert.notDeepEqual(leafPixels(await snapshot()), board.pixels);
    await page.locator('#redoButton').click(); assert.deepEqual(await snapshot(), painted);
    await page.mouse.move(8, 8); await paint(page); await page.screenshot({ path: resolve(out, 'graphite-native-canvas.png') });
    return { trial: trial.measurements, board: board.measurements, comparison, scale };
  } finally { await client.detach(); }
}
