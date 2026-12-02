import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { INKSOUL_VERSION } from '../../src/config.ts';
import { decodeOraToPainting } from '../../src/backend/ora.ts';
import { installDomParserShim } from '../xml-shim.mjs';
import { brushTiles } from './graphite-replay.mjs';
import { openRack } from './brush-library-workflow.mjs';
import { checkBarrel, checkBarrelEraser } from './barrel-workflow.mjs';

installDomParserShim();
const url = process.env.QA_URL || 'http://127.0.0.1:4317/';
const out = resolve(process.env.QA_OUT || resolve(import.meta.dirname, '../../../artifacts/m3-7'));
await mkdir(out, { recursive: true });
const report = { version: INKSOUL_VERSION, checks: [], errors: [], externalRequests: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
let page;
async function fresh() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN', serviceWorkers: 'block', acceptDownloads: true });
  page = await context.newPage(); page.setDefaultTimeout(9000);
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('request', req => {
    if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== new URL(url).origin) report.externalRequests.push(req.url());
  });
  await page.goto(url);
  await page.waitForFunction(v => window.__wpProbe?.session.home && document.querySelector('#versionLabel')?.textContent.includes(v), INKSOUL_VERSION);
}
const ora = async () => Buffer.from(await page.evaluate(async () => new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer()).toBase64()), 'base64');
const snapshot = async () => (await decodeOraToPainting(new Blob([await ora()]))).data;
async function comparePlate(result) {
  const plate = await browser.newPage({ viewport: { width: 970, height: 550 }, deviceScaleFactor: 1 });
  await plate.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;color:#45372d;background:#f5f1e8;font:16px "Microsoft YaHei UI",sans-serif}
    article{padding:30px 34px 34px}header{border-top:3px solid #875541;padding-top:14px;display:flex;align-items:baseline;gap:18px}
    h1{font-size:30px;margin:0}header small,p,figcaption{color:#67574d}p{line-height:1.7;margin:10px 0 20px}
    section{display:grid;grid-template-columns:1fr 1fr;gap:20px}figure{margin:0}h2{font-size:18px;margin:0 0 8px}
    img{width:100%;display:block;background:#fffdf7}figcaption{margin-top:10px;font-size:14px}
  </style><article><header><h1>旋锋书写笔</h1><small>墨魂 · M3.7</small></header>
    <p>笔压固定在 72%。上排从左到右转动 0°、45°、90°、359°。<br>下方两笔走同一条直线，第一笔握笔角度固定，第二笔逐渐旋转 90°。</p>
    <section><figure><h2>自由试画</h2><img><figcaption></figcaption></figure><figure><h2>正式画布</h2><img><figcaption></figcaption></figure></section></article>`);
  for (const [i, name] of ['trial', 'canvas'].entries()) {
    const image = Buffer.from(await readFile(resolve(out, 'barrel-' + name + '.png'))).toString('base64');
    const values = (i ? result.board : result.trial).turning;
    await plate.locator('figure').nth(i).evaluate(async (figure, { image, values }) => {
      const img = figure.querySelector('img'); img.src = 'data:image/png;base64,' + image; await img.decode();
      figure.querySelector('figcaption').textContent = '旋转行笔的有效宽度　' + values[0] + ' → ' + values[1] + ' px';
    }, { image, values });
  }
  await plate.locator('article').screenshot({ path: resolve(out, 'barrel-comparison.png') }); await plate.close();
}
try {
  await fresh(); report.browser = browser.version();
  report.measurements = await checkBarrel(page, snapshot, out, { exportBrush: true });
  report.checks.push('two surfaces, sample toggle, hover, fixed and rolling strokes, undo/redo');
  const bytes = await ora(), filename = resolve(out, 'barrel-paper.ora'), before = await snapshot();
  await writeFile(filename, bytes); report.oraSha256 = createHash('sha256').update(bytes).digest('hex');
  await fresh(); await page.locator('#oraFileInput').setInputFiles(filename);
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  assert.deepEqual(await snapshot(), before); report.checks.push('fresh profile ORA reopen matches layer identity, order and pixels');
  await openRack(page); await page.getByRole('button', { name: '线描', exact: true }).click();
  const chooser = page.waitForEvent('filechooser'); await page.locator('#brushRackImport').click();
  await (await chooser).setFiles(resolve(out, 'barrel-pen.json'));
  await page.waitForFunction(() => document.querySelector('#statusLabel').textContent.includes('已导入'));
  await page.reload(); await page.waitForFunction(() => window.__wpProbe?.session.home);
  await openRack(page); await page.getByRole('button', { name: '线描', exact: true }).click();
  const copy = brushTiles(page, '旋锋书写笔'); await copy.hover(); await copy.getByTitle('编辑').click();
  assert.equal(await page.locator('#bs-followTwist').getAttribute('aria-pressed'), 'true');
  await page.setViewportSize({ width: 320, height: 844 });
  const button = page.locator('#bs-followTwist'); await button.scrollIntoViewIfNeeded();
  for (const el of [button, page.locator('label[for="bs-followTwist"]'), page.locator('#bs-twist-help')]) {
    const box = await el.boundingBox(); assert(box && box.x >= 0 && box.x + box.width <= 320);
  }
  await page.screenshot({ path: resolve(out, 'barrel-settings-320.png') });
  await button.click(); await page.locator('#brushSettingsCancel').click();
  await openRack(page); await copy.getByTitle('编辑').click(); assert.equal(await button.getAttribute('aria-pressed'), 'true');
  report.checks.push('round-tripped JSON, retained option after reload, narrow settings and cancel');
  await fresh(); report.eraser = await checkBarrelEraser(page, snapshot, resolve(out, 'barrel-pen.json'));
  report.checks.push('elliptical eraser rotates on the trial and on an opaque artwork layer; undo and redo match the snapshots');
  await comparePlate(report.measurements);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []);
  report.status = 'passed'; console.log(JSON.stringify(report.measurements));
} catch (error) {
  report.status = 'failed'; report.failure = String(error.stack); console.error(error); process.exitCode = 1;
  if (page) await page.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {});
} finally { await browser.close(); await writeFile(resolve(out, 'barrel-results.json'), JSON.stringify(report, null, 2) + '\n'); }
