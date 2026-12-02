import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { blankPaper, brushTiles, boardCoords, leafPixels, paint, stroke } from './graphite-replay.mjs';

export const specs = JSON.parse(await readFile(new URL('../../builtin-brushes.json', import.meta.url)));
export const drawing = specs.filter(brush => brush.tool === 'brush');

export async function openRack(page) {
  const pen = page.locator('#toolPen');
  if (await pen.getAttribute('aria-pressed') !== 'true') await pen.click();
  if (!await page.locator('#brushRackSheet').isVisible()) await pen.click();
  await page.locator('#brushRackSheet').waitFor({ state: 'visible' });
}

export async function checkBrushLibrary(page, snapshot, onSwatch = () => {}) {
  await page.locator('#oraFileInput').setInputFiles(await blankPaper('笔样', '笔样纸.ora'));
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  const blank = await snapshot();
  assert.equal(blank.nodes[1].name, '笔样');
  await page.locator('#activeSwatch').click();
  const color = page.locator('#colorPanel input[maxlength="24"]');
  await color.fill('#305464'); await color.press('Enter');
  await page.waitForFunction(() => document.querySelector('#activeSwatch').style.backgroundColor === 'rgb(48, 84, 100)');
  await page.locator('#colorPanelClose').click();
  const client = await page.context().newCDPSession(page);
  const samples = [];
  try {
    const { coords } = await boardCoords(page);
    const curve = (x, y) => coords(x, y + 21 * Math.sin((x - 22) / 276 * 2 * Math.PI));
    for (const preset of drawing) {
      await openRack(page);
      await page.getByRole('button', { name: preset.args.folder, exact: true }).click();
      const tile = brushTiles(page, preset.name);
      assert.equal(await tile.count(), 1, preset.name);
      await tile.click();
      await stroke(client, curve, 72, progress => 0.18 + 0.72 * progress);
      await paint(page);
      const drawn = await snapshot();
      const rgba = leafPixels(drawn);
      const alpha = rgba.filter((_, i) => i % 4 === 3);
      const ink = alpha.reduce((n, v) => n + (v > 0), 0);
      assert(ink > 160, preset.name + ' empty swatch');
      const digest = createHash('sha256').update(alpha).digest('hex');
      samples.push({ id: preset.id, name: preset.name, inkPixels: ink, alphaSha256: digest });
      await onSwatch(preset, rgba, drawn.nodes[1].pixels);
      await page.locator('#undoButton').click(); assert.deepEqual(await snapshot(), blank, preset.name + ' undo');
      await page.locator('#redoButton').click(); assert.deepEqual(await snapshot(), drawn, preset.name + ' redo');
      if (preset !== drawing.at(-1)) {
        await page.locator('#undoButton').click();
        assert.deepEqual(await snapshot(), blank);
      }
    }
  } finally { await client.detach(); }
  assert.equal(samples.length, 20);
  assert.equal(new Set(samples.map(s => s.alphaSha256)).size, samples.length, 'All factory swatches must differ');
  return { samples };
}
