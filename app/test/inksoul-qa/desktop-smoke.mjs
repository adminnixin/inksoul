// Tests a real packaged Tauri executable via its own WebView2, in a disposable profile.
// CDP is enabled only by this test process's environment, never in production config.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, basename, dirname } from 'node:path';
import { build } from 'esbuild';
import { createServer } from 'node:net';
import { APP_NS, INKSOUL_VERSION } from '../../src/config.ts';
import { ensureZipLoaded } from '../zip-node.mjs';
import { installDomParserShim } from '../xml-shim.mjs';

const root = resolve(import.meta.dirname, '../..');
const out = resolve(process.env.QA_OUT || resolve(root, '../artifacts/m1-4/desktop'));
const executable = resolve(process.env.INKSOUL_EXE || resolve(root, 'src-tauri/target/debug/inksoul.exe'));
await mkdir(out, {recursive:true});
await mkdir(resolve(root, '../.cache/desktop-qa'), {recursive:true});
const profile = await mkdtemp(resolve(root, '../.cache/desktop-qa/profile-'));
const server=createServer(); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=server.address().port; await new Promise(resolve=>server.close(resolve));
const report={version:INKSOUL_VERSION,executable,sha256:createHash('sha256').update(await readFile(executable)).digest('hex'),profile,checks:[],errors:[],externalRequests:[],consoleErrors:[],screenshots:[]};
const check=(name,detail={})=>{report.checks.push({name,...detail});console.log('PASS',name);};
let processHandle, browser, page;
const native=action=>JSON.parse(execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',resolve(import.meta.dirname,'desktop-window.ps1'),'-AppProcessId',String(processHandle.pid),'-ExecutablePath',executable,'-Action',action],{windowsHide:true,encoding:'utf8'}).trim());
const shot=async name=>{await page.screenshot({path:resolve(out,name),animations:'disabled'});report.screenshots.push(name);};
function chooseNativeFile(filePath) {
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve(import.meta.dirname, 'native-file-dialog.ps1'),
    '-AppProcessId', String(processHandle.pid), '-ExecutablePath', executable, '-Action', 'choose', '-FilePath', filePath], { windowsHide: true });
}
async function launch() {
  processHandle=spawn(executable,[],{cwd:dirname(executable),windowsHide:true,env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port}`},stdio:['ignore','pipe','pipe']});
  processHandle.stdout.on('data',d=>process.stdout.write(d)); processHandle.stderr.on('data',d=>process.stderr.write(d));
  for(let n=0;n<100;n++) {
    if(processHandle.exitCode!==null) throw new Error(`Desktop exited early: ${processHandle.exitCode}`);
    try { const r=await fetch(`http://127.0.0.1:${port}/json/version`); if(r.ok)break; } catch {}
    await new Promise(r=>setTimeout(r,250));
    if(n===99)throw new Error('Desktop CDP startup timeout');
  }
  browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context=browser.contexts()[0];
  // Browser FSA stays disabled: the desktop adapter must use its native picker.
  await context.addInitScript(()=>{window.showSaveFilePicker=undefined;window.showOpenFilePicker=undefined;});
  page=context.pages()[0] || await context.waitForEvent('page'); page.setDefaultTimeout(15000);
  page.on('pageerror',error=>report.errors.push(error.message));
  page.on('console',msg=>{if(msg.type()==='error')report.consoleErrors.push(msg.text());});
  context.on('request',r=>{const u=new URL(r.url());if(/^https?:$/.test(u.protocol)&&!['tauri.localhost','ipc.localhost'].includes(u.hostname))report.externalRequests.push(u.href);});
  await page.waitForFunction(version=>window.__wpProbe&&document.getElementById('versionLabel')?.textContent.includes(version),INKSOUL_VERSION);
  await page.evaluate(()=>{window.showSaveFilePicker=undefined;window.showOpenFilePicker=undefined;});
}
ensureZipLoaded(); installDomParserShim();
const {decodeOraToPainting}=await import('../../src/backend/ora.ts');
const decode=async bytes=>(await decodeOraToPainting(new Blob([bytes]))).data;
const snapshot=async()=>decode(new Uint8Array(await page.evaluate(async()=>Array.from(new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer())))));
const menu=async tab=>{if(await page.locator('#menuButton').getAttribute('aria-expanded')!=='true')await page.locator('#menuButton').click();await page.locator(`[data-menu-tab="${tab}"]`).click();};
try {
  await launch();
  // Reload before creating art so the network/console audit covers every boot resource.
  await page.reload();await page.waitForFunction(()=>window.__wpProbe);await page.waitForTimeout(1400);
  report.runtime=await page.evaluate(()=>{
    const canvas=document.createElement('canvas'),gl=canvas.getContext('webgl2');
    const ext=gl?.getExtension('WEBGL_debug_renderer_info');
    const data={url:location.href,userAgent:navigator.userAgent,secureContext:isSecureContext,renderer:gl?.getParameter(ext?ext.UNMASKED_RENDERER_WEBGL:gl.RENDERER),deployment:document.querySelector('meta[name="deployment"]')?.content,viewport:{width:innerWidth,height:innerHeight},scale:devicePixelRatio};
    gl?.getExtension('WEBGL_lose_context')?.loseContext();return data;
  });
  assert.equal(new URL(report.runtime.url).origin,'https://tauri.localhost');assert(report.runtime.secureContext);assert(report.runtime.renderer);assert.equal(report.runtime.deployment,'desktop');
  report.nativeWindow=native('inspect'); assert(report.nativeWindow.title.includes('InkSoul'));
  check('packaged executable starts its own secure WebView2 and WebGL2 without a preview server',report.runtime);
  const resources=await page.evaluate(async()=>{
    const m=await(await fetch('./desktop-assets.json')).json(), failures=[];
    for(const item of m.resources){const r=await fetch('./'+item.path);const b=await r.arrayBuffer();const h=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
      // Tauri injects its IPC bootstrap and CSP nonces into HTML at compile time.
      const valid=item.path==='index.html'?new DOMParser().parseFromString(new TextDecoder().decode(b),'text/html').querySelector('meta[name="deployment"]')?.content==='desktop':h===item.sha256;
      if(!r.ok||!valid)failures.push({path:item.path,status:r.status,hash:h});}
    await WebAssembly.compile(await(await fetch('./vendor/7z-wasm/7zz.wasm')).arrayBuffer());
    return {count:m.resources.length,exactHashCount:m.resources.length-1,html:'Tauri-transformed entry marker checked',failures,wasm:true};
  });
  assert.deepEqual(resources.failures,[]);check('all embedded runtime resources match their hashes and WebAssembly compiles',resources);
  const denied=await page.evaluate(async()=>{try{await window.__TAURI_INTERNALS__.invoke('plugin:window|set_title',{label:'main',title:'not allowed'});return false;}catch(e){return String(e);}});
  assert(typeof denied==='string'&&/not allowed|denied/i.test(denied),String(denied));check('ungranted native commands are rejected',{denied});
  await menu('settings');await page.locator('#menuAboutInkSoul').click();
  const help=await page.locator('#readmeBody').innerText();assert(/Desktop preview|桌面预览版|デスクトッププレビュー/.test(help));
  await shot('desktop-about.png');await page.locator('#readmeClose').click();
  check('desktop help identifies this milestone and its file-workflow limits');
  const fixture=resolve(root,'test/fixtures/inksoul/two-layer.ora');
  await page.locator('#oraFileInput').setInputFiles(fixture);await page.waitForFunction(()=>window.__wpProbe.session.dirty);
  const original=await decode(await readFile(fixture));assert.deepEqual(await snapshot(),original);
  check('real WebView2 file input imports the complete layered ORA document');
  const before=await snapshot(); const size=await page.evaluate(()=>({w:innerWidth,h:innerHeight}));
  await page.mouse.move(size.w*.43,size.h*.45);await page.mouse.down();await page.mouse.move(size.w*.59,size.h*.58,{steps:20});await page.mouse.up();await page.mouse.move(20,80);
  const after=await snapshot();assert.notDeepEqual(after,before);
  await page.keyboard.press('Control+z');assert.deepEqual(await snapshot(),before);
  await page.keyboard.press('Control+Shift+z');assert.deepEqual(await snapshot(),after);
  await page.keyboard.press('e');await page.waitForFunction(()=>window.__wpProbe.tool()==='eraser');
  await page.keyboard.press('b');await page.waitForFunction(()=>window.__wpProbe.tool()==='brush');
  await page.locator('#layersButton').click();await shot('desktop-painting.png');await page.locator('#layersPanelClose').click();
  check('pointer drawing, keyboard undo/redo and tool shortcuts work with exact pixel restoration');
  const timeOrigin=await page.evaluate(()=>performance.timeOrigin);
  for(const key of ['F5','Control+r','Control+Shift+r'])await page.keyboard.press(key);
  await page.waitForTimeout(500);assert.equal(await page.evaluate(()=>performance.timeOrigin),timeOrigin);assert.deepEqual(await snapshot(),after);
  check('browser reload shortcuts cannot discard the current desktop drawing');
  const fullscreen=()=>page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen',{label:'main'}));
  assert.equal(await fullscreen(),false);await page.keyboard.press('F11');await page.waitForFunction(async()=>await window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen',{label:'main'}));
  await page.keyboard.press('F11');await page.waitForFunction(async()=>!await window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen',{label:'main'}));
  assert.deepEqual(await snapshot(),after);check('F11 toggles the native fullscreen window without changing artwork');
  native('resize');await page.waitForTimeout(350);const resized=await page.evaluate(()=>({width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth}));assert(resized.scroll<=resized.width+1);await shot('desktop-resized.png');
  native('maximize');await page.waitForTimeout(350);native('restore');await page.waitForTimeout(350);assert.deepEqual(await snapshot(),after);
  check('native resize, maximize and restore keep the canvas usable and document intact',resized);
  // Export through the actual native picker (the browser fallback remains in product-smoke).
  const downloadDir=await mkdtemp(resolve(out,'downloads-'));
  const exported=resolve(downloadDir,'shell-regression.ora');
  await menu('file');await page.locator('#menuExportImage').click();
  await page.getByRole('button',{name:/\.ora/}).click();
  chooseNativeFile(exported);
  for(let n=0;n<100;n++){try{if((await readFile(exported)).length)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  await copyFile(exported,resolve(out,'desktop-ui-export.ora'));
  assert.deepEqual(await decode(await readFile(resolve(out,'desktop-ui-export.ora'))),after);
  check('UI export through the native Save dialog preserves layered pixels');
  // Persist a real preference using the UI and verify it after a process restart.
  await menu('settings');await page.locator('#menuThemeBtn').click();await page.getByText(/^(夜|Night|夜間)$/,{exact:true}).click();
  assert.equal(await page.evaluate(ns=>localStorage.getItem(ns+':pref:color-theme'),APP_NS),'"night"');
  const beforeClose=await snapshot();native('close');await page.locator('#genericSheetCancel').waitFor({state:'visible'});await shot('desktop-close-confirmation.png');await page.locator('#genericSheetCancel').click();assert.deepEqual(await snapshot(),beforeClose);assert.equal(processHandle.exitCode,null);
  check('native close request can be cancelled with the entire unsaved document intact');
  native('close');await page.locator('#genericSheetChoices').getByRole('button',{name:/丢弃并退出|Discard and quit|破棄して終了/}).click();await new Promise((resolve,reject)=>{if(processHandle.exitCode!==null)return resolve();const t=setTimeout(()=>reject(new Error('Window did not exit')),8000);processHandle.once('exit',()=>{clearTimeout(t);resolve();});});
  await browser.close();browser=null;await launch();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'night');
  check('desktop preferences persist across process restart in the isolated WebView2 profile');
  if (process.env.QA_LEVELS === '1') {
    const { checkDesktopLevels } = await import('./desktop-levels.mjs');
    const restart = async () => {
      const closed = new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error('Saved desktop window did not exit')), 10000);
        processHandle.once('exit', () => { clearTimeout(timer); done(); });
      });
      native('close'); await closed;
      await browser.close(); browser = null; await launch(); return page;
    };
    const levels = await checkDesktopLevels({page, chooseFile:chooseNativeFile, restart, out,
      executableSha256:report.sha256, version:INKSOUL_VERSION});
    check('masked levels, undo/redo, native Save As and process restart match the verified Web artwork', levels);
  }
  const materials = [];
  if (process.env.QA_BARREL === '1') materials.push(['barrel', (await import('./barrel-workflow.mjs')).checkBarrel]);
  if (process.env.QA_BRUSH_LIBRARY === '1') {
    const { checkBrushLibrary } = await import('./brush-library-workflow.mjs');
    materials.push(['brush-library', (page, snapshot) => checkBrushLibrary(page, snapshot)]);
  }
  if (process.env.QA_GRAPHITE === '1') materials.push(['graphite', (await import('./graphite-webview.mjs')).checkGraphiteWebview]);
  if (process.env.QA_WATERCOLOR === '1') materials.push(['watercolor', (await import('./watercolor-workflow.mjs')).checkWatercolor]);
  for (const [material, exercise] of materials) {
    const measurements = await exercise(page, snapshot, out);
    const beforeSave = await snapshot(), name = material + '-native.ora';
    const saved = resolve(await mkdtemp(resolve(out, material + '-save-')), name);
    await page.keyboard.press('Control+s');
    chooseNativeFile(saved);
    await page.waitForFunction(name=>window.__wpProbe.session.home?.fileName===name && !window.__wpProbe.session.dirty && !window.__wpProbe.session.saving, name);
    assert.deepEqual(await decode(await readFile(saved)), beforeSave);
    const reopened = resolve(out, name);
    await copyFile(saved, reopened);
    await page.keyboard.press('Control+o'); chooseNativeFile(reopened);
    await page.waitForFunction(path => {
      const s = window.__wpProbe.session;
      return s.home?.handle?.path === path && !s.loadingDoc && !s.dirty;
    }, reopened);
    assert.deepEqual(await snapshot(), beforeSave);
    await page.getByRole('button', {name:/^(Keep editing|接着改|編集を続ける)$/}).click();
    await writeFile(resolve(out,material + '-native-results.json'),JSON.stringify({version:INKSOUL_VERSION,executableSha256:report.sha256,renderer:report.runtime.renderer,oraSha256:createHash('sha256').update(await readFile(reopened)).digest('hex'),nativeReopen:true,...measurements},null,2)+'\n');
    check(material === 'brush-library' ? '20 factory brushes draw, undo and redo; native ORA save and reopen' :
      'desktop ' + material + ': both painting surfaces, undo/redo and native ORA save/reopen', measurements);
  }
  await page.locator('#oraFileInput').setInputFiles(resolve(out,'desktop-ui-export.ora'));await page.waitForFunction(()=>window.__wpProbe.session.dirty);assert.deepEqual(await snapshot(),after);
  check('actual exported artwork reopens after a desktop process restart');
  await shot('desktop-reopened.png');
  const goldenBytes=await readFile(resolve(root,'test/gl-smoke/goldens.json'));
  const harness=await build({absWorkingDir:root,entryPoints:['test/gl-smoke/harness.ts'],bundle:true,format:'iife',target:'es2022',write:false,tsconfig:'tsconfig.json'});
  // Upstream's component assertions require an empty document (no app icon sprites).
  // A same-origin iframe gives the unchanged suite that fixture in this actual WebView2.
  await page.evaluate(()=>{const frame=document.createElement('iframe');frame.name='inksoul-gpu-qa';frame.style.cssText='position:fixed;left:-10000px;top:0;width:800px;height:600px';document.body.append(frame);});
  const gpuFrame=page.frames().find(frame=>frame.name()==='inksoul-gpu-qa');assert(gpuFrame);
  await gpuFrame.evaluate(goldens=>{window.__GOLDENS__=goldens;},JSON.parse(goldenBytes));
  await gpuFrame.evaluate(harness.outputFiles[0].text);
  await gpuFrame.waitForFunction(()=>window.__SMOKE__,null,{timeout:120000});
  const gpu=await gpuFrame.evaluate(()=>window.__SMOKE__);
  await writeFile(resolve(out,'webview2-gpu.json'),JSON.stringify({...gpu,renderer:report.runtime.renderer,baselineSha256:createHash('sha256').update(goldenBytes).digest('hex')},null,2)+'\n');
  assert.equal(gpu.ok,true);assert(!gpu.error);assert.equal(gpu.checks.filter(x=>!x.ok).length,0);assert.equal(gpu.checks.length,443);
  check('443 unchanged GPU pixel assertions pass in the real WebView2 host',{passed:gpu.checks.length,renderer:report.runtime.renderer});
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.externalRequests,[]);assert.deepEqual(report.consoleErrors,[]);
  check('no page errors, console errors or external network requests');report.status='passed';
} catch(error) {report.status='failed';report.failure=error.stack;console.error(error);if(page)await shot('failure.png').catch(()=>{});process.exitCode=1;}
finally {
  if(browser)await browser.close().catch(()=>{});
  if(processHandle&&processHandle.exitCode===null)processHandle.kill();
  await writeFile(resolve(out,'desktop-acceptance.json'),JSON.stringify(report,null,2)+'\n');
}
