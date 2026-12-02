import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import '../kernel-shim.mjs';
import { installDomParserShim } from '../xml-shim.mjs';
import { decodeOraToPainting, encodeDocToOra, paintingDataToEncodeDoc } from '../../src/backend/ora.ts';
import { brushFromJSON } from '../../src/brushes.ts';

installDomParserShim();
const out = resolve(process.env.QA_OUT || resolve(import.meta.dirname, '../../../artifacts/zh-m3-3'));
const url = process.env.QA_URL || 'http://127.0.0.1:4317/';
const desktop = { width: 1440, height: 960 };
const report = { checks: [], errors: [], externalRequests: [] };
await mkdir(out, { recursive: true });
const check = (name, details = {}) => { report.checks.push({ name, ...details }); console.log('PASS', name, details); };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
report.browser = browser.version();
const settled = page => page.waitForFunction(() => window.__wpProbe?.session.home && !window.__wpProbe.session.loadingDoc && !window.__wpProbe.session.saving);
const paint = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
async function openPage(colorScheme = 'light') {
  const context = await browser.newContext({ viewport: desktop, locale: 'en-US', colorScheme, serviceWorkers: 'block', acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('request', req => { if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== new URL(url).origin) report.externalRequests.push(req.url()); });
  await page.goto(url); await settled(page); return page;
}
async function locale(page, target, code) {
  await page.locator('#menuButton').click();
  await page.locator('[data-menu-tab="settings"]').click();
  await page.locator('#menuLanguageBtn').click();
  await page.getByText(target, { exact: true }).filter({ visible: true }).last().click();
  await page.waitForFunction(code => document.documentElement.lang.startsWith(code), code);
  await settled(page);
}
const dialog = page => page.locator('#brushSettingsView');
const paper = page => dialog(page).locator('canvas.brush-trial-canvas');
async function flatTile(page) {
  const tool = page.locator('#toolPen');
  const tile = page.locator('#rackSheetMount .brush-rack-tile').filter({ has: page.getByText('侧锋扁笔', { exact: true }) });
  if (await tool.getAttribute('aria-pressed') !== 'true') await tool.click();
  if (!await tile.first().isVisible()) await tool.click();
  await tile.first().waitFor({ state: 'visible' }); return tile;
}
async function editFlat(page) {
  const tile = await flatTile(page); await tile.hover(); await tile.getByTitle('编辑', { exact: true }).click();
  await paper(page).waitFor({ state: 'visible' });
}
const snap = (page, name) => page.screenshot({ path: resolve(out, name), animations: 'disabled' });
async function fonts(cdp, selector) {
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  return (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts.filter(font => font.glyphCount > 0);
}
async function device(cdp, type, x, y, tiltX, tiltY, pointerType = 'pen') {
  const pressed = type !== 'mouseReleased';
  await cdp.send('Input.dispatchMouseEvent', { type, x, y, pointerType, tiltX, tiltY, button: type === 'mouseMoved' ? 'none' : 'left', buttons: pressed ? 1 : 0, force: pressed ? 0.7 : 0 });
}
async function mark(cdp, x, y, tiltX, tiltY, type = 'pen') {
  await device(cdp, 'mousePressed', x, y, tiltX, tiltY, type);
  await device(cdp, 'mouseReleased', x, y, tiltX, tiltY, type);
}
function moment(bytes, width, height, left = 0, right = width) {
  let mass = 0, horizontal = 0, vertical = 0, xx = 0, yy = 0, xy = 0, minX = width, maxX = -1, minY = height, maxY = -1;
  for (let row = 0; row < height; row++) for (let col = left; col < right; col++) {
    const weight = bytes[(row * width + col) * 4 + 3] / 255;
    if (weight <= 0.05) continue;
    minX = Math.min(minX, col); maxX = Math.max(maxX, col); minY = Math.min(minY, row); maxY = Math.max(maxY, row);
    mass += weight; horizontal += col * weight; vertical += row * weight;
    xx += col * col * weight; yy += row * row * weight; xy += col * row * weight;
  }
  assert(mass > 8, `No resolved ink in ${left}..${right}`);
  const angle = 0.5 * Math.atan2(2 * (xy - horizontal * vertical / mass), xx - yy - (horizontal * horizontal - vertical * vertical) / mass) * 180 / Math.PI;
  return { angle: +angle.toFixed(1), width: maxX - minX + 1, height: maxY - minY + 1 };
}
async function artwork(page) {
  const bytes = Buffer.from(await page.evaluate(async () => Array.from(new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer()))));
  return { bytes, data: (await decodeOraToPainting(new Blob([bytes]))).data };
}
async function importArt(page, file) {
  await page.locator('#oraFileInput').setInputFiles(file);
  await page.waitForFunction(() => window.__wpProbe.session.dirty && window.__wpProbe.session.home?.kind === 'transient' && !window.__wpProbe.session.loadingDoc);
}
function fromLayer(data, id) {
  const { rect, bytes } = data.nodes.find(node => node.id === id).pixels;
  return moment(bytes, rect.w, rect.h);
}
let page;
try {
  page = await openPage();
  assert.match(await page.locator('html').getAttribute('lang'), /^zh/);
  assert.equal(await page.locator('#board').getAttribute('aria-label'), '绘画画布');
  assert.equal((await artwork(page)).data.nodes[0].name, '图层 1');
  await locale(page, 'English', 'en'); await page.reload(); await settled(page);
  assert.equal(await page.locator('#board').getAttribute('aria-label'), 'Drawing canvas');
  await locale(page, '中文', 'zh'); await page.reload(); await settled(page);
  assert.equal(await page.locator('#board').getAttribute('aria-label'), '绘画画布');
  check('英文系统默认中文、用户主动切换中英文后均可重开保留');
  await editFlat(page);
  const cdp = await page.context().newCDPSession(page);
  const label = dialog(page).locator('label[for="bs-streamline"]');
  assert.equal(await label.innerText(), '线条平滑'); await label.scrollIntoViewIfNeeded();
  const platformFonts = await fonts(cdp, '#brushSettingsView label[for="bs-streamline"]');
  assert(platformFonts.some(font => /YaHei|微软雅黑|PingFang|Noto Sans|Source Han|思源/i.test(font.familyName)), JSON.stringify(platformFonts));
  const follow = dialog(page).locator('#bs-followTilt');
  assert.equal(await follow.getAttribute('aria-pressed'), 'true'); await follow.scrollIntoViewIfNeeded();
  await snap(page, 'brush-zh-desktop.png');
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 }); await follow.scrollIntoViewIfNeeded(); await paint(page);
    for (const control of [follow, dialog(page).locator('label[for="bs-followTilt"]'), dialog(page).locator('#bs-tilt-help')]) {
      const box = await control.boundingBox(); assert(box && box.x >= -1 && box.x + box.width <= width + 1, JSON.stringify(box));
    }
    await snap(page, `brush-zh-${width}.png`);
  }
  await page.setViewportSize(desktop); check('中文标签实际字形及 320/390px 窄屏边界', { platformFonts });
  const download = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: '导出此笔为 JSON 文件' }).click();
  const brushFile = resolve(out, 'tilt-flat-brush.json'); await (await download).saveAs(brushFile);
  assert.equal(brushFromJSON(await readFile(brushFile, 'utf8')).shape.followTilt, true); check('从界面导出、再由正式导入器读取单笔预设');
  await dialog(page).getByRole('button', { name: '自由试画', exact: true }).click();
  const surface = paper(page); await surface.scrollIntoViewIfNeeded(); const box = await surface.boundingBox();
  const fractions = [0.14, 0.38, 0.63, 0.87];
  for (const [index, [tiltX, tiltY, type]] of [[55, 0, 'pen'], [0, 55, 'pen'], [0, 0, 'pen'], [0, 0, 'mouse']].entries()) await mark(cdp, box.x + box.width * fractions[index], box.y + box.height / 2, tiltX, tiltY, type);
  await paint(page);
  const raster = await surface.evaluate(cv => ({ width: cv.width, height: cv.height, pixels: Array.from(cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data) }));
  const measurements = fractions.map((_, index) => moment(raster.pixels, raster.width, raster.height, Math.floor(index * raster.width / 4), Math.floor((index + 1) * raster.width / 4)));
  assert(Math.abs(measurements[0].angle) < 3 && Math.abs(measurements[1].angle) > 87, JSON.stringify(measurements));
  for (const fixed of measurements.slice(2)) assert(Math.abs(fixed.angle - 25) < 3, JSON.stringify(measurements));
  await surface.screenshot({ path: resolve(out, 'tilt-comparison.png') });
  check('同一张试画纸：水平、垂直、笔直立与鼠标四枚独立笔印', { measurements });
  await page.locator('#brushSettingsCancel').click(); await dialog(page).waitFor({ state: 'hidden' });
  const props = { visible: true, opacity: 1, mode: 'source-over', clippingMask: false, lockAlpha: false, pixels: null };
  const fixture = { width: 640, height: 400, activeId: 2, nodes: [{ ...props, id: 1, name: '作者自定 · First' }, { ...props, id: 2, name: '侧锋 · 竖向' }] };
  const empty = await encodeDocToOra(paintingDataToEncodeDoc(fixture), { wroteWith: 'InkSoul QA' });
  if (await page.locator('#rackSheetMount .brush-rack-tile:visible').count()) await page.locator('#toolPen').click();
  await importArt(page, { name: '手稿.ora', mimeType: 'application/octet-stream', buffer: Buffer.from(await empty.arrayBuffer()) });
  await (await flatTile(page)).click();
  const pristine = (await artwork(page)).data;
  await mark(cdp, 815, 470, 0, 55); await paint(page);
  const verticalOnly = (await artwork(page)).data;
  const vertical = fromLayer(verticalOnly, 2); assert(Math.abs(vertical.angle) > 87, JSON.stringify(vertical));
  await page.locator('#undoButton').click(); assert.deepEqual((await artwork(page)).data, pristine);
  await page.keyboard.press('Control+Shift+z'); assert.deepEqual((await artwork(page)).data, verticalOnly);
  await page.locator('#undoButton').click(); await mark(cdp, 815, 470, 55, 0); await paint(page);
  const sameSpot = fromLayer((await artwork(page)).data, 2); assert(Math.abs(sameSpot.angle) < 3);
  await page.locator('#undoButton').click(); await mark(cdp, 815, 470, 0, 55); await paint(page);
  assert.deepEqual((await artwork(page)).data, verticalOnly); check('正式画布同一点、同压力换向，恢复竖向笔印时 RGBA 完全一致', { sameSpot, vertical });
  const board = page.locator('#board');
  await board.evaluate(cv => cv.addEventListener('pointerdown', event => { cv.dataset.penId = String(event.pointerId); }, { once: true }));
  await device(cdp, 'mousePressed', 820, 540, 55, 0); await device(cdp, 'mouseMoved', 850, 530, 20, 30);
  await board.evaluate(cv => {
    if (!cv.dataset.penId) throw new Error('No active pen');
    cv.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'pen', pointerId: Number(cv.dataset.penId) }));
  });
  await device(cdp, 'mouseReleased', 850, 530, 20, 30); assert.deepEqual((await artwork(page)).data, verticalOnly);
  await page.locator('#layersButton').click(); await page.locator('#layersList [data-layer-id="1"]').click(); await page.locator('#layersPanelClose').click();
  await mark(cdp, 620, 470, 55, 0); await paint(page);
  const finished = await artwork(page); const horizontal = fromLayer(finished.data, 1); assert(Math.abs(horizontal.angle) < 3, JSON.stringify(horizontal));
  await writeFile(resolve(out, 'tilt-flat.ora'), finished.bytes);
  await page.locator('#layersButton').click(); await snap(page, 'two-layer-artwork.png');
  const reopened = await openPage('dark'); await importArt(reopened, resolve(out, 'tilt-flat.ora'));
  assert.deepEqual((await artwork(reopened)).data, finished.data);
  await reopened.locator('#layersButton').click(); await snap(reopened, 'two-layer-dark.png');
  check('正式图层两种笔印、撤销/重做、取消与另一个全新配置 ORA 重开逐字节一致', { horizontal, vertical, layers: finished.data.nodes.map(node => ({ id: node.id, name: node.name })) });
  const rackPage = await openPage(); const originalTile = await flatTile(rackPage); assert.equal(await originalTile.count(), 1);
  const chooser = rackPage.waitForEvent('filechooser'); await rackPage.getByRole('button', { name: '导入单支笔刷（JSON）' }).click();
  await (await chooser).setFiles(brushFile); await originalTile.nth(1).waitFor({ state: 'visible' });
  await rackPage.waitForFunction(() => /已导入|未写入/.test(document.querySelector('#statusLabel').textContent));
  assert.match(await rackPage.locator('#statusLabel').innerText(), /已导入/);
  await rackPage.locator('#brushRackClose').click(); await rackPage.reload(); await settled(rackPage);
  await flatTile(rackPage); await originalTile.nth(1).waitFor({ state: 'visible' });
  assert.equal(await originalTile.count(), 2); check('已有笔架使用真实导入按钮后两支笔并存，重启不覆盖原笔');
  await rackPage.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...values) {
      if (this.transaction.db.name.endsWith('.device-rack')) throw new DOMException('QA', 'QuotaExceededError');
      return put.apply(this, values);
    };
  });
  const unavailable = rackPage.waitForEvent('filechooser'); await rackPage.locator('#brushRackImport').click(); await (await unavailable).setFiles(brushFile);
  await originalTile.nth(2).waitFor({ state: 'visible' });
  await rackPage.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('未写入本机'));
  await rackPage.reload(); await settled(rackPage); await flatTile(rackPage);
  assert.equal(await originalTile.count(), 2); check('模拟本机笔架写入失败：不谎报成功，重开仍保有此前写盘的两支笔');
  assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []);
} catch (error) {
  report.failure = String(error.stack || error); console.error(report.failure); process.exitCode = 1;
  if (page) await snap(page, 'zh-tilt-failure.png').catch(() => {});
} finally {
  await writeFile(resolve(out, 'zh-tilt-results.json'), JSON.stringify(report, null, 2) + '\n'); await browser.close();
}
