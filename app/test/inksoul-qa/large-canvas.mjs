import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { openMaskProject, snapshotOra, hash, decode, merged } from './mask-project.mjs';
import { largeFixture } from './large-fixture.mjs';
import { webWorkflow,frame } from './web-runner.mjs';

await webWorkflow('large-canvas',async({out:dir,browser,errors})=>{
const rows=[];
const rounds=Number(process.env.QA_ROUNDS||3);
const saveRounds=Number(process.env.QA_SAVE_ROUNDS||rounds);
assert([rounds,saveRounds].every(v=>Number.isSafeInteger(v)&&v>0));
for (const count of [0,4]){
 const file=await largeFixture(dir,count);
 const page=await openMaskProject(browser,file,errors);page.setDefaultTimeout(45000);
 await page.waitForTimeout(300);
 const workers=[];
 page.on('worker',w=>{if(/\/dist\/save-[a-f0-9]+\.js$/.test(w.url()))workers.push(w.url().split('/').at(-1));});
 await page.evaluate(()=>{window.tasks=[];window.reads=[];window.frames=[];
   let previous=performance.now();
   const tick=()=>{const now=performance.now();window.frames.push({start:previous,end:now});previous=now;requestAnimationFrame(tick);};
   requestAnimationFrame(tick);
   const orig=CanvasRenderingContext2D.prototype.getImageData;
   CanvasRenderingContext2D.prototype.getImageData=function(...args) {
     if (this.canvas.classList?.contains('mask-paper')) window.reads.push(args.slice(0,4));
     return orig.apply(this,args);
   };
 window.observer=new PerformanceObserver(list=>{for(const e of list.getEntries())window.tasks.push({startTime:e.startTime,duration:e.duration})});window.observer.observe({type:'longtask',buffered:false});});
 const menu=async()=>{const row=page.locator('.layer-row').filter({has:page.getByText('撤销测试1',{exact:true})});await row.locator('.layer-tools-btn').click();const btn=page.locator('.layer-tools-popup').getByRole('button',{name:'灰度图层蒙版',exact:true});await btn.waitFor({state:'visible'});return btn};
 const note=async(label,fn)=>{const t=await page.evaluate(()=>performance.now());const meta=await fn();await frame(page);const end=await page.evaluate(()=>performance.now());await page.waitForTimeout(150);
 const timing=await page.evaluate(([t,end])=>{
   const gaps=window.frames.filter(f=>f.start<=end && f.end>=t).map(f=>f.end-f.start);
   return {longTasksMs:window.tasks.filter(e=>e.startTime>=t-2 && e.startTime<=end).map(e=>e.duration),
     frames:gaps.length,maxFrameGapMs:Math.round(Math.max(0,...gaps))};
 },[t,end]);
 const r={count,label,wallMs:Math.round(end-t),...timing,meta:meta?.bytes??meta};
 if(meta?.phases)r.phases=meta.phases;
 console.log(r);rows.push(r);await writeFile(resolve(dir,'cost.json'),JSON.stringify(rows,null,2));};
 for(let i=0;i<rounds;i++){
 const b=await menu();await note('open-'+i,async()=>{await b.click();await page.locator('.mask-paper').waitFor({state:'visible'});return (await page.locator('.mask-paper').boundingBox()).width});
 await page.waitForTimeout(350);
 const bb=await page.locator('.mask-paper').boundingBox();
 await page.mouse.move(bb.x+bb.width/2,bb.y+bb.height/2);
 await page.evaluate(()=>window.reads.length=0);
 await note('down-'+i,async()=>{
   await page.mouse.down();await page.mouse.up();
   const bytes=await page.evaluate(()=>window.reads.reduce((n,[,,w,h])=>n+w*h*4,0));
   assert(bytes<=512*1024 && bytes>0,'bounded readback per dab '+bytes);
   return {readBytes:bytes};
 });
 if(!i) {
   const actual=()=>page.locator('.mask-paper').evaluate(c=>c.getContext('2d').getImageData(2048,2048,1,1).data[0]);
   assert.equal(await actual(),0);
   await page.locator('[data-mask="invert"]').click();
   assert.equal(await actual(),255);
   await page.keyboard.press('Control+z');assert.equal(await actual(),0);
   await page.locator('[data-mask="back"]').click();assert.equal(await actual(),count?128:255);
   await page.locator('[data-mask="redo"]').click();assert.equal(await actual(),0);
   await page.keyboard.press('Control+Shift+z');assert.equal(await actual(),255);
   await page.mouse.move(bb.x+bb.width/2,bb.y+bb.height/2);
   await page.mouse.down();await page.mouse.move(bb.x+bb.width*.8,bb.y+bb.height*.8);
   await page.locator('.mask-paper').dispatchEvent('pointercancel',{pointerId:1,pointerType:'mouse'});
   await page.mouse.up();assert.equal(await actual(),255);
   await page.locator('[data-mask="back"]').click();assert.equal(await actual(),0);
   await page.locator('[data-mask="fill"]').click();
   assert(await page.locator('[data-mask="redo"]').isDisabled());
   if(count===4)await page.screenshot({path:resolve(dir,'editor.png')});
 }
 await page.locator('[data-mask="cancel"]').click();await page.waitForTimeout(400);
 }
 for(let i=0;i<saveRounds;i++) {
   for (const foreground of i%2?[true,false]:[false,true]) await note((foreground?'foreground-':'encode-')+i,()=>page.evaluate(async off=>{
     const Native=window.Worker;
     if(off)window.Worker=undefined;
     await new Promise(done=>setTimeout(done,10));
     // Capture the time spent on the main thread before the first await.
     // readPixels is a subset of that interval. The async tail includes worker
     // startup/transfer, or in the foreground control the rest of the encoder.
     const proto=WebGL2RenderingContext.prototype, read=proto.readPixels;
     let calls=0,glMs=0;
     const round=n=>Math.round(n*10)/10;
     proto.readPixels=function(...args) {
       const start=performance.now();
       try { return read.apply(this,args); }
       finally { glMs+=performance.now()-start;calls++; }
     };
     try {
       const t=performance.now();
       const pending=window.__wpProbe.session.encodeCurrentOra();
       const frozen=performance.now();
       proto.readPixels=read;
       const bytes=(await pending).size;
       return {bytes,phases:{syncMs:round(frozen-t),readPixelsMs:round(glMs),readCalls:calls,asyncTailMs:round(performance.now()-frozen)}};
     } finally {proto.readPixels=read;window.Worker=Native;}
   },foreground));
 }
 assert(workers.length>=saveRounds,'large documents use the dedicated worker');
 const saved=await snapshotOra(page);
 const decoded=await decode(saved);
 assert.equal(decoded.nodes.filter(n=>n.mask).length,count);
 assert(decoded.nodes.every((n,i)=>!n.mask || n.mask.every(v=>v===128+i)),'all gray bytes remain intact');
 const attempts=await page.evaluate(async()=>{
   const Native=window.Worker;
   const block=()=>{throw new Error('blocked for fallback test');};
   let hits=0;
   window.Worker=class extends Native {constructor(url,options){if(options?.name==='InkSoul ORA'){hits++;block();}super(url,options);}};
   try {
     const frozen=await window.__wpProbe.session.encodeCurrentOra();
     return {hits,base64:new Uint8Array(await frozen.arrayBuffer()).toBase64()};
   } finally {window.Worker=Native;}
 });
 assert.equal(attempts.hits,1);
 const fallback=Buffer.from(attempts.base64,'base64');
 const exact=d=>JSON.stringify(d.nodes,(_,v)=>ArrayBuffer.isView(v)?hash(v):v);
 assert.equal(hash(fallback),hash(saved),'unchanged artwork has byte-identical saves through both paths');
 assert.equal(exact(await decode(fallback)),exact(decoded));
 assert.equal(hash(await merged(fallback)),hash(await merged(saved)));
 await writeFile(resolve(dir,'worker-'+count+'.json'),JSON.stringify({workers,attempts:attempts.hits,identicalBytes:hash(fallback)===hash(saved),treeAndCompositeEqual:true},null,2));
 if(count===4){
   // Sparse fixtures may encode as indexed PNG. Actual strokes can lift the palette
   // above that threshold and enter the >10 MB path of the vendored PNG codec.
   await page.mouse.move(475,283); await page.mouse.down();
   await page.mouse.move(829,470,{steps:11}); await page.mouse.up(); await frame(page);
   const painted=await snapshotOra(page);
   assert.notEqual(hash(await merged(painted)),hash(await merged(saved)));
   assert.equal(hash(await snapshotOra(page)),hash(painted));
 }
 await page.context().close();
}
});
