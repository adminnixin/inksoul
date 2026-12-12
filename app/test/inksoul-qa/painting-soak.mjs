// Automated input and requestAnimationFrame timings, never a hardware latency measurement.
import assert from 'node:assert/strict';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { webWorkflow,frame,appRoot } from './web-runner.mjs';
import { openMaskProject, hash, merged, decode, snapshotOra } from './mask-project.mjs';
import { largeFixture } from './large-fixture.mjs';

const seconds=Number(process.env.QA_SECONDS ?? 1800);
assert(Number.isFinite(seconds)&&seconds>=8);
const run=promisify(execFile);
const measures=a=>{
  const v=a.slice().sort((a,b)=>a-b);
  const q=p=>Math.round((v[Math.max(0,Math.ceil(p*v.length)-1)]||0)*10)/10;
  return {count:v.length,p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
};
const tree=doc=>hash(JSON.stringify(doc.nodes,(_,v)=>ArrayBuffer.isView(v)?hash(v):v));
async function workingSet(cdp){
  if(process.platform!=='win32')return null;
  const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
  const ids=processInfo.map(p=>p.id).filter(n=>Number.isInteger(n)&&n>0);
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    '(Get-Process -Id '+ids.join(',')+' -ErrorAction SilentlyContinue | Measure-Object -Property WorkingSet64 -Sum).Sum'],{windowsHide:true});
  return Math.round(Number(stdout.trim())/1048576);
}

