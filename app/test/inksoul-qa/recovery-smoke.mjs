// Validate the preserved M0 entry and download path in a disposable browser context.
import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { ensureZipLoaded } from '../zip-node.mjs';
import { installDomParserShim } from '../xml-shim.mjs';
const base=process.env.M0_QA_URL||'http://127.0.0.1:4322/';
const out=resolve(import.meta.dirname,'../../../artifacts/m1-1');
const saved=resolve(out,'source-before/app');
const hash=b=>createHash('sha256').update(b).digest('hex');
const report={checks:[],externalRequests:[]};
const currentEntry=await readFile(resolve(import.meta.dirname,'../../index.html'));
const oldHtml=await readFile(resolve(saved,'index.html'),'utf8');
const entry=oldHtml.match(/src="\.\/(dist\/weebpaint-[a-z0-9]+\.mjs)"/)[1];
for(const f of ['index.html','styles.css','theme-guard.js','manifest.webmanifest',entry]){
  const r=await fetch(base+f);assert.equal(r.status,200);
  assert.equal(hash(new Uint8Array(await r.arrayBuffer())),hash(await readFile(resolve(saved,f))),f);
  report.checks.push({file:f,sha256:hash(await readFile(resolve(saved,f)))});
}
for(const f of ['src/config.ts','.npmrc','artifacts/m1-1/source-before/app/src/config.ts','.qa/gl-smoke.html']) assert.equal((await fetch(base+f)).status,404,f);
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1280,height:900},acceptDownloads:true});
  context.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==new URL(base).origin)report.externalRequests.push(r.url());});
  await context.addInitScript(()=>{window.showSaveFilePicker=undefined;window.showOpenFilePicker=undefined;localStorage.setItem('weebpaint-bd6cece69075d759:pref:color-theme','"night"');});
  const p=await context.newPage();await p.goto(base);await p.waitForFunction(()=>window.__wpProbe);
  assert.equal(await p.title(),'WeebPaint');assert.equal(await p.locator('html').getAttribute('data-theme'),'night');
  await p.locator('#oraFileInput').setInputFiles(resolve(import.meta.dirname,'../fixtures/inksoul/two-layer.ora'));
  await p.waitForFunction(()=>window.__wpProbe.session.dirty);
  await p.locator('#menuButton').click();await p.locator('[data-menu-tab="file"]').click();await p.locator('#menuExportImage').click();
  const down=p.waitForEvent('download');await p.getByRole('button',{name:'存为本地 .ora 文件',exact:true}).click();
  const path=resolve(out,'m0-recovery-export.ora');await(await down).saveAs(path);
  ensureZipLoaded();installDomParserShim();const {decodeOraToPainting}=await import('../../src/backend/ora.ts');
  const data=async path=>(await decodeOraToPainting(new Blob([await readFile(path)]))).data;
  assert.deepEqual(await data(path),await data(resolve(import.meta.dirname,'../fixtures/inksoul/two-layer.ora')));
  await p.locator('#layersButton').click();await p.screenshot({path:resolve(out,'m0-recovery.png'),animations:'disabled'});
  assert.equal(hash(await readFile(resolve(import.meta.dirname,'../../index.html'))),hash(currentEntry));
  report.status='passed';report.browser=browser.version();report.projectSha256=hash(await readFile(path));
  console.log('PASS M0 shell bytes, storage identity, file export, source preservation and preview access boundaries');
}catch(e){report.status='failed';report.error=String(e.stack||e);process.exitCode=1;console.error(e);}
finally{await browser.close();await writeFile(resolve(out,'m0-recovery-validation.json'),JSON.stringify(report,null,2)+'\n');}
