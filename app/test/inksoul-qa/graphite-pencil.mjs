import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { installDomParserShim } from '../xml-shim.mjs';
import { decodeOraToPainting } from '../../src/backend/ora.ts';
import { encodePngFromBytes } from '../../src/backend/png-codec.ts';
import { width, height, rows, paint, pencilTiles, rack, leafPixels, stroke, band, bands, blankPaper, readTrialPixels, trialCoords, boardCoords, compareCores } from './graphite-replay.mjs';
import { INKSOUL_VERSION } from '../../src/config.ts';
import { FORMAT } from '../../src/backend/format/migrate.ts';

installDomParserShim();
const out = resolve(process.env.QA_OUT || resolve(import.meta.dirname, '../../../artifacts/m3-4'));
const url = process.env.QA_URL || 'http://127.0.0.1:4317/';
const matteHash = pixels => sha(pixels.filter((_, index) => index % 4 === 3));
const report = { version: INKSOUL_VERSION, input: 'Chromium CDP pen pressure replay; no physical tablet', checks: [], errors: [], externalRequests: [] };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (name, details = {}) => { report.checks.push({ name, ...details }); console.log('PASS', name, details); };
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
report.browser = browser.version();
async function fresh() {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 960 }, colorScheme: 'light', deviceScaleFactor: 1, acceptDownloads: true, serviceWorkers: 'block' });
  const page = await context.newPage(); page.setDefaultTimeout(8500);
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(url).origin) report.externalRequests.push(request.url()); });
  await page.goto(url); await page.waitForFunction(() => window.__wpProbe?.session.home && !window.__wpProbe.session.loadingDoc);
  return page;
}
async function artwork(page) {
  const bytes = Buffer.from(await page.evaluate(async () => Array.from(new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer()))));
  return { bytes, data: (await decodeOraToPainting(new Blob([bytes]))).data };
}
async function importArtwork(page, file) {
  await page.locator('#oraFileInput').setInputFiles(file);
  await page.waitForFunction(() => window.__wpProbe.session.dirty && window.__wpProbe.session.home?.kind === 'transient' && !window.__wpProbe.session.loadingDoc);
}
async function sampleSheet(pngs) {
  const sheet = await browser.newPage({ viewport: { width: 1120, height: 660 }, deviceScaleFactor: 1 });
  const cards = pngs.map((png, index) => `<section><h2>${index ? '正式画布' : '试画纸'}</h2><img id="source${index}" class="source" src="data:image/png;base64,${png.toString('base64')}"></section>`).join('');
  await sheet.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
  *{box-sizing:border-box}body{margin:0;font-family:"Microsoft YaHei UI",sans-serif;color:#332d27;background:#f6f2e9}main{padding:34px 38px 24px}header{border-top:3px solid #453e33;padding-top:14px;display:flex;align-items:baseline;gap:24px}h1{font-size:34px;margin:0;font-weight:650;letter-spacing:.07em}small{font-size:13px;color:#79532f}p{font-size:15px;color:#5f584e;margin:11px 0 23px}.grid{display:grid;grid-template-columns:114px 448px 448px;gap:16px}h2{font-size:18px;margin:0 0 9px;font-weight:600}.source{display:block;width:448px;height:201.6px;background:#fff;border:0;image-rendering:pixelated}.legend{position:relative;margin-top:33px;font-size:14px;font-variant-numeric:tabular-nums}.legend span{position:absolute;transform:translateY(-50%)}.detail{display:flex;gap:24px;margin-top:23px;padding-top:16px;border-top:1px solid #bfb4a4}.detail figure{margin:0;flex:1}.detail canvas{width:100%;height:64px;display:block;background:white;image-rendering:pixelated}.detail figcaption,footer{font-size:13px;color:#685e50;margin:8px 0}footer{border-top:1px solid #d8cebf;padding-top:12px}
  </style><main><header><h1>石墨与纸纹</h1><small>墨魂　/　笔刷样本 M3.4</small></header><p>同一支 22 像素材质铅笔，同一路径。两栏分别取自试画纸和正式图层的墨迹，白底仅供阅读。</p><div class="grid"><aside class="legend">${['轻扫　20%','中压　52%','重压　90%','轻扫　两遍','轻 → 重'].map((label,index)=>`<span style="top:${Object.values(rows)[index]*1.4}px">${label}</span>`).join('')}</aside>${cards}</div><div class="detail"><figure><canvas id="light" width="120" height="16"></canvas><figcaption>正式图层 · 轻扫局部放大：未着墨的纸隙可见。</figcaption></figure><figure><canvas id="heavy" width="120" height="16"></canvas><figcaption>正式图层 · 重压局部放大：凹处逐渐被石墨填深。</figcaption></figure></div><footer>压力来自笔事件回放，不代表某一款实体数位板的手感。</footer></main>`);
  await sheet.evaluate(async ({ light, heavy }) => {
    await Promise.all([...document.images].map(img => img.decode()));
    for (const [id, row] of Object.entries({ light, heavy })) document.getElementById(id).getContext('2d').drawImage(document.getElementById('source1'), 100, row - 8, 120, 16, 0, 0, 120, 16);
  }, rows);
  await sheet.locator('main').screenshot({ path: resolve(out, 'graphite-comparison.png') }); await sheet.close();
}
let page;
try {
  page = await fresh(); const trialPage = page;
  const pristine = (await artwork(page)).data;
  await rack(page); const tile = pencilTiles(page).first(); await tile.hover(); await tile.getByTitle('编辑', { exact: true }).click();
  const dialog = page.locator('#brushSettingsView'), surface = dialog.locator('canvas.brush-trial-canvas');
  await surface.waitFor({ state: 'visible' }); assert.deepEqual(await surface.evaluate(cv => [cv.width, cv.height]), [width, height]);
  const readTrial = () => readTrialPixels(trialPage, surface);
  const grain = dialog.locator('#bs-paperGrain'); assert.equal(await grain.getAttribute('aria-pressed'), 'true');
  const sample = matteHash(await readTrial()); await grain.click(); assert.notEqual(matteHash(await readTrial()), sample);
  await grain.click(); assert.equal(matteHash(await readTrial()), sample);
  const down = page.waitForEvent('download'); await dialog.getByRole('button', { name: '导出此笔为 JSON 文件' }).click();
  const presetFile = resolve(out, 'graphite-pencil.json'); await (await down).saveAs(presetFile);
  const exported = JSON.parse(await readFile(presetFile, 'utf8')); assert.equal(exported.shape.paperGrain, true); assert.equal(exported.size.base, 22);
  assert.equal(exported.version, 1); assert.equal(exported.minor, FORMAT.brush.minor);
  await dialog.getByRole('button', { name: '自由试画', exact: true }).click(); await surface.scrollIntoViewIfNeeded();
  const onTrial = await trialCoords(surface);
  const trialClient = await page.context().newCDPSession(page);
  const trial = await bands(page, trialClient, onTrial, readTrial); check('试画纸轻、中、重、同位叠画与同一笔连续加压', trial.measurements);
  await stroke(trialClient, onTrial, 35, 0.72, surface); assert.equal(matteHash(await readTrial()), matteHash(trial.pixels));
  await page.screenshot({ path: resolve(out, 'trial-ui.png') });
  await dialog.getByRole('button', { name: '清空', exact: true }).click();
  await grain.click(); await stroke(trialClient, onTrial, rows.light, 0.20);
  const ordinary = band(await readTrial(), rows.light); assert(ordinary.deviation < 1 && ordinary.exposed === 0, JSON.stringify(ordinary));
  await page.locator('#brushSettingsCancel').click(); assert.deepEqual((await artwork(page)).data, pristine);
  check('关闭纸纹后同压力线芯均匀；取消草稿与试笔不影响画作', { ordinary });

  page = await fresh(); const boardPage = page;
  await importArtwork(page, await blankPaper());
  await rack(page); assert.equal(await pencilTiles(page).count(), 1);
  const chooser = page.waitForEvent('filechooser'); await page.locator('#brushRackImport').click(); await (await chooser).setFiles(presetFile);
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已导入'));
  await pencilTiles(page).nth(1).click(); const startDocument = (await artwork(page)).data;
  assert.deepEqual(leafPixels(startDocument), new Uint8ClampedArray(width * height * 4));
  const board = page.locator('#board'), { scale, coords: onBoard } = await boardCoords(page);
  const boardClient = await page.context().newCDPSession(page);
  const readBoard = async () => leafPixels((await artwork(boardPage)).data);
  const formal = await bands(page, boardClient, onBoard, readBoard); check('正式笔刷导入后，图层像素独立通过同组压力和叠画检查', formal.measurements);
  check('两处对应的纸纹按文档像素一致，不只是平均浓度接近', { ...compareCores(trial.pixels, formal.pixels), scale });
  const finished = await artwork(page);
  await stroke(boardClient, onBoard, 33, 0.75, board); assert.deepEqual((await artwork(page)).data, finished.data);
  await page.locator('#undoButton').click(); const beforeRamp = await readBoard(); assert.deepEqual(band(beforeRamp, rows.ramp), { mean: 0, exposed: 1, deviation: 0 });
  assert.deepEqual(band(beforeRamp, rows.overlay), formal.measurements.overlay);
  await page.locator('#redoButton').click(); assert.deepEqual((await artwork(page)).data, finished.data);
  const oraPath = resolve(out, 'graphite-paper.ora'); await writeFile(oraPath, finished.bytes);
  await page.mouse.move(10, 10); await page.screenshot({ path: resolve(out, 'board-ui.png') });
  page = await fresh(); await importArtwork(page, oraPath); assert.deepEqual((await artwork(page)).data, finished.data);
  check('取消、单步撤销重做、双图层 ORA 在新配置重开，逐字节一致', { oraSha256: sha(finished.bytes), layers: finished.data.nodes.map(layer => ({ id: layer.id, name: layer.name })) });
  const pngs = await Promise.all([trial.pixels, formal.pixels].map(async pixels => Buffer.from(await encodePngFromBytes(pixels, width, height))));
  await writeFile(resolve(out, 'trial-ink.png'), pngs[0]); await writeFile(resolve(out, 'board-ink.png'), pngs[1]); await sampleSheet(pngs);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.failure = String(error.stack || error); console.error(report.failure); process.exitCode = 1;
  if (page) await page.screenshot({ path: resolve(out, 'graphite-failure.png') }).catch(() => {});
} finally {
  await writeFile(resolve(out, 'graphite-results.json'), JSON.stringify(report, null, 2) + '\n'); await browser.close();
}
