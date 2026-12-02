// Run from app with a local preview at QA_URL. --desktop reopens the delivered Web file.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve, dirname, basename } from 'node:path';
import { chromium } from 'playwright';
import { installDomParserShim } from '../xml-shim.mjs';
import { decodeOraToPainting } from '../../src/backend/ora.ts';
import { zipReadEntry } from '../../src/backend/zip.ts';
import { decodePngToBytes } from '../../src/backend/png-codec.ts';
import { sizeToSliderPos } from '../../src/ui/brush-size.ts';
import { brushTiles, paint } from './graphite-replay.mjs';
import { openRack } from './brush-library-workflow.mjs';
import { blade, stem, vein, fork, patina } from './ginkgo-paths.mjs';

installDomParserShim();
const app = resolve(import.meta.dirname, '../..');
const out = resolve(process.env.QA_OUT || resolve(app, '../.cache/m3-8-replay'));
const url = process.env.QA_URL || 'http://127.0.0.1:4317/';
const ora = resolve(out, 'ginkgo.ora'), png = resolve(out, 'ginkgo.png');
const desktop = process.argv.includes('--desktop');
const reopenOnly = process.argv.includes('--reopen');
const baseline = process.argv.includes('--baseline');
const side = 640, paper = '#f5f0df';
const names = ['底色', '阴影', '轮廓'];
const report = { mode: desktop ? 'portable' : reopenOnly ? 'web-reopen' : 'web', checks: [], errors: [] };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const decode = async bytes => (await decodeOraToPainting(new Blob([bytes]))).data;
const check = name => { report.checks.push(name); console.log('PASS', name); };
const shot = name => page.screenshot({ path: resolve(out, name), animations: 'disabled' });
let browser, page, portable;
await mkdir(out, { recursive: true });

