import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { installDomParserShim } from '../xml-shim.mjs';
import { decodeOraToPainting } from '../../src/backend/ora.ts';
import { INKSOUL_VERSION } from '../../src/config.ts';
import { checkWatercolor } from './watercolor-workflow.mjs';
import { brushTiles, rack } from './graphite-replay.mjs';

installDomParserShim();
const app = resolve(import.meta.dirname, '../..'), out = resolve(process.env.QA_OUT || resolve(app, '../artifacts/m3-5'));
await mkdir(out, { recursive: true });
let preview, browser, page;
let url = process.env.QA_URL;
const report = { version: INKSOUL_VERSION, checks: [], errors: [], externalRequests: [], input: 'CDP pen replay' };
async function fresh(seedOldRack = false) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1, acceptDownloads: true, serviceWorkers: 'block' });
  if (seedOldRack) {
    const old = JSON.parse(await readFile(resolve(app, 'builtin-brushes.json'))).filter(spec => spec.id !== 'default-brush-watercolor');
    await context.route('**/builtin-brushes.json', route => route.fulfill({ json: old }));
  }
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('request', req => { const link = new URL(req.url()); if (/^https?:$/.test(link.protocol) && link.origin !== new URL(url).origin) report.externalRequests.push(link.href); });
  await page.goto(url);
  await page.waitForFunction(v => window.__wpProbe?.session.home && document.querySelector('#versionLabel')?.textContent.includes(v), INKSOUL_VERSION);
  return page;
}
async function artwork() {
  const bytes = Buffer.from(await page.evaluate(async () => Array.from(new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer()))));
  return { bytes, data: (await decodeOraToPainting(new Blob([bytes]))).data };
}

