// Black-box acceptance for the normal portable binary. Only its own isolated
// profile and generated copies of fixtures are opened, edited and saved.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve, basename, dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { APP_NS, INKSOUL_VERSION } from '../../src/config.ts';
import { nextPort, connectWebView } from './webview-session.mjs';
import { decode, merged, hash, copper } from './mask-project.mjs';
import { largeFixture } from './large-fixture.mjs';
import { openRack } from './brush-library-workflow.mjs';
import { brushTiles } from './graphite-replay.mjs';
import { frame } from './web-runner.mjs';
import { checkMask } from './transform-oracle.mjs';

const root = resolve(import.meta.dirname, '../..');
const out = resolve(process.env.QA_OUT || resolve(root, '../.cache/desktop-release'));
const cache = resolve(root, '../.cache/desktop-qa');
await Promise.all([out,cache].map(p => mkdir(p,{recursive:true})));
const scratch = await mkdtemp(resolve(cache, 'release-'));
const profile = resolve(scratch, 'profile');
const exe = resolve(process.env.INKSOUL_EXE || resolve(root, 'src-tauri/target/release/inksoul.exe'));
const meta = JSON.parse(await readFile(resolve(root, 'dist/build-meta.json'), 'utf8'));
assert(!meta.qa && meta.worker && meta.payloadHash);
const report = {version:INKSOUL_VERSION,sha256:hash(await readFile(exe)),build:meta.payloadHash,
  checks:[],errors:[],consoleErrors:[],externalRequests:[],workers:[],status:'failed'};
