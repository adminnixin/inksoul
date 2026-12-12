import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { installDomParserShim } from '../xml-shim.mjs';
import { APP_NS, INKSOUL_VERSION } from '../../src/config.ts';
import { resolveBrush } from '../../src/common/resolved-brush.ts';
import { decodeOraToPainting, encodeDocToOra, paintingDataToEncodeDoc } from '../../src/backend/ora.ts';
import { encodePngFromBytes, decodePngToBytes } from '../../src/backend/png-codec.ts';
import { brushTiles, width, height } from './graphite-replay.mjs';
import { specs, checkBrushLibrary, openRack } from './brush-library-workflow.mjs';

installDomParserShim();
const app = resolve(import.meta.dirname, '../..');
const out = resolve(process.env.QA_OUT || resolve(app, '../.cache/m3-6-replay'));
await mkdir(out, { recursive: true });
const report = { version: INKSOUL_VERSION, checks: [], errors: [], externalRequests: [] };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const gallery = resolve(out, 'brush-library.ora');
let browser, preview, page, url;

async function newPage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN', serviceWorkers: 'block', ...options });
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => report.errors.push(e.message));
  p.on('request', req => {
    if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== new URL(url).origin) report.externalRequests.push(req.url());
  });
  return p;
}

async function ready(p) {
  await p.goto(url);
  await p.waitForFunction(v => window.__wpProbe?.session.home && document.querySelector('#versionLabel')?.textContent.includes(v), INKSOUL_VERSION);
}

async function snapshot(p) {
  const b64 = await p.evaluate(async () => new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer()).toBase64());
  return (await decodeOraToPainting(new Blob([Buffer.from(b64, 'base64')]))).data;
}

const uses = [
  ['铅笔','起稿，轻轻搭出形体'], ['材质铅笔','用压力填深纸纹'], ['细芯铅笔','细排线与局部暗面'], ['柳炭条','侧锋铺出宽而松的调子'],
  ['扁头粉彩','叠带颗粒的色块'], ['勾线','用笔压收放轮廓'], ['固定勾线','保持轮廓线宽'], ['针管笔','细而匀的结构线'],
  ['平尖书写笔','转动行笔方向，切换粗细'], ['点描笔','沿轨迹布下间隔圆点'], ['像素笔','逐像素修饰边缘'], ['侧锋扁笔','随笔身倾斜改变笔锋'],
  ['平涂','大面积铺底色'], ['刷子','用狭长笔锋扫出宽窄面'], ['斜头马克笔','让半透明色带交叠'], ['干擦排刷','扫出带纸纹的窄锋'],
  ['湿边水彩','透明中心与积色外沿'], ['透明罩染笔','逐层加深大块阴影'], ['喷枪笔','柔化小范围边缘'], ['喷枪','大范围柔和过渡'],
];