await webWorkflow('painting-soak',async({out,browser,errors})=>{
  // Pin the exact HTML/JS/CSS for the fresh-profile check even during a subsequent dev build.
  const assets=new Map();
  for(const [url,p] of [['/','.qa/index.html'],['/.qa/test-app.mjs','.qa/test-app.mjs'],['/styles.css','styles.css']]){
    assets.set(url,await readFile(resolve(appRoot,p)));
  }
  const pin=async context=>context.route(/\/(?:\.qa\/test-app\.mjs|styles\.css(?:\?[^/]*)?)?$/,route=>{
    const path=new URL(route.request().url()).pathname, body=assets.get(path);
    return body?route.fulfill({body,contentType:path==='/'?'text/html; charset=utf-8':path.endsWith('.css')?'text/css':'text/javascript'}):route.continue();
  });
  const cdp=await browser.newBrowserCDPSession();
  const cases=process.env.QA_SCENE?[process.env.QA_SCENE]:['sparse','texture'];
  for(const scene of cases){
    assert(['sparse','texture'].includes(scene));
    const dir=resolve(out,scene);await mkdir(dir,{recursive:true});
    const file=await largeFixture(dir,4,scene==='texture');
    const page=await openMaskProject(browser,file,errors,pin);
    const tab=await page.context().newCDPSession(page);
    const report={scene,browser:browser.version(),bundle:hash(assets.get('/.qa/test-app.mjs')),css:hash(assets.get('/styles.css')),
      requestedSeconds:seconds,history:[],saves:[],strokes:0};
    const log=()=>writeFile(resolve(dir,'measurements.json'),JSON.stringify(report,null,2));
    await page.evaluate(()=>{
      const d=window.traces={frames:[],input:[],long:[]};
      let last=performance.now();
      const frame=()=>{const now=performance.now();d.frames.push(now-last);last=now;requestAnimationFrame(frame);};
      requestAnimationFrame(frame);
      for(const key of ['pointerdown','pointermove','pointerup'])document.getElementById('board').addEventListener(key,e=>{
        if(key==='pointermove'&&!e.buttons)return;
        const time=performance.now(); requestAnimationFrame(()=>d.input.push(performance.now()-time));
      },true);
      new PerformanceObserver(list=>d.long.push(...list.getEntries().map(e=>e.duration))).observe({type:'longtask'});
    });
    const t0=performance.now();
    const elapsed=()=>Math.round(performance.now()-t0);
    async function sample(){
      const heap=await tab.send('Runtime.getHeapUsage');
      const memory=await workingSet(cdp);
      const m={elapsedMs:elapsed(),strokes:report.strokes,browserWorkingSetMiB:memory,heapMiB:Math.round(heap.usedSize/1048576),backingMiB:Math.round((heap.backingStorageSize||0)/1048576)};
      report.history.push(m);await log();console.log(scene,m);
    }
    let nextMemory=0,nextSave=Math.min(60000,seconds*400);
    let ongoing;
    while(elapsed()<seconds*1000){
      const i=report.strokes,start=elapsed();
      const x=496+(i*83)%266,y=261+(i*67)%294;
      await page.mouse.move(x,y);
      await page.mouse.down();
      for(let j=1;j<=8;j++)await page.mouse.move(x+14*j,y+Math.round(40*Math.sin(j*.48+i*.3)));
      await page.mouse.up();
      report.strokes++;
      if(i%30===14){await page.keyboard.press('Control+z');await frame(page);await page.keyboard.press('Control+Shift+z');}
      if(elapsed()>=nextMemory){await sample();nextMemory+=30000;}
      if(elapsed()>=nextSave && !ongoing){
        const at=elapsed();
        ongoing=page.evaluate(async()=>(await window.__wpProbe.session.encodeCurrentOra()).size)
          .then(bytes=>report.saves.push({at,bytes,ms:elapsed()-at})).catch(e=>errors.push(e.message)).finally(()=>{ongoing=null;});
        nextSave+=60000;
      }
      await delay(Math.max(0,1350-(elapsed()-start)));
    }
    if(ongoing)await ongoing;
    await frame(page);report.elapsedMs=elapsed();
    const traces=await page.evaluate(()=>{window.traces.doneAt=performance.now();return window.traces;});
    report.frameMs=measures(traces.frames);
    report.inputToNextFrameMs=measures(traces.input);
    report.longTasksMs=measures(traces.long);
    assert(report.inputToNextFrameMs.count>=report.strokes*4);
    await sample();
    report.sampledPeakMiB=Math.max(...report.history.map(m=>m.browserWorkingSetMiB||0));
    await page.screenshot({path:resolve(dir,'after.png')});await log();
    const live=await snapshotOra(page);
    const original=await readFile(file);
    assert.notEqual(tree(await decode(live)),tree(await decode(original)),'real edits were applied');
    const recovered=await page.evaluate(async()=>{
      const until=performance.now()+90000;
      while(performance.now()<until){
        const name=(await indexedDB.databases()).find(v=>v.name.endsWith('.crash'))?.name;
        if(name){
          const db=await new Promise((ok,no)=>{const req=indexedDB.open(name);req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error);});
          const rows=await new Promise((ok,no)=>{const req=db.transaction('records').objectStore('records').getAll();req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error);});
          db.close();
          const rec=rows.sort((a,b)=>b.at-a.at)[0];
          if(rec&&rec.at>performance.timeOrigin+window.traces.doneAt) return new Uint8Array(await rec.bytes.arrayBuffer()).toBase64();
        }
        await new Promise(r=>setTimeout(r,1000));
      }
      throw Error('Missing automatic idle recovery record');
    });
    const bytes=Buffer.from(recovered,'base64'), ora=resolve(dir,'recovery.ora');
    await writeFile(ora,bytes);
    const current=await decode(live);
    const verify=async other=>{
      assert.equal(tree(await decode(other)),tree(current));
      assert.equal(hash(await merged(other)),hash(await merged(live)));
    };
    await verify(bytes);
    // Outside the timed interval. Report this separately from normal working-set samples.
    await tab.send('HeapProfiler.collectGarbage');
    await delay(1000);
    const heap=await tab.send('Runtime.getHeapUsage');
    report.afterIdleGc={heapMiB:Math.round(heap.usedSize/1048576),backingMiB:Math.round((heap.backingStorageSize||0)/1048576),
      browserWorkingSetMiB:await workingSet(cdp)};
    await page.context().close();
    const again=await openMaskProject(browser,ora,errors,pin);
    await verify(await snapshotOra(again));
    await again.context().close();
    report.recovery={tree:tree(current),composite:hash(await merged(live)),pixelDifferences:0,source:'automatic IndexedDB snapshot',freshProfile:true};
    await log();console.log(scene,'PASS',report.inputToNextFrameMs,report.recovery);
  }
});