async function ready(p) {
  p.on('pageerror', err => report.errors.push(err.message));
  p.setDefaultTimeout(12000);
  await p.waitForFunction(() => window.__wpProbe?.session.home && !window.__wpProbe.session.loadingDoc);
}
async function freshWeb() {
  const ctx = await browser.newContext({ viewport: { width: 1380, height: 910 }, locale: 'zh-CN', acceptDownloads: true, serviceWorkers: 'block' });
  // Native pickers have their own test below. Use the Web file-input/download path here.
  await ctx.addInitScript(() => { window.showOpenFilePicker = undefined; window.showSaveFilePicker = undefined; });
  const p = await ctx.newPage();
  await p.goto(url); await ready(p);
  return p;
}
async function currentOra() {
  const data = await page.evaluate(async () => new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer()).toBase64());
  return Buffer.from(data, 'base64');
}
const snapshot = async () => decode(await currentOra());
const mergedPlane = async bytes => decodePngToBytes(await zipReadEntry(new Blob([bytes]), 'mergedimage.png'));
async function fileMenu() {
  await page.locator('#menuButton').click();
  await page.locator('[data-menu-tab="file"]').click();
}
async function chooseBrush(folder, name) {
  await openRack(page);
  await page.getByRole('button', { name: folder, exact: true }).click();
  await brushTiles(page, name).click();
}
async function color(hex) {
  await page.locator('#activeSwatch').click();
  const input = page.locator('#colorPanel input[maxlength="24"]');
  await input.fill(hex); await input.press('Enter'); await page.locator('#colorPanelClose').click();
}
async function dial(selector, value) {
  // Home and arrows operate the actual range input and emit native input events.
  const slider = page.locator(selector);
  await slider.focus();
  const difference = value - Number(await slider.inputValue());
  for (let step = 0; step < Math.abs(difference); step++) await slider.press(difference > 0 ? 'ArrowUp' : 'ArrowDown');
  assert.equal(Number(await slider.inputValue()), value);
  await slider.blur();
}
const size = px => dial('#sizeSlider', sizeToSliderPos(px, 1000));
async function drawPath(points, spacing = 6) {
  const box = await page.locator('#board').boundingBox();
  const zoom = parseFloat(await page.locator('#zoomLabel').innerText()) / 100;
  const move = ([x, y]) => page.mouse.move(box.x + box.width / 2 + (x - side / 2) * zoom, box.y + box.height / 2 + (y - side / 2) * zoom);
  await move(points[0]); await page.mouse.down();
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1], [endX, endY] = points[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(endX - x, endY - y) / spacing));
    for (let j = 1; j <= steps; j++) await move([x + (endX - x) * j / steps, y + (endY - y) * j / steps]);
  }
  await page.mouse.up();
}
const layers = () => page.locator('#layersButton').click();
const closeLayers = () => page.locator('#layersPanelClose').click();
const layer = name => page.locator('.layer-row').filter({ has: page.getByText(name, { exact: true }) });
async function renameActive(name) {
  await page.locator('.layer-row.active .layer-name').click();
  const input = page.locator('.layer-name-input');
  await input.fill(name); await input.press('Enter');
}
async function add(name) {
  await page.locator('#layerAddBtn').click(); await page.locator('#layerAddNewBtn').click();
  await renameActive(name);
}
async function target(name) {
  await layers(); await layer(name).locator('.layer-name').click(); await closeLayers();
  if (!baseline) {
    assert(await page.locator('#currentLayerName').isVisible());
    assert.equal(await page.locator('#currentLayerName').innerText(), name);
  }
}
async function selectBlade() {
  await page.keyboard.press('l');
  await page.locator('#lassoSubSlot').click(); await page.locator('[data-lasso-sub="freehand"]').click();
  await drawPath(blade);
}
async function fillSelection() {
  await page.locator('[data-verb-sub="fill"]:visible').click();
  await page.locator('#lassoFillCommitBtn').click();
}
async function exportUi(button, destination) {
  await fileMenu(); await page.locator('#menuExportImage').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: button }).click();
  const result = await download;
  await result.saveAs(destination);
  return result.suggestedFilename();
}
async function makeArt() {
  await fileMenu(); await page.locator('#menuNewArtwork').click(); await page.locator('#addNew').click();
  await page.locator('#newDocPreset').click(); await page.getByText('自定义…', { exact: true }).last().click();
  await page.locator('#newDocW').fill(String(side)); await page.locator('#newDocH').fill(String(side));
  await page.locator('#newDocConfirm').click(); await page.waitForFunction(() => document.querySelector('#canvasSizeLabel').textContent === '640×640');
  const blank = await snapshot();
  assert.equal(blank.nodes.length, 1); assert(!blank.nodes[0].pixels);
  if (!baseline) assert(!await page.locator('#currentLayerHud').isVisible());
  await layers(); await renameActive(names[0]); await add(names[1]); await add(names[2]); await closeLayers();
  await chooseBrush('我的常用', '铅笔'); await color('#b29e68'); await size(3);
  await drawPath(stem); await drawPath(vein(-73)); await drawPath(vein(69)); await drawPath(vein(4, .03, .94));
  await chooseBrush('线描', '针管笔'); await color('#756c3b'); await size(2);
  await drawPath(blade, 1); await color('#85713d'); await size(5); await drawPath(stem);
  await size(2); await color('#d2bc75'); await drawPath(stem.map(([x, y]) => [x - .9, y]));
  await paint(page); const contour = await snapshot();
  assert(contour.nodes[2].pixels); assert(!contour.nodes[0].pixels && !contour.nodes[1].pixels);
  await shot('01-contour.png'); check('pencil underdrawing, technical pen contour and resized stem on the outline only');

  await target(names[0]); await color(paper); await page.keyboard.press('l'); await page.keyboard.press('Control+a');
  await fillSelection();
  await page.keyboard.press('b'); await color('#d7b85d'); await selectBlade(); await fillSelection();
  await page.keyboard.press('b'); await paint(page);
  const flat = await snapshot();
  assert.deepEqual(contour.nodes[2], flat.nodes[2]); assert(!flat.nodes[1].pixels); assert(flat.nodes[0].pixels);
  await shot('02-flat.png'); check('full paper and freehand leaf selection filled on base only');

  await target(names[1]);
  if (baseline) {
    await layers(); assert.equal(await page.locator('.layer-row.active .layer-name').innerText(), names[1]); await closeLayers();
  }
  await shot('shadow-target.png');
  await selectBlade(); await chooseBrush('上色', '透明罩染笔');
  await size(90); await color('#647044');
  for (const angle of [-69, -55, -39, -24]) await drawPath(vein(angle, .01, .95));
  await size(65); await color('#99713b');
  for (const angle of [-67, -41, -17, 6, 27, 49, 67]) await drawPath(vein(angle, .08, .91));
  await size(40); await color('#ffe5a0');
  for (const angle of [-51, -26, -6, 17, 39, 61]) await drawPath(vein(angle, .26, .99));
  await size(12); await color('#b77a3a');
  for (const angle of [-59,-31,3,28,60]) await drawPath(vein(angle, .81, .99));
  await size(4); await color('#865e35');
  for (const angle of [-59,-31,3,28,60]) for (const mark of patina(angle, 12)) await drawPath(mark);
  await size(40); await color('#ffe5a0');
  await paint(page); const before = await snapshot();
  await drawPath(vein(40, .32, .93)); await paint(page);
  const after = await snapshot();
  assert.notEqual(digest(after.nodes[1].pixels.bytes), digest(before.nodes[1].pixels.bytes));
  await page.locator('#undoButton').click(); assert.deepEqual(await snapshot(), before);
  await page.locator('#redoButton').click(); assert.deepEqual(await snapshot(), after);
  assert.deepEqual(flat.nodes[0], after.nodes[0]); assert.deepEqual(flat.nodes[2], after.nodes[2]);
  await page.keyboard.press('Control+d'); check('a glazing stroke changes only shadow; one undo and one redo reproduce both complete states');

  await target(names[2]); await chooseBrush('线描', '针管笔'); await size(1); await color('#988447');
  for (const angle of [-67,-53,-39,-25,-12,1,14,28,43,58,66]) {
    await drawPath(vein(angle, .055, .965));
    await drawPath(fork(angle, 4.2, .43, .965)); await drawPath(fork(angle, -3.1, .64, .975));
  }
  await color('#efe0a0');
  for (const angle of [-61,-46,-32,-18,-6,9,21,35,51,62]) {
    await drawPath(vein(angle, .21, .93)); await drawPath(fork(angle, 2.5, .66, .98));
  }
  await page.mouse.move(30, 30); await paint(page);
  const final = await snapshot();
  assert.deepEqual(final.nodes.map(n => n.name), names);
  assert.deepEqual(final.nodes.slice(0, 2), after.nodes.slice(0, 2));
  report.downloads = { ora: await exportUi('存为本地 .ora 文件', ora), png: await exportUi(/^导出图片.*PNG/i, png) };
  assert.deepEqual(await decode(await readFile(ora)), final);
  return final;
}

