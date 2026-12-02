// Browser acceptance for M1.1. A temporary browser context contains only synthetic data.
// Usage: PORT=4321 npm run dev in another terminal, then node test/inksoul-qa/product-smoke.mjs
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { APP_NS, APP_NAME, INKSOUL_VERSION } from '../../src/config.ts';
import { ensureZipLoaded } from '../zip-node.mjs';
import { installDomParserShim } from '../xml-shim.mjs';
const base = process.env.QA_URL || 'http://127.0.0.1:4321/';
const out = resolve(process.env.QA_OUT || resolve(import.meta.dirname, '../../../artifacts/m1-1'));
await mkdir(out, {recursive: true});
const report = { browser: '', fileWorkflow: 'Browser file input and download fallback; native file pickers are not exercised.', checks: [], externalRequests: [], errors: [], screenshots: [] };
const check = (name, detail = {}) => { report.checks.push({name, ...detail}); console.log('PASS', name); };
const browser = await chromium.launch({channel:'msedge', headless:true});
report.browser = browser.version();
const context = await browser.newContext({locale:'zh-CN', viewport:{width:1440,height:960}, acceptDownloads:true, colorScheme:'light'});
context.on('request', r => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(base).origin) report.externalRequests.push(r.url()); });
const page = await context.newPage();
page.on('pageerror', e => report.errors.push(e.message));
page.setDefaultTimeout(12000);
const shot = async (name, target = page) => { await target.screenshot({path:resolve(out,name), fullPage:true, animations:'disabled'}); report.screenshots.push(name); };
const ready = async p => { await p.waitForFunction(version => window.__wpProbe && document.getElementById('versionLabel')?.textContent.includes(version), INKSOUL_VERSION); };
const menu = async tab => { if (await page.locator('#menuButton').getAttribute('aria-expanded') !== 'true') await page.locator('#menuButton').click(); if (tab) await page.locator(`[data-menu-tab="${tab}"]`).click(); };
const fixture = resolve(import.meta.dirname,'../fixtures/inksoul/two-layer.ora');
const oldDbs = ['weebpaint', 'weebpaint.defaultStore', 'weebpaint-bd6cece69075d759.crash', 'unrelated-app'];
const oldKeys = {'weebpaint.boot.lang':'ja', 'weebpaint.boot.theme':'night', 'weebpaint-bd6cece69075d759:cache:boot-lang':'ja', 'weebpaint-bd6cece69075d759:pref:color-theme':'"night"', 'weebpaint.defaultStore.example':'upstream-data', 'unrelated-app':'keep'};
try {
  // Seed a separate origin document before any product code loads.
  await page.route('**/__inksoul_fixture__', r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Fixture</title>'}));
  await page.goto(base+'__inksoul_fixture__');
  await page.evaluate(async ({oldDbs,oldKeys,ns}) => {
    for (const [k,v] of Object.entries(oldKeys)) localStorage.setItem(k,v);
    for (const name of oldDbs) await new Promise((resolve,reject)=>{
      const r=indexedDB.open(name,1); r.onupgradeneeded=()=>r.result.createObjectStore('checkpoint-ring'); r.onerror=()=>reject(r.error);
      r.onsuccess=()=>{const db=r.result; const tx=db.transaction('checkpoint-ring','readwrite'); tx.objectStore('checkpoint-ring').put('keep:'+name,'proof'); tx.oncomplete=()=>{db.close();resolve();}; tx.onerror=()=>reject(tx.error);};
    });
    await caches.open('weebpaint-proof'); await caches.open('webpaint-proof'); await caches.open('unrelated-proof'); await caches.open('inksoul-proof');
    localStorage.setItem(ns+':qa-proof','delete-this-test-key');
  },{oldDbs,oldKeys,ns:APP_NS});
  await context.addInitScript(() => {
    window.showSaveFilePicker=undefined; window.showOpenFilePicker=undefined;
    window.__productAudit={idb:[],ls:[]};
    const open=indexedDB.open.bind(indexedDB), del=indexedDB.deleteDatabase.bind(indexedDB);
    indexedDB.open=(...a)=>{window.__productAudit.idb.push({op:'open',name:a[0]});return open(...a);};
    indexedDB.deleteDatabase=(...a)=>{window.__productAudit.idb.push({op:'delete',name:a[0]});return del(...a);};
    for (const method of ['getItem','setItem','removeItem']) {const fn=Storage.prototype[method]; Storage.prototype[method]=function(...a){window.__productAudit.ls.push({op:method,name:a[0]});return fn.apply(this,a);};}
  });
  await page.goto(base); await ready(page); await page.waitForTimeout(4200);
  assert.equal(await page.title(),APP_NAME);
  assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');
  assert.notEqual(await page.locator('html').getAttribute('data-theme'),'night');
  const bootAudit=await page.evaluate(()=>window.__productAudit);
  assert(bootAudit.idb.every(x=>x.name.startsWith(APP_NS+'.')),JSON.stringify(bootAudit.idb));
  assert(bootAudit.ls.every(x=>x.name.startsWith(APP_NS+':')||x.name.startsWith(APP_NS+'.')),JSON.stringify(bootAudit.ls));
  check('startup uses only InkSoul storage', {audit:bootAudit});
  await menu('file');
  assert.equal(await page.locator('.inksoul-identity').count(),1);
  await shot('menu-light.png');
  await page.locator('#menuConnectGallery').click();
  const connect=await page.locator('#cloudAccountPopup').innerText();
  assert(!/OneDrive|weebpaint\.com|登录/.test(connect),connect);
  assert(connect.includes('本地文件夹'),connect);
  await shot('local-folder-menu.png'); await page.keyboard.press('Escape');
  check('local folder entry available and upstream cloud entry absent');
  await menu('settings');
  assert.equal(await page.locator('#menuGenAI').isVisible(),false);
  assert.equal(await page.locator('#menuInstallApp').isVisible(),false);
  await page.locator('#menuAboutInkSoul').click();
  assert((await page.locator('#readmeBody').innerText()).includes('旧版的设置'));
  await shot('about-light.png'); await page.locator('#readmeClose').click();
  check('about panel describes local mode, M0 import and license');
  await menu('settings'); await page.locator('#menuThemeBtn').click(); await page.getByText('夜',{exact:true}).click();
  assert.equal(await page.evaluate(ns=>localStorage.getItem(ns+':pref:color-theme'),APP_NS),'"night"');
  await page.reload(); await ready(page);
  assert.equal(await page.locator('html').getAttribute('data-theme'),'night');
  await menu('settings'); await shot('menu-dark.png');
  check('theme persists in InkSoul namespace across reload');
  await page.setViewportSize({width:390,height:844}); await page.locator('#menuAboutInkSoul').click();
  await shot('about-390.png');
  const narrow=await page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth,rect:document.getElementById('readmeSheet').getBoundingClientRect().toJSON()}));
  assert(narrow.scroll<=narrow.viewport+1 && narrow.rect.left>=0 && narrow.rect.right<=narrow.viewport+1,JSON.stringify(narrow));
  check('390px about panel fits viewport',narrow);
  await page.locator('#readmeClose').click(); await page.setViewportSize({width:1440,height:960});
  await page.locator('#oraFileInput').setInputFiles(fixture);
  await page.waitForFunction(()=>window.__wpProbe.session.dirty && window.__wpProbe.session.home?.kind==='transient');
  await page.locator('#layersButton').click(); await shot('imported-two-layer.png');
  await page.locator('#layersPanelClose').click(); await menu('file');
  await page.locator('#menuExportImage').click();
  const downloadP=page.waitForEvent('download'); await page.getByRole('button',{name:'存为本地 .ora 文件',exact:true}).click();
  const download=await downloadP; const exportedPath=resolve(out,'ui-two-layer-m1.ora'); await download.saveAs(exportedPath);
  ensureZipLoaded(); installDomParserShim();
  const {decodeOraToPainting}=await import('../../src/backend/ora.ts');
  const decode=async bytes=>(await decodeOraToPainting(new Blob([bytes]))).data;
  const originalData=await decode(await readFile(fixture)); const exported=await readFile(exportedPath);
  assert.deepEqual(await decode(exported),originalData);
  check('UI import and download preserve all layer pixels and metadata',{bytes:exported.length,sha256:createHash('sha256').update(exported).digest('hex')});
  const snapshot=async ()=>decode(new Uint8Array(await page.evaluate(async()=>Array.from(new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer())))));
  const beforeStroke=await snapshot();
  await page.mouse.move(580,430); await page.mouse.down(); await page.mouse.move(780,510,{steps:16}); await page.mouse.up(); await page.mouse.move(20,20);
  const afterStroke=await snapshot(); assert.notDeepEqual(afterStroke,beforeStroke);
  await page.locator('#undoButton').click(); assert.deepEqual(await snapshot(),beforeStroke);
  await page.locator('#redoButton').click(); assert.deepEqual(await snapshot(),afterStroke);
  check('real pointer stroke, undo and redo preserve exact document data');
  // A fresh page/context reopens the actual downloaded file, not an in-memory export.
  const reopenedContext=await browser.newContext({locale:'zh-CN',viewport:{width:1440,height:960}});
  const reopened=await reopenedContext.newPage(); reopened.on('pageerror',e=>report.errors.push(e.message));
  await reopened.goto(base); await ready(reopened); await reopened.locator('#oraFileInput').setInputFiles(exportedPath);
  await reopened.waitForFunction(()=>window.__wpProbe.session.dirty);
  const reopenedBytes=await reopened.evaluate(async()=>Array.from(new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer())));
  assert.deepEqual(await decode(new Uint8Array(reopenedBytes)),originalData);
  await reopened.locator('#layersButton').click(); await shot('reopened-two-layer.png',reopened); await reopenedContext.close();
  check('downloaded project reopens in a fresh browser context');
  // Reset ONLY this disposable QA context, including its synthetic unsaved stroke.
  await page.bringToFront();
  await menu('dev'); await page.locator('#menuFactoryReset').click();
  await page.waitForFunction(()=>document.getElementById('genericSheet').hasAttribute('data-open'));
  await page.locator('#genericSheetConfirm').click();
  await page.locator('#genericSheetInput').fill('删除全部本地数据'); await page.locator('#genericSheetConfirm').click();
  await page.waitForFunction(()=>/已清空|被其他标签页占用/.test(document.getElementById('genericSheetMessage')?.textContent||''));
  const resetMessage=await page.locator('#genericSheetMessage').innerText();
  assert(resetMessage.includes('已清空'),resetMessage);
  await page.locator('#genericSheetConfirm').click(); await page.waitForTimeout(700); await ready(page);
  const remaining=await page.evaluate(async ({oldDbs,oldKeys,ns})=>{
    const values={}; for (const k of Object.keys(oldKeys)) values[k]=localStorage.getItem(k);
    const records={}; for (const name of oldDbs) records[name]=await new Promise((resolve,reject)=>{const r=indexedDB.open(name);r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result;const tx=db.transaction('checkpoint-ring','readonly');const get=tx.objectStore('checkpoint-ring').get('proof');get.onsuccess=()=>{records[name]=get.result;};tx.oncomplete=()=>{db.close();resolve(records[name]);};};});
    return {values,records,caches:await caches.keys(),testKey:localStorage.getItem(ns+':qa-proof')};
  },{oldDbs,oldKeys,ns:APP_NS});
  assert.deepEqual(remaining.values,oldKeys); for(const name of oldDbs) assert.equal(remaining.records[name],'keep:'+name);
  assert.equal(remaining.testKey,null); assert(!remaining.caches.includes('inksoul-proof')); assert(remaining.caches.includes('weebpaint-proof')&&remaining.caches.includes('webpaint-proof')&&remaining.caches.includes('unrelated-proof'));
  check('factory reset removes InkSoul test data and preserves upstream/unrelated data',remaining);
  assert.equal(report.externalRequests.length,0,report.externalRequests.join('\n')); assert.deepEqual(report.errors,[]);
  check('no external network requests or page errors throughout the main workflow');
  report.status='passed';
} catch(e) {
  report.status='failed'; report.failure=String(e.stack||e); console.error(e);
  report.uiState=await page.evaluate(()=>({sheet:document.getElementById('genericSheet').outerHTML,active:document.activeElement?.outerHTML,menu:document.getElementById('menuPanel').outerHTML.slice(0,400)})).catch(()=>null);
  await shot('failure.png').catch(()=>{}); process.exitCode=1;
} finally {
  await writeFile(resolve(out,'browser-acceptance.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
