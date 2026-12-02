// Actual native Windows dialogs + release WebView2. Disposable files/profile only.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile,mkdtemp,copyFile,rename,stat,utimes} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {INKSOUL_VERSION} from '../../src/config.ts';
import {ensureZipLoaded} from '../zip-node.mjs';
import {installDomParserShim} from '../xml-shim.mjs';

const root=resolve(import.meta.dirname,'../..');
const out=resolve(process.env.QA_OUT||resolve(root,'../artifacts/m1-4/native-files'));
const executable=resolve(process.env.INKSOUL_EXE||resolve(root,'src-tauri/target/release/inksoul.exe'));
await mkdir(out,{recursive:true});await mkdir(resolve(root,'../.cache/desktop-qa'),{recursive:true});
const profile=await mkdtemp(resolve(root,'../.cache/desktop-qa/native-files-'));
const files=await mkdtemp(resolve(out,'files-'));
const paths=Object.fromEntries(['first','second','export','readonly','editable','rescued','broken'].map(n=>[n,resolve(files,`${n} 绘画.ora`)]));
const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const report={version:INKSOUL_VERSION,executable,sha256:hash(await readFile(executable)),profile,files,checks:[],dialogs:[],screenshots:[],errors:[],consoleErrors:[],externalRequests:[]};
const check=(name,detail={})=>{report.checks.push({name,...detail});console.log('PASS',name);};
let proc,browser,page;
const native=(action,path,capture)=>{
  const args=['-NoProfile','-ExecutionPolicy','Bypass','-File',resolve(import.meta.dirname,'native-file-dialog.ps1'),'-AppProcessId',String(proc.pid),'-ExecutablePath',executable,'-Action',action];
  if(path)args.push('-FilePath',path);if(capture)args.push('-CapturePath',resolve(out,capture));
  const result=JSON.parse(execFileSync('powershell.exe',args,{windowsHide:true,encoding:'utf8',timeout:20000}).trim());
  report.dialogs.push(result);if(capture)report.screenshots.push(capture);return result;
};
const shot=async name=>{await page.screenshot({path:resolve(out,name)});report.screenshots.push(name);};
async function launch(){
  proc=spawn(executable,[],{cwd:dirname(executable),windowsHide:true,env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port}`},stdio:['ignore','pipe','pipe']});
  proc.stderr.on('data',d=>process.stderr.write(d));
  for(let n=0;n<100;n++){
    if(proc.exitCode!==null)throw new Error(`Desktop exited: ${proc.exitCode}`);
    try{if((await fetch(`http://127.0.0.1:${port}/json/version`)).ok)break;}catch{}
    await new Promise(r=>setTimeout(r,200));if(n===99)throw new Error('CDP startup timeout');
  }
  browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(15000);
  page.on('pageerror',e=>report.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')report.consoleErrors.push(m.text());});
  page.context().on('request',r=>{const u=new URL(r.url());if(/^https?:$/.test(u.protocol)&&!['tauri.localhost','ipc.localhost'].includes(u.hostname))report.externalRequests.push(u.href);});
  await page.waitForFunction(v=>window.__wpProbe&&document.getElementById('versionLabel')?.textContent.includes(v),INKSOUL_VERSION);
  await page.waitForFunction(()=>window.__wpProbe.session.home?.kind==='transient');
}
ensureZipLoaded();installDomParserShim();const {decodeOraToPainting}=await import('../../src/backend/ora.ts');
const decode=async bytes=>(await decodeOraToPainting(new Blob([bytes]))).data;
const snapshot=async()=>decode(new Uint8Array(await page.evaluate(async()=>Array.from(new Uint8Array(await(await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer())))));
const state=()=>page.evaluate(()=>{const s=window.__wpProbe.session,h=s.home;return{kind:h?.kind,name:h?.fileName,path:h?.handle?.path,readOnly:h?.handle?.readOnly,dirty:s.dirty,saving:s.saving};});
const idle=()=>page.waitForFunction(()=>!window.__wpProbe.session.saving);
const waitFile=name=>page.waitForFunction(name=>window.__wpProbe.session.home?.fileName===name&& !window.__wpProbe.session.saving,name);
const menu=async()=>{if(await page.locator('#menuButton').getAttribute('aria-expanded')!=='true')await page.locator('#menuButton').click();await page.locator('[data-menu-tab="file"]').click();};
let drawIndex = 0;
async function draw() {
  const row = 0.30 + drawIndex++ * 0.055;
  await page.bringToFront();
  await page.waitForFunction(row => {
    const probe = window.__wpProbe;
    return !probe.session.loadingDoc && !probe.editLocked() && probe.allows('pointer:draw') &&
      document.elementFromPoint(innerWidth * 0.42, innerHeight * row)?.id === 'board';
  }, row);
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  await page.evaluate(() => {
    window.__fileQaInput?.stop();
    const abort = new AbortController(), events = [];
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'blur', 'wp:histchange']) {
      window.addEventListener(type, e => events.push([type, e.target.id, e.clientX, e.clientY, e.buttons]), { capture: true, signal: abort.signal });
    }
    window.__fileQaInput = { events, stop: () => abort.abort() };
  });
  // Each file edit touches fresh paper, including after reopening a previous stroke.
  await page.mouse.move(w * 0.42, h * row); await page.mouse.down();
  await page.mouse.move(w * 0.58, h * (row + 0.07), { steps: 18 }); await page.mouse.up();
  await page.mouse.move(20, 80);
  try { await page.waitForFunction(() => window.__wpProbe.session.dirty); }
  catch (error) {
    const details = await page.evaluate(() => ({ events: window.__fileQaInput.events, tool: window.__wpProbe.tool(),
      status: document.querySelector('#statusLabel').textContent, focused:document.hasFocus(), diagnostics:window.__wpProbe.diag().slice(-2800) }));
    console.error('File edit input trace', JSON.stringify(details)); throw error;
  }
}
async function chooseSave(path,keys='Control+Shift+s'){await page.keyboard.press(keys);native('choose',path);await idle();}
async function chooseOpen(path){await page.keyboard.press('Control+o');native('choose',path);}
async function cancelPicker(keys, capture) {
  // A hidden dialog can still be returning through COM. Wait for the actual
  // picker result before sending a second shortcut to the same desktop window.
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/desktop_pick_file' && r.request().method() === 'POST'),
    (async () => { await page.keyboard.press(keys); native('cancel', null, capture); })(),
  ]);
  assert.equal(await response.json(), null);
  await idle();
}
const name=path=>path.split(/[\\/]/).at(-1);
const acl=(path,protect=false)=>execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',resolve(import.meta.dirname,'test-file-acl.ps1'),'-FilePath',path,'-TestRoot',files,...(protect?['-Protect']:[])],{windowsHide:true,encoding:'utf8'}).trim();
try{
  await launch();assert.equal((await state()).kind,'transient');
  assert.equal(await page.locator('#desktopDocumentStatus').getAttribute('data-file-state'),'unsaved');
  check('new desktop canvas explicitly shows its unsaved file state');
  const fixture=resolve(root,'test/fixtures/inksoul/two-layer.ora');
  await page.locator('#oraFileInput').setInputFiles(fixture);await page.waitForFunction(()=>window.__wpProbe.session.dirty);
  const original=await decode(await readFile(fixture));assert.deepEqual(await snapshot(),original);
  await cancelPicker('Control+s','native-save-cancel.png');
  assert.equal((await state()).kind,'transient');assert((await state()).dirty);assert.deepEqual(await snapshot(),original);
  check('cancelling the actual native Save dialog preserves transient artwork and dirty state');
  await chooseSave(paths.first,'Control+s');await waitFile(name(paths.first));
  assert.equal((await state()).dirty,false);assert.deepEqual(await decode(await readFile(paths.first)),original);
  check('Ctrl+S chooses a Unicode/space path and saves all layered data as the current file');
  const firstAcl=acl(paths.first,true);
  await draw();const painted=await snapshot();assert.notDeepEqual(painted,original);
  await page.keyboard.press('Control+z');assert.deepEqual(await snapshot(),original);
  await page.keyboard.press('Control+Shift+z');assert.deepEqual(await snapshot(),painted);
  await page.keyboard.press('Control+s');await idle();assert.equal((await state()).dirty,false);assert.deepEqual(await decode(await readFile(paths.first)),painted);
  check('in-place Ctrl+S persists exact painted layers; undo/redo remains intact');
  assert.equal(acl(paths.first),firstAcl);check('in-place replacement preserves an explicit protected Windows DACL');
  const firstHash=hash(await readFile(paths.first));await draw();const second=await snapshot();
  await cancelPicker('Control+Shift+s');assert.equal((await state()).path,paths.first);assert((await state()).dirty);
  await menu();await page.locator('#menuDesktopSaveAs').click();native('choose',paths.second,null);await waitFile(name(paths.second));
  assert.equal((await state()).dirty,false);assert.deepEqual(await decode(await readFile(paths.second)),second);assert.equal(hash(await readFile(paths.first)),firstHash);
  check('Save As menu changes the current file only after success; cancellation and old file are preserved');
  await draw();const beforeExport=await snapshot();
  await menu();await page.locator('#menuExportImage').click();await page.getByRole('button',{name:/Export project copy|导出工程副本|プロジェクトのコピー/}).click();native('choose',paths.export);
  await page.waitForFunction(()=>!document.getElementById('genericSheet')?.classList.contains('open'));
  // Export has its own asynchronous writer, not session.saving.
  for(let i=0;i<100;i++){try{if((await stat(paths.export)).size>0)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  assert.deepEqual(await decode(await readFile(paths.export)),beforeExport);assert.equal((await state()).path,paths.second);assert((await state()).dirty);
  check('native export writes a copy while keeping current identity and dirty state');
  await cancelPicker('Control+o','native-open-cancel.png');assert.equal((await state()).path,paths.second);assert.deepEqual(await snapshot(),beforeExport);
  await chooseOpen(paths.first);await page.locator('#genericSheetCancel').waitFor({state:'visible'});await page.locator('#genericSheetCancel').click();assert.equal((await state()).path,paths.second);assert((await state()).dirty);
  check('cancelling native Open or the unsaved-document prompt preserves the whole current document');
  await chooseOpen(paths.first);await page.getByRole('button',{name:/^(Discard changes|丢弃修改|変更を破棄)$/}).click();await waitFile(name(paths.first));assert.deepEqual(await snapshot(),painted);assert.equal((await state()).dirty,false);
  await page.getByRole('button',{name:/^(Keep editing|接着改|編集を続ける)$/}).click();await draw();await page.keyboard.press('Control+s');await idle();
  check('native Open reopens saved layers and retains the existing explicit editing lock');
  await copyFile(paths.first,paths.readonly);execFileSync('attrib.exe',['+R',paths.readonly]);const readonlyHash=hash(await readFile(paths.readonly));
  await chooseOpen(paths.readonly);await waitFile(name(paths.readonly));assert.equal((await state()).readOnly,true);
  assert.equal(await page.locator('#desktopDocumentStatus').getAttribute('data-file-state'),'readOnly');await shot('readonly-file.png');
  await page.getByRole('button',{name:/^(Keep editing|接着改|編集を続ける)$/}).click();await draw();const writable=await snapshot();
  await chooseSave(paths.editable,'Control+s');await waitFile(name(paths.editable));assert.deepEqual(await decode(await readFile(paths.editable)),writable);assert.equal(hash(await readFile(paths.readonly)),readonlyHash);
  check('read-only files are labelled; Ctrl+S routes edits to Save As and preserves the original bytes');
  const prior=await snapshot();await writeFile(paths.broken,'not an OpenRaster project');await chooseOpen(paths.broken);await page.waitForTimeout(500);assert.equal((await state()).path,paths.editable);assert.deepEqual(await snapshot(),prior);
  check('corrupt native input leaves current identity, layered pixels and saved state intact');
  await draw();const beforeConflict=await snapshot();const metadata=await stat(paths.editable);
  const external=Buffer.concat([await readFile(paths.editable),Buffer.from('outside edit')]);await writeFile(paths.editable,external);await utimes(paths.editable,metadata.atime,metadata.mtime);
  await page.keyboard.press('Control+s');await page.locator('#genericSheetCancel').waitFor({state:'visible'});await shot('outside-change-confirmation.png');await page.locator('#genericSheetCancel').click();await idle();
  assert.equal(hash(await readFile(paths.editable)),hash(external));assert((await state()).dirty);assert.deepEqual(await snapshot(),beforeConflict);
  await page.keyboard.press('Control+s');await page.locator('#genericSheetConfirm').click();await idle();assert.deepEqual(await decode(await readFile(paths.editable)),beforeConflict);assert.equal((await state()).dirty,false);
  check('outside edits trigger confirmation even with restored timestamps; cancel and explicit overwrite both work');
  await draw();const rescued=await snapshot();await rename(paths.editable,paths.editable+'.moved');
  await page.keyboard.press('Control+s');await page.locator('#genericSheetConfirm').click();await idle();assert((await state()).dirty);assert.equal((await state()).path,paths.editable);assert.deepEqual(await snapshot(),rescued);
  await shot('save-failure-preserves-document.png');await chooseSave(paths.rescued);await waitFile(name(paths.rescued));assert.deepEqual(await decode(await readFile(paths.rescued)),rescued);
  check('a moved/deleted target cannot be silently recreated; failed save retains edits and Save As recovers them');
  await page.keyboard.press('Control+Shift+s');native('choose',paths.first);await page.waitForTimeout(500);native('overwrite',null,'native-overwrite-confirmation.png');await idle();await waitFile(name(paths.first));
  assert.deepEqual(await decode(await readFile(paths.first)),rescued);assert.equal(acl(paths.first),firstAcl);
  check('Save As uses the Windows overwrite confirmation and preserves the destination ACL');
  const denied=await page.evaluate(async()=>{
    const invoke=window.__TAURI_INTERNALS__.invoke,results=[];
    for(const [cmd,args] of [['desktop_read_file',{id:'C:\\not-granted.ora'}],['desktop_file_status',{id:'forged'}],['plugin:fs|read_file',{path:'C:\\not-granted.ora'}],['plugin:dialog|open',{}]]){
      try{await invoke(cmd,args);results.push({cmd,denied:false});}catch(e){results.push({cmd,denied:true,error:String(e)});}
    }return results;
  });assert(denied.every(r=>r.denied));check('forged grants and general filesystem/dialog IPC are rejected',{denied});
  await shot('native-files-saved.png');
  // Stop only this test executable and reopen the saved file in a fresh process.
  execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',resolve(import.meta.dirname,'desktop-window.ps1'),'-AppProcessId',String(proc.pid),'-ExecutablePath',executable,'-Action','close'],{windowsHide:true});
  await new Promise((r,j)=>{if(proc.exitCode!==null)return r();const t=setTimeout(()=>j(new Error('Clean close timeout')),8000);proc.once('exit',()=>{clearTimeout(t);r();});});
  await browser.close();browser=null;await launch();await chooseOpen(paths.rescued);await waitFile(name(paths.rescued));assert.deepEqual(await snapshot(),rescued);await shot('native-reopened.png');
  check('native-saved artwork reopens with exact layered data after an executable restart');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.externalRequests,[]);assert.deepEqual(report.consoleErrors,[]);
  report.status='passed';
}catch(error){report.status='failed';report.failure=error.stack;console.error(error);if(page)await shot('failure.png').catch(()=>{});process.exitCode=1;}
finally{
  if(browser)await browser.close().catch(()=>{});if(proc&&proc.exitCode===null)proc.kill();
  try{execFileSync('attrib.exe',['-R',paths.readonly]);}catch{}
  await writeFile(resolve(out,'native-files-acceptance.json'),JSON.stringify(report,null,2)+'\n');
}