async function reopenChecks(expected) {
  assert.deepEqual(await snapshot(), expected);
  await layers();
  assert.deepEqual(await page.locator('.layer-name').allTextContents(), [...names].reverse());
  await shot(desktop ? 'portable-reopened.png' : 'web-reopened.png');
  const eye = layer(names[1]).locator('.layer-vis');
  await eye.click();
  const hiddenBytes = await currentOra();
  const hidden = await decode(hiddenBytes);
  assert.deepEqual(hidden, { ...expected, nodes: expected.nodes.map(n => n.name === names[1] ? { ...n, visible: false } : n) });
  const [withShadow, withoutShadow] = await Promise.all([decodePngToBytes(await readFile(png)), mergedPlane(hiddenBytes)]);
  assert.deepEqual([withoutShadow.w, withoutShadow.h], [withShadow.w, withShadow.h]);
  let different = 0;
  for (let i = 0; i < withShadow.data.length; i += 4) {
    if ([0,1,2,3].some(channel => withShadow.data[i + channel] !== withoutShadow.data[i + channel])) different++;
  }
  assert(different > 1000);
  report.shadowToggleChangedPixels = different;
  await eye.click(); assert.deepEqual(await snapshot(), expected);
  assert.deepEqual((await mergedPlane(await currentOra())).data, withShadow.data);
  await layer(names[1]).locator('.layer-name').click(); await closeLayers();
  const selected = await snapshot(); assert.equal(selected.activeId, expected.nodes[1].id);
  await chooseBrush('上色', '透明罩染笔'); await drawPath(vein(23, .33, .76)); await paint(page);
  const edited = await snapshot();
  assert.deepEqual(edited.nodes[0], expected.nodes[0]); assert.deepEqual(edited.nodes[2], expected.nodes[2]);
  assert.notEqual(digest(edited.nodes[1].pixels.bytes), digest(expected.nodes[1].pixels.bytes));
  await page.locator('#undoButton').click(); assert.deepEqual(await snapshot(), selected);
  check('fresh reopen: exact layers, stable IDs, order and RGBA; shadow hide/show, isolated edit and undo');
  if (!desktop && !baseline) {
    await layers(); const longName = '阴影 · ' + '叶缘罩染'.repeat(15);
    await renameActive(longName); await closeLayers(); await page.setViewportSize({ width: 320, height: 800 });
    await page.keyboard.press('0'); await paint(page);
    const hud = await page.locator('#currentLayerName').evaluate(el => ({ name: el.textContent, clipped: el.scrollWidth > el.clientWidth,
      left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, width: el.clientWidth }));
    assert.equal(hud.name, longName); assert(hud.clipped && hud.width > 20 && hud.left >= 0 && hud.right <= 320);
    await shot('current-layer-320.png');
    await page.locator('#undoButton').click();
    assert.equal(await page.locator('#currentLayerName').innerText(), names[1]);
    check('closed-panel layer label reflects selection, rename and undo, long names fit a 320px viewport');
  }
}
async function reopenWeb(expected) {
  page = await freshWeb();
  await fileMenu(); await page.locator('#menuNewArtwork').click();
  const chooser = page.waitForEvent('filechooser'); await page.locator('#addOpenLocalFile').click();
  await (await chooser).setFiles(ora);
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  await reopenChecks(expected);
}
async function openPortable() {
  const exe = resolve(app, '../artifacts/m3-7/release/InkSoul-0.10.0-windows-x64/inksoul.exe');
  const temp = resolve(app, '../.cache/desktop-qa'); await mkdir(temp, { recursive: true });
  const profile = await mkdtemp(resolve(temp, 'leaf-'));
  const allocator = createServer();
  await new Promise(done => allocator.listen(0, '127.0.0.1', done));
  const port = allocator.address().port; await new Promise(done => allocator.close(done));
  portable = spawn(exe, [], { cwd: dirname(exe), windowsHide: true, env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port } });
  const endpoint = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) {
    if (portable.exitCode !== null) throw new Error('Portable exited ' + portable.exitCode);
    if (await fetch(endpoint + '/json/version').then(r => r.ok).catch(() => false)) break;
    await new Promise(done => setTimeout(done, 200));
  }
  browser = await chromium.connectOverCDP(endpoint);
  page = browser.contexts()[0].pages()[0]; await ready(page);
  assert.equal(new URL(page.url()).origin, 'https://tauri.localhost');
  report.executable = { name: basename(exe), sha256: digest(await readFile(exe)) };
  await page.keyboard.press('Control+o');
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve(import.meta.dirname, 'native-file-dialog.ps1'),
    '-AppProcessId', String(portable.pid), '-ExecutablePath', exe, '-Action', 'choose', '-FilePath', ora], { windowsHide: true, timeout: 20000 });
  await page.waitForFunction(file => window.__wpProbe.session.home?.fileName === file && !window.__wpProbe.session.loadingDoc, basename(ora));
  await page.getByRole('button', { name: '接着改', exact: true }).click();
}
try {
  if (desktop) {
    await openPortable();
    await reopenChecks(await decode(await readFile(ora)));
  } else if (reopenOnly) {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    await reopenWeb(await decode(await readFile(ora)));
  } else {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    page = await freshWeb();
    const result = await makeArt();
    const bytes = await readFile(ora);
    const merged = await mergedPlane(bytes);
    const image = await decodePngToBytes(await readFile(png));
    assert.deepEqual([image.w, image.h], [side, side]); assert.deepEqual(image, merged);
    const rgba = (x, y) => [...image.data.slice((y * side + x) * 4, (y * side + x) * 4 + 4)];
    for (const [x, y] of [[0,0], [0,639], [639,0], [639,639]]) assert.deepEqual(rgba(x, y), [245,240,223,255]);
    assert(image.data.every((v, i) => i % 4 !== 3 || v === 255));
    assert.notDeepEqual(rgba(308, 253), rgba(0, 0));
    check('PNG is 640 square, fully opaque warm paper, decoded RGBA equals the saved ORA mergedimage');
    report.layers = result.nodes.map(n => ({ name: n.name, id: n.id, rect: n.pixels.rect, rgbaSha256: digest(n.pixels.bytes) }));
    report.png = { width: side, height: side, paper: rgba(0, 0), rgbaSha256: digest(image.data), sha256: digest(await readFile(png)) };
    await page.context().close(); await reopenWeb(result);
  }
  assert.deepEqual(report.errors, []);
  report.oraSha256 = digest(await readFile(ora)); report.browser = browser.version(); report.status = 'passed';
} catch (err) {
  console.error(err); report.status = 'failed'; report.failure = String(err.stack);
  if (page) await shot('failure-' + report.mode + '.png').catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {}); portable?.kill();
  await writeFile(resolve(out, 'results-' + report.mode + '.json'), JSON.stringify(report, null, 2) + '\n');
}