async function makeGallery(swatches) {
  const plate = await browser.newPage({ viewport: { width: 1420, height: 1300 }, deviceScaleFactor: 1 });
  await plate.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;color:#283d43;background:#f5f2e9;font:16px "Microsoft YaHei UI",sans-serif}
    article{width:1420px;padding:30px 34px}header{border-top:3px solid #406976;padding:15px 0;display:flex;align-items:baseline;gap:24px}
    h1{font-size:31px;letter-spacing:.06em;margin:0}header p,small{color:#54696d}header p{margin:0}
    section{display:grid;grid-template-columns:repeat(4,320px);justify-content:space-between;row-gap:17px}
    figure{margin:0;min-width:0;border-top:1px solid #b5c0bb}h2{font-size:18px;margin:9px 0 7px}
    small{float:right;font-size:13px;font-weight:400}img{display:block;width:320px;height:144px}
    .paper{background:#fffdf6}figcaption{margin-top:5px;color:#455a60;font-size:14px}
  </style><article><header><h1>墨魂 · 绘画笔样</h1><p>20 支出厂画笔　同色、原始笔径　／　笔压从左到右 18% → 90%</p></header><section></section></article></html>`);
  const pictures = [];
  for (const [name, use] of uses) {
    const { preset, rgba } = swatches.get(name);
    const png = Buffer.from(await encodePngFromBytes(rgba, width, height));
    pictures.push({ name, use, size: preset.args.size, uri: 'data:image/png;base64,' + png.toString('base64') });
  }
  await plate.evaluate(async items => {
    for (const item of items) {
      const figure = document.createElement('figure'), title = document.createElement('h2'), size = document.createElement('small');
      const paper = document.createElement('div'), image = new Image(), caption = document.createElement('figcaption');
      title.textContent = item.name; size.textContent = item.size + ' px'; title.append(size);
      paper.className = 'paper'; image.src = item.uri; paper.append(image); caption.textContent = item.use;
      figure.append(title, paper, caption); document.querySelector('section').append(figure);
    }
    await Promise.all(Array.from(document.images, img => img.decode())); await document.fonts.ready;
  }, pictures);
  const article = plate.locator('article');
  await article.screenshot({ path: resolve(out, 'brush-library.png') });
  const positions = await plate.locator('img').evaluateAll(images => images.map(img => {
    const r = img.getBoundingClientRect(); img.style.visibility = 'hidden'; return [Math.round(r.x), Math.round(r.y)];
  }));
  const paper = await decodePngToBytes(await article.screenshot());
  const props = { visible: true, opacity: 1, mode: 'source-over', clippingMask: false, lockAlpha: false };
  const nodes = [{ ...props, id: 1, name: '纸张与笔名', pixels: { rect: { x: 0, y: 0, w: paper.w, h: paper.h }, bytes: paper.data } }];
  for (const [index, [name]] of uses.entries()) {
    const { rect, bytes } = swatches.get(name).pixels;
    const [x, y] = positions[index];
    nodes.push({ ...props, id: index + 2, name, pixels: { rect: { ...rect, x: x + rect.x, y: y + rect.y }, bytes } });
  }
  const blob = await encodeDocToOra(paintingDataToEncodeDoc({ width: paper.w, height: paper.h, activeId: 2, nodes }), { wroteWith: 'InkSoul ' + INKSOUL_VERSION });
  const bytes = Buffer.from(await blob.arrayBuffer());
  await writeFile(gallery, bytes); report.oraSha256 = hash(bytes);
  await plate.close();
  return (await decodeOraToPainting(blob)).data;
}

async function storedRack(p) {
  return p.evaluate(ns => new Promise((resolve, reject) => {
    const req = indexedDB.open(ns + '.device-rack');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result, read = db.transaction('slot').objectStore('slot').get('rack');
      read.onsuccess = () => { resolve(read.result.items); db.close(); };
      read.onerror = () => { reject(read.error); db.close(); };
    };
  }), APP_NS);
}

async function upgrade() {
  page = await newPage();
  const old = specs.filter(s => s.args.folder === '我的常用' && s.id !== 'default-eraser-soft');
  await page.route('**/builtin-brushes.json', r => r.fulfill({ json: old }));
  await ready(page); await openRack(page);
  const pencil = brushTiles(page, '铅笔');
  await pencil.hover(); await pencil.getByTitle('编辑').click();
  await page.locator('#bs-name').fill('稿纸铅笔'); await page.locator('#bs-folder').fill('私人笔盒');
  await page.locator('#bs-paperGrain').click(); await page.locator('#brushSettingsSave').click();
  await openRack(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#brushRackImport').click();
  await (await chooser).setFiles(resolve(import.meta.dirname, '../fixtures/inksoul/watercolor-brush.json'));
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已导入'));
  const before = await storedRack(page);
  const edited = before.find(b => b.id === 'default-brush-pencil');
  assert.equal(edited.value.name, '稿纸铅笔'); assert.equal(edited.value.folder, '私人笔盒');
  assert.equal(edited.value.shape.paperGrain, true);
  await page.unroute('**/builtin-brushes.json'); await ready(page);
  await openRack(page);
  assert.equal(await page.getByRole('button', { name: '线描', exact: true }).count(), 0);
  await page.locator('#brushRackAddMissing').click();
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已补齐 9 支'));
  const after = await storedRack(page);
  assert.equal(after.length, before.length + 9);
  for (const row of before.filter(item => item.id !== '.meta')) assert.deepEqual(after.find(item => item.id === row.id), row);
  const metaBefore = before.find(item => item.id === '.meta').value, metaAfter = after.find(item => item.id === '.meta').value;
  assert.deepEqual(metaAfter.folderOrder.slice(0, metaBefore.folderOrder.length), metaBefore.folderOrder);
  for (const folder of metaBefore.folderOrder) assert.deepEqual(metaAfter.order[folder], metaBefore.order[folder]);
  assert(!after.some(item => item.id === 'default-eraser-soft'));
  await page.locator('#brushRackAddMissing').click();
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已齐全'));
  assert.deepEqual(await storedRack(page), after);
  await ready(page); await openRack(page); assert.deepEqual(await storedRack(page), after);
  await page.getByRole('button', { name: '上色', exact: true }).click();
  const marker = brushTiles(page, '斜头马克笔');
  await marker.hover(); await marker.getByTitle('编辑').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出此笔为 JSON 文件' }).click();
  const file = resolve(out, 'chisel-marker.json');
  await (await download).saveAs(file);
  await page.locator('#brushSettingsCancel').click(); await openRack(page);
  const input = page.waitForEvent('filechooser'); await page.locator('#brushRackImport').click(); await (await input).setFiles(file);
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已导入'));
  const brushes = await storedRack(page);
  const copies = brushes.filter(b => b.value.name === '斜头马克笔');
  assert.equal(copies.length, 2);
  const clean = ({id, creation_time, ...rest}) => rest;
  const original = copies.find(b => b.id === 'default-brush-chisel-marker').value;
  const imported = copies.find(b => b.id !== original.id).value;
  assert.deepEqual(clean(imported), clean(JSON.parse(await readFile(file))));
  assert.deepEqual(resolveBrush({ preset: original }), resolveBrush({ preset: imported }));
  await page.locator('#brushRackClose').click();
  await page.locator('#menuButton').click(); await page.locator('[data-menu-tab="settings"]').click();
  await page.locator('#menuThemeBtn').click(); await page.getByText('夜', { exact: true }).last().click();
  if (await page.locator('#menuButton').getAttribute('aria-expanded') === 'true') await page.locator('#menuButton').click();
  await page.setViewportSize({ width: 320, height: 820 }); await openRack(page);
  await page.getByRole('button', { name: '线描', exact: true }).click();
  for (const loc of [page.locator('#brushRackAddMissing'), page.locator('#brushRackClose'), brushTiles(page, '针管笔')]) {
    const box = await loc.boundingBox(); assert(box && box.x >= 0 && box.x + box.width <= 320);
  }
  await page.screenshot({ path: resolve(out, 'rack-night-320.png') });
  await brushTiles(page, '针管笔').click(); assert(!await page.locator('#brushRackSheet').isVisible());
  report.checks.push('0.8 rack with renamed and moved factory brush and imported preset, append nine, preserve existing rows and order, repeat and reload',
    'new preset JSON export and reimport retains all brush settings', '320px night rack, tool selection and return to artwork');
  return before;
}

async function legacyOrderAndRetry(items) {
  page = await newPage(); await ready(page); await openRack(page);
  await page.locator('#brushRackAddMissing').click();
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已齐全'));
  const legacy = items.filter(row => row.id !== '.meta');
  await page.evaluate(({ ns, items }) => new Promise((done, fail) => {
    const req = indexedDB.open(ns + '.device-rack');
    req.onerror = () => fail(req.error);
    req.onsuccess = () => {
      const db = req.result, tx = db.transaction('slot', 'readwrite');
      tx.objectStore('slot').put({ items }, 'rack');
      tx.oncomplete = () => { db.close(); done(); }; tx.onabort = () => fail(tx.error);
    };
  }), { ns: APP_NS, items: legacy });
  await ready(page); await openRack(page);
  const folders = page.locator('.brush-rack-folder');
  const prior = await folders.allTextContents(); assert(prior.includes('私人笔盒'));
  await page.evaluate(ns => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(...args) {
      if (this.transaction.db.name === ns + '.device-rack') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('QA transient quota failure', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  }, APP_NS);
  await page.locator('#brushRackAddMissing').click();
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('尚未写入本机'));
  assert.deepEqual(await storedRack(page), legacy);
  assert.deepEqual(await folders.allTextContents(), [...prior, '素描', '线描', '上色']);
  await page.locator('#brushRackAddMissing').click();
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已齐全'));
  await ready(page); await openRack(page);
  assert.deepEqual(await folders.allTextContents(), [...prior, '素描', '线描', '上色']);
  const saved = await storedRack(page);
  assert.equal(saved.length, legacy.length + 10);
  for (const entry of legacy) assert.deepEqual(saved.find(b => b.id === entry.id), entry);
  report.checks.push('legacy rack without sort metadata keeps its display order; transient quota error leaves disk intact and retry persists nine brushes once');
}

try {
  const allocator = createServer(); allocator.listen(0, '127.0.0.1'); await once(allocator, 'listening');
  const port = allocator.address().port; await new Promise(done => allocator.close(done));
  preview = spawn(process.execPath, ['scripts/dev-server.mjs','--qa'], { cwd: app, env: { ...process.env, PORT: String(port) }, windowsHide: true });
  await Promise.race([once(preview.stdout, 'data'), once(preview, 'exit').then(([code]) => { throw new Error('Preview exited ' + code); })]);
  url = 'http://127.0.0.1:' + port + '/';
  browser = await chromium.launch({ channel: 'msedge', headless: true }); report.browser = browser.version();
  page = await newPage(); await ready(page);
  const swatches = new Map();
  const { samples } = await checkBrushLibrary(page, () => snapshot(page), (preset, rgba, pixels) => swatches.set(preset.name, { preset, rgba, pixels }));
  report.samples = samples;
  report.checks.push('20 distinct factory marks via rack selection, pen pressure ramp, exact undo and redo on the document layer');
  const expected = await makeGallery(swatches);
  page = await newPage(); await ready(page);
  await page.locator('#oraFileInput').setInputFiles(gallery);
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  assert.deepEqual(await snapshot(page), expected);
  report.checks.push('21-layer swatch sheet reopens from ORA in a fresh profile with exact named layers, IDs and pixels');
  await legacyOrderAndRetry(await upgrade());
  assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []);
  report.status = 'passed'; console.log('PASS', report.checks);
} catch (error) {
  report.status = 'failed'; report.failure = String(error.stack); console.error(error); process.exitCode = 1;
  if (page) await page.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {});
} finally {
  await browser?.close(); preview?.kill();
  await writeFile(resolve(out, 'brush-library-results.json'), JSON.stringify(report, null, 2) + '\n');
}