const pass = name => { report.checks.push(name); console.log('PASS',name); };
let page, browser, proc;
const shot = name => page.screenshot({path:resolve(out,name+'.png'),animations:'disabled'});
const native = (file,...args) => {
  assert.equal(proc.exitCode, null);
  assert.equal(proc.signalCode, null);
  execFileSync('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File',
    resolve(import.meta.dirname,file+'.ps1'),'-AppProcessId',String(proc.pid),'-ExecutablePath',exe,...args],
    {windowsHide:true,encoding:'utf8',timeout:23000});
};
async function launch(first=false) {
  const port = await nextPort();
  proc = spawn(exe, [], {cwd:dirname(exe),windowsHide:true,stdio:'ignore',
    env:{...process.env, WEBVIEW2_USER_DATA_FOLDER:profile,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port}});
  browser = await connectWebView(proc,port);
  const context = browser.contexts()[0];
  page = context.pages()[0] || await context.waitForEvent('page');
  page.setDefaultTimeout(22000);
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('console',msg=>{if(msg.type()==='error')report.consoleErrors.push(msg.text());});
  page.on('worker',w=>report.workers.push(basename(w.url())));
  context.on('request',r=>{
    const u = new URL(r.url());
    if (/^https?:$/.test(u.protocol) && !['tauri.localhost','ipc.localhost'].includes(u.hostname)) report.externalRequests.push(u.origin);
  });
  const ready = async () => {
    await page.waitForFunction(version=>document.querySelector('#versionLabel')?.textContent.includes(version)
      && document.querySelector('#desktopDocumentStatus')?.dataset.fileState==='unsaved', INKSOUL_VERSION);
    assert.equal(new URL(page.url()).origin, 'https://tauri.localhost');
    assert(!await page.evaluate(()=>'__wpProbe' in window));
  };
  await ready();
  if (first) {
    await page.evaluate(ns=>{
      localStorage.setItem(ns+':cache:boot-lang','zh'); localStorage.setItem(ns+':pref:lang','"zh"');
    },APP_NS);
    await page.reload(); await ready();
    const manifest = await page.evaluate(async()=>{
      const assets=await (await fetch('./desktop-assets.json')).json();
      const entries=assets.resources.filter(r=>r.path.startsWith('dist/') || r.path==='styles.css');
      for(const r of entries){
        const b=await (await fetch('./'+r.path)).arrayBuffer();
        const digest=await crypto.subtle.digest('SHA-256',b);
        r.actual=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
        r.probe=new TextDecoder().decode(b).includes('__wpProbe');
      }
      return { version:assets.version,entries };
    });
    assert.equal(manifest.version,INKSOUL_VERSION);
    assert.deepEqual(manifest.entries.map(r=>r.path).sort(),['dist/'+meta.entry,'dist/'+meta.worker,'styles.css'].sort());
    for(const item of manifest.entries){
      assert.equal(item.probe,false);assert.equal(item.actual,item.sha256);
      assert.equal(item.actual,hash(await readFile(resolve(root,item.path))));
    }
    report.resources=manifest.entries;
    report.noProbe=true;
    pass('Normal WebView2 loads the exact app and save worker, with no test hook in either resource');
  }
}
async function stop() {
  native('desktop-window','-Action','close');
  for(let i=0;i<130 && proc.exitCode===null;i++)await delay(100);
  assert.equal(proc.exitCode,0,'saved application did not exit cleanly');
  await browser.close().catch(()=>{});browser=null;
}
async function saved(path) {
  await page.waitForFunction(file=>{
    const target=document.querySelector('#desktopDocumentStatus');
    return target?.dataset.fileState==='saved' && target.textContent.includes(file);
  },basename(path));
  await frame(page);
}
async function open(path) {
  await page.keyboard.press('Control+o');
  native('native-file-dialog','-Action','choose','-FilePath',path);
  await saved(path);
  await page.getByRole('button',{name:/^(Keep editing|接着改|編集を続ける)$/}).click();
  await page.keyboard.press('0'); await frame(page);
}
async function saveAs(name) {
  const path=resolve(scratch,name+'.ora');
  await page.keyboard.press('Control+Shift+s');
  native('native-file-dialog','-Action','choose','-FilePath',path);
  await saved(path);
  return path;
}
async function overwrite(path) {
  assert.equal(await page.locator('#desktopDocumentStatus').getAttribute('data-file-state'),'unsaved');
  await page.keyboard.press('Control+s');
  await saved(path);
}
const tree=nodes=>hash(JSON.stringify(nodes,(_,v)=>ArrayBuffer.isView(v)?hash(v):v));
async function snapshot(path) {
  const bytes=await readFile(path), doc=await decode(bytes);
  return {doc,tree:tree(doc.nodes),composite:hash(await merged(bytes)),file:hash(bytes)};
}
function exact(a,b) {
  assert.equal(a.tree,b.tree,'layer IDs, order, pixels, masks and attributes');
  assert.equal(a.composite,b.composite,'merged pixels');
}
try {
  await launch(true);
  const source=resolve(root,'test/fixtures/inksoul/ginkgo-rotated-180.ora');
  const input=resolve(scratch,'银杏 原画.ora');
  await copyFile(source,input);
  const fixture=await snapshot(input);
  assert.equal(fixture.file,'dd9062168a61aac858d8e0c78a5fc56728ba5a537b5515c278de108ec6f9c40a');
  await open(input);
  const current=await saveAs('银杏 练习');
  const before=await snapshot(current);
  exact(before,fixture);
  pass('Native Open and Save As retain the reference composition and layered data');
  if (!await page.locator('#layersList').isVisible())await page.locator('#layersButton').click();
  const copperRow=()=>page.locator('.layer-row').filter({has:page.getByText('铜色',{exact:true})});
  await copperRow().locator('.mask-thumb').click();await page.locator('#maskPaintBar').waitFor();
  const panel=await page.locator('#layersPanel').boundingBox();
  const rail=await page.locator('#leftSidebar').boundingBox();
  assert(panel.x>rail.x+rail.width);
  assert(await page.locator('#sizeSlider').evaluate(el=>{
    const r=el.getBoundingClientRect();
    return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
  }));
  pass('The default layer panel leaves the brush-size control accessible');
  await openRack(page);
  await brushTiles(page,'平涂').first().waitFor();
  await frame(page);await shot('rack');
  await brushTiles(page,'平涂').first().click();await frame(page);
  const board=await page.locator('#board').boundingBox();
  const scale=Math.min((board.width-48)/640,(board.height-48)/640);
  const x=n=>Math.round(board.x+board.width/2+(n-320)*scale);
  const y=n=>Math.round(board.y+board.height/2+(n-320)*scale);
  await page.mouse.move(x(210),y(220));await page.mouse.down();
  await page.mouse.move(x(310),y(270),{steps:24});await frame(page);
  await shot('mask-live');
  await page.mouse.up();await page.mouse.move(1,1);await frame(page);
  await overwrite(current);
  const painted=await snapshot(current);
  const oldMask=copper(before.doc).mask, newMask=copper(painted.doc).mask;
  const allowed=structuredClone(before.doc);copper(allowed).mask=newMask;
  assert.equal(tree(allowed.nodes),painted.tree);
  let changed=0;
  for(let i=0;i<oldMask.length;i++){
    assert(newMask[i]<=oldMask[i]);
    if(newMask[i]!==oldMask[i])changed++;
  }
  assert(changed>0);
  assert.notEqual(painted.composite,before.composite);
  report.mask={source:fixture.file,changed,tree:painted.tree,before:before.composite,after:painted.composite,mask:hash(newMask)};
  pass('An actual brush stroke changes only the target mask and its composite on disk');
  await page.keyboard.press('Control+z');await frame(page);
  await overwrite(current);exact(await snapshot(current),before);
  await page.keyboard.press('Control+Shift+z');await frame(page);
  await overwrite(current);exact(await snapshot(current),painted);
  assert.equal(hash(await readFile(input)),fixture.file);
  await shot('mask-saved');
  pass('Undo and redo followed by Ctrl+S preserve exact layers and leave the original untouched');
  await stop();await launch();
  await open(current);
  const savedCopy=await saveAs('银杏 重开');
  const reopened=await snapshot(savedCopy);exact(reopened,painted);
  await copyFile(savedCopy,resolve(out,'ginkgo-mask.ora'));
  report.oraSha256=reopened.file;report.nativeReopen=true;
  await shot('reopened');
  pass('Native reopen in a new application process restores all mask bytes, IDs, attributes and merged pixels');
  const spin=resolve(scratch,'银杏 旋转.ora');
  await copyFile(resolve(root,'test/fixtures/inksoul/ginkgo-selection.ora'),spin);
  const originalSpin=await snapshot(spin);
  await open(spin);
  if (!await page.locator('#layersList').isVisible())await page.locator('#layersButton').click();
  if(!await copperRow().evaluate(el=>el.classList.contains('active')))await copperRow().locator('.layer-name').click();
  await page.locator('#layersButton').click();
  await page.keyboard.press('l');await page.locator('#lassoTransformBtn').click();await frame(page);
  assert.equal(await page.locator('#lassoLinkMasksBtn').getAttribute('aria-pressed'),'true');
  const bounds=await page.locator('#board').boundingBox();
  const k=Math.min(bounds.width-48,bounds.height-48)/640;
  const centerX=bounds.x+bounds.width/2-145*k, centerY=bounds.y+bounds.height/2-58.5*k;
  const sx=Math.round(centerX), sy=Math.round(centerY+199.5*k+28);
  const top=Math.round(centerY-199.5*k-28);
  assert(await page.evaluate(({sx,top})=>!!document.elementFromPoint(sx,top)?.closest('#lassoToolbarStack'),{sx,top}));
  await shot('rotate-handle');
  const dx=Math.round(-93*k),dy=Math.round(-35*k);
  const theta=Math.atan2(sy+dy-centerY,sx+dx-centerX)-Math.atan2(sy-centerY,sx-centerX);
  await page.mouse.move(sx,sy);await page.mouse.down();
  await page.mouse.move(sx+dx,sy+dy,{steps:12});await page.mouse.up();await frame(page);
  await shot('rotation');
  await page.locator('#lassoCommitBtn').click();await frame(page);
  const spun=await snapshot(await saveAs('自由旋转 结果'));
  const rotation=checkMask(copper(originalSpin.doc).mask,copper(spun.doc).mask,'rotation',false,0,0,false,theta);
  report.rotation={angle:theta*180/Math.PI,...rotation};
  console.log(report.rotation);
  assert.equal(rotation.mismatch,0);assert(rotation.changed>0);
  assert.equal(hash(await readFile(spin)),originalSpin.file);
  pass('The rotation handle avoids the toolbar and all 409600 saved mask pixels match an independent inverse rotation');
  const large=await largeFixture(scratch,4);
  await open(large);
  const largeOut=await saveAs('4096 四蒙版');
  const a=await decode(await readFile(large)),b=await decode(await readFile(largeOut));
  assert.equal(tree(a.nodes),tree(b.nodes));assert.equal(b.width,4096);assert.equal(b.height,4096);
  assert.equal(b.nodes.filter(n=>n.mask?.length===4096*4096).length,4);
  assert(report.workers.includes(meta.worker),'save worker not observed in production');
  report.large={side:4096,masks:4,tree:tree(a.nodes),worker:meta.worker};
  pass('The bundled worker saves a 4096 square drawing with four full masks and exact original layer data');
  await stop();
  for(const errors of [report.errors,report.consoleErrors,report.externalRequests])assert.deepEqual(errors,[]);
  pass('No application errors, console errors or external requests during the observed workflow');
  report.status='passed';
} catch(error) {
  report.failure=error.stack;console.error(error);
  if(page) {
    await shot('failure').catch(()=>{});
    console.error(await page.locator('#desktopDocumentStatus').innerText({timeout:500}).catch(()=>null));
  }
  process.exitCode=1;
} finally {
  await browser?.close().catch(()=>{});
  if(proc && proc.exitCode===null && proc.signalCode===null)proc.kill();
  await writeFile(resolve(out,'desktop-release.json'),JSON.stringify(report,null,2)+'\n');
}
