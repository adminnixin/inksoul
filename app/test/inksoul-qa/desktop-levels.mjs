import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decode, hash, merged, selectionCoverage, snapshotOra } from './mask-project.mjs';

// Compare the native edit with the previous Web release's independently verified output.
export async function checkDesktopLevels({ page, chooseFile, restart, out, executableSha256, version }) {
  const fixtures = resolve(import.meta.dirname, '../fixtures/inksoul');
  // Independent M4.13 Web result. Never derive this from the executable under test.
  const baseline = {
    "sourceSha256": "a9dbf111588fe25a29a3baa883f05c32a3a87596f94d4712d5764baa6bde758d",
    "selectionSha256": "80319b577c671bb6611dfa4eb716c4279ba4b45485864d8f5f588634533e9018",
    "oraSha256": "ca4d18a5eafa4b0cb3a1f7f05ad58b77e41627af331a3b479c16a91cb370ae0c",
    "compositeRgbaSha256": "ea463d22848c0ea181eba5915ad8024c440c6f87c7c3cd750097b39d2e295acd"
  };
  const work = await mkdtemp(resolve(out, 'ginkgo-save-'));
  const input = resolve(work, 'ginkgo-caption.ora');
  const saved = resolve(work, 'ginkgo-native.ora');
  await copyFile(resolve(fixtures, 'ginkgo-caption.ora'), input);
  const inputBytes = await readFile(input);
  assert.equal(hash(inputBytes), baseline.sourceSha256);
  const expectedBytes = await readFile(resolve(fixtures, 'ginkgo-levels.ora'));
  assert.equal(hash(expectedBytes), baseline.oraSha256);
  const original = await decode(inputBytes), expected = await decode(expectedBytes);
  const waitFile = path => page.waitForFunction(path => {
    const s = window.__wpProbe.session;
    return s.home?.handle?.path === path && !s.loadingDoc && !s.saving && !s.dirty;
  }, path);
  async function open(path) {
    await page.keyboard.press('Control+o');
    chooseFile(path);
    await waitFile(path);
    await page.getByRole('button', { name:'接着改', exact:true }).click();
    await page.keyboard.press('0');
    if (!await page.locator('#layersList').isVisible()) await page.locator('#layersButton').click();
  }
  await open(input);
  assert.deepEqual((await decode(await snapshotOra(page))).nodes, original.nodes);
  const row = page.locator('.layer-row').filter({has:page.getByText('铜色', {exact:true})});
  await row.locator('.layer-name').click();
  await row.locator('.layer-tools-btn').click();
  await page.getByRole('button', {name:/从蒙版载入选区/}).click();
  assert.equal(hash(await selectionCoverage(page)), baseline.selectionSha256);
  await page.locator('#topAdjustBtn').click();
  await page.getByRole('menuitem', {name:'色阶', exact:true}).click();
  for (const [name, value] of [['黑场',42], ['中间调',0.78], ['白场',238]]) {
    await page.getByRole('spinbutton', {name, exact:true}).fill(String(value));
  }
  await page.getByRole('spinbutton', {name:'白场', exact:true}).press('Tab');
  await page.screenshot({path:resolve(out, 'ginkgo-desktop-levels.png')});
  await page.locator('#adjustApply').click();
  const state = async () => decode(await snapshotOra(page));
  assert.deepEqual(await state(), expected);
  await page.locator('#undoButton').click();
  assert.deepEqual((await state()).nodes, original.nodes);
  assert.equal(hash(await selectionCoverage(page)), baseline.selectionSha256);
  await page.locator('#redoButton').click();
  assert.deepEqual(await state(), expected);
  await page.keyboard.press('Control+Shift+s');
  chooseFile(saved);
  await waitFile(saved);
  const bytes = await readFile(saved);
  assert.deepEqual(await decode(bytes), expected);
  assert.equal(hash(await merged(bytes)), baseline.compositeRgbaSha256);
  assert.equal(hash(await readFile(input)), baseline.sourceSha256);
  page = await restart();
  await open(saved);
  const reopened = await snapshotOra(page);
  assert.deepEqual(await decode(reopened), expected);
  assert.equal(hash(await merged(reopened)), baseline.compositeRgbaSha256);
  await page.screenshot({path:resolve(out, 'ginkgo-desktop-reopened.png')});
  await copyFile(saved, resolve(out, 'ginkgo-native.ora'));
  const result = { version, executableSha256, nativeReopen:true, sourceSha256:hash(inputBytes),
    referenceSha256:hash(expectedBytes), oraSha256:hash(bytes), compositeRgbaSha256:hash(await merged(reopened)) };
  await writeFile(resolve(out, 'ginkgo-native-results.json'), JSON.stringify(result,null,2) + '\n');
  return result;
}