async function upgradeRack() {
  const old = await fresh(true), customName = '我的雾蓝铅笔', newName = '湿边水彩';
  await rack(old, '铅笔'); assert.equal(await brushTiles(old, newName).count(), 0);
  async function add(file, name) {
    const chooser = old.waitForEvent('filechooser'); await old.locator('#brushRackImport').click(); await (await chooser).setFiles(file);
    await brushTiles(old, name).first().waitFor({ state: 'visible' });
    await old.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已导入'));
  }
  const previous = { version: 1, minor: 1, patch: 0, id: 'user-old-graphite', name: customName, tool: 'brush', folder: '我的常用',
    size: { base: 19, max: 128 }, shape: { kind: 'round', hardness: 0.7, paperGrain: true }, compositeMode: 'wash' };
  await add({ name: 'old-pencil.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(previous)) }, customName);
  await old.locator('#brushRackClose').click(); await old.context().unroute('**/builtin-brushes.json');
  await old.reload(); await rack(old, customName);
  assert.equal(await brushTiles(old, newName).count(), 0);
  await add(resolve(out, 'watercolor-brush.json'), newName);
  await old.locator('#brushRackClose').click(); await old.reload(); await rack(old, customName);
  assert.equal(await brushTiles(old, newName).count(), 1);
  const tile = brushTiles(old, customName).first(); await tile.hover(); await tile.getByTitle('编辑', {exact:true}).click();
  assert.equal(await old.locator('#bs-paperGrain').getAttribute('aria-pressed'), 'true');
  assert.equal(await old.locator('#bs-composite').getAttribute('data-value'), 'wash');
  await old.context().close();
}

async function comparisonPlate() {
  const plate = await browser.newPage({ viewport: { width: 1040, height: 680 }, deviceScaleFactor: 1 });
  const sources = await Promise.all(['trial-ink.png', 'canvas-ink.png'].map(async file => 'data:image/png;base64,' + (await readFile(resolve(out, file))).toString('base64')));
  await plate.setContent(`<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><style>
    *{box-sizing:border-box}body{margin:0;color:#263e42;background:#f5f3ea;font-family:"Microsoft YaHei UI",sans-serif}article{padding:28px 34px 24px}
    header{border-top:3px solid #345a61;display:flex;align-items:baseline;gap:20px;padding-top:12px}h1{margin:0;font-size:34px;letter-spacing:.05em}
    header small,p,figcaption{color:#526567;font-size:15px}p{margin:9px 0 17px}.pair,.details{display:grid;grid-template-columns:1fr 1fr;gap:18px}
    figure{margin:0}h2{font-size:18px;margin:0 0 8px}figure img{display:block;width:100%;background:white}.details{margin-top:18px;padding-top:15px;border-top:1px solid #bdc7bc}
    canvas{background:white;width:100%;height:58px;image-rendering:pixelated;display:block}figcaption{font-size:14px;margin-top:8px}
  </style><article><header><h1>湿边水彩</h1><small>墨魂 · M3.5 笔样</small></header>
  <p>从上到下为轻压、重压和叠色。最下行左侧为一笔折返，右侧为抬笔后再叠一层。</p>
  <div class="pair"><figure><h2>试画纸</h2><img id="trial" alt="试画墨迹"></figure><figure><h2>正式画布</h2><img id="board" alt="正式图层墨迹"></figure></div>
  <div class="details"><figure><canvas id="rim" width="120" height="32"></canvas><figcaption>单笔局部。上下边缘积色，中心仍然透纸。</figcaption></figure>
  <figure><canvas id="join" width="150" height="32"></canvas><figcaption>折返与叠染局部。抬笔再画，交叠处的蓝色更深。</figcaption></figure></div></article>`);
  await plate.evaluate(async ([trial, board]) => {
    document.querySelector('#trial').src = trial; const source = document.querySelector('#board'); source.src = board;
    await Promise.all(Array.from(document.images, img => img.decode()));
    document.querySelector('#rim').getContext('2d').drawImage(source, 110, 44, 120, 32, 0, 0, 120, 32);
    const ctx = document.querySelector('#join').getContext('2d');
    ctx.drawImage(source, 55, 88, 73, 32, 0, 0, 73, 32); ctx.drawImage(source, 200, 88, 73, 32, 77, 0, 73, 32);
  }, sources);
  await plate.locator('article').screenshot({ path: resolve(out, 'watercolor-comparison.png') }); await plate.close();
}

try {
  if (!url) {
    const allocator = createServer(); allocator.listen(0, '127.0.0.1'); await once(allocator, 'listening');
    const port = allocator.address().port; await new Promise(done => allocator.close(done));
    preview = spawn(process.execPath, ['scripts/dev-server.mjs','--qa'], { cwd: app, env: { ...process.env, PORT: String(port) }, windowsHide: true });
    await Promise.race([once(preview.stdout, 'data'), once(preview, 'exit').then(([code]) => { throw new Error('Preview exited ' + code); })]);
    url = 'http://127.0.0.1:' + port + '/';
  }
  browser = await chromium.launch({ channel: 'msedge', headless: true }); report.browser = browser.version();
  page = await fresh();
  report.watercolor = await checkWatercolor(page, async () => (await artwork()).data, out, { exchangePreset: true });
  report.checks.push('两处笔压、水痕边缘、前景色、折返与分笔叠染', '设置切换和预设界面导出导入', '取消、撤销与重做');
  const saved = await artwork(), filename = resolve(out, 'watercolor-paper.ora');
  await writeFile(filename, saved.bytes); report.oraSha256 = createHash('sha256').update(saved.bytes).digest('hex');
  page = await fresh(); await page.locator('#oraFileInput').setInputFiles(filename);
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  assert.deepEqual((await artwork()).data, saved.data); report.checks.push('在全新配置导入工程后，双图层及墨迹逐字节相同');
  await upgradeRack(); report.checks.push('模拟上一版笔架，单独导入水彩并重启后，原自定义材质铅笔的纸纹与重叠模式保留');
  await comparisonPlate(); assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []);
  report.status = 'passed'; console.log('PASS', JSON.stringify(report.watercolor));
} catch (error) {
  report.status = 'failed'; report.failure = String(error.stack || error); console.error(report.failure); process.exitCode = 1;
  if (page) await page.screenshot({ path: resolve(out, 'watercolor-failure.png') }).catch(() => {});
} finally {
  await browser?.close(); if (preview && preview.exitCode === null) preview.kill();
  await writeFile(resolve(out, 'watercolor-results.json'), JSON.stringify(report, null, 2) + '\n');
}
