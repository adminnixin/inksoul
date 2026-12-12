import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { webWorkflow,frame } from './web-runner.mjs';
import { hash,decode,merged,copper,fileMenu,snapshotOra,openMaskProject,selectionCoverage } from './mask-project.mjs';
import { decodePngToBytes } from '../../src/backend/png-codec.ts';
import { encodeDocToOra,paintingDataToEncodeDoc } from '../../src/backend/ora.ts';

const fixture=resolve(import.meta.dirname,'../fixtures/inksoul/ginkgo-rotated-180.ora');
const sameTree=nodes=>hash(JSON.stringify(nodes,(_,v)=>ArrayBuffer.isView(v)?hash(v):v));
async function snapshot(p){
  const bytes=await snapshotOra(p), doc=await decode(bytes), pixels=await merged(bytes);
  return {bytes,doc,pixels,tree:sameTree(doc.nodes),composite:hash(pixels)};
}
function exact(actual,expected) {
  assert.equal(actual.tree,expected.tree);assert.equal(actual.composite,expected.composite);
}
async function installIPC(page,url) {
  // Test-only deployment marker and in-memory IPC replies. Nothing can reach a provider.
  await page.route('**/*',async route=>{
    const request=route.request();
    const dst=new URL(request.url());
    if(dst.origin!==new URL(url).origin) return route.abort();
    if(dst.pathname!=='/')return route.continue();
    const response=await route.fetch();
    return route.fulfill({response,body:(await response.text()).replace('<head>','<head><meta name="deployment" content="desktop">')});
  });
  await page.addInitScript(()=>{
    const jobs=new Map();
    const a=window.fixtureAI={next:0,requests:[],cancels:[],replies:[],complete:async id=>{
      const job=jobs.get(id);
      const canvas=document.createElement('canvas');
      const [w,h]=job.options.size.split('x').map(Number);
      canvas.width=w;canvas.height=h;
      const g=canvas.getContext('2d');
      g.fillStyle='#1c8076';g.fillRect(0,0,w,h);
      const png=await new Promise(ok=>canvas.toBlob(ok,'image/png'));
      job.done(await png.arrayBuffer());jobs.delete(id);a.replies.push(id);
    }};
    window.__TAURI_INTERNALS__={
      metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:()=>1,
      invoke:async(cmd,args)=>{
        switch(cmd){
          case 'ai_key_status':return true;
          case 'ai_prepare':return String(++a.next);
          case 'ai_generate':a.requests.push(args);return new Promise(done=>jobs.set(args.id,{...args,done}));
          case 'ai_cancel':a.cancels.push(args.id);return;
          case 'plugin:event|listen':return 1;
          case 'plugin:event|unlisten':return null;
          default:throw Error('Unexpected command '+cmd);
        }
      }
    };
  });
}
await webWorkflow('selection-ai',async({out,browser,errors,newPage,url})=>{
  const page=await newPage({viewport:{width:1330,height:870}});
  const report={simulatedProvider:true,paidRequests:0,checks:[]};
  const pass=s=>{report.checks.push(s);console.log('PASS',s);};
  const shot=name=>page.screenshot({path:resolve(out,name+'.png')});
  const click=async sel=>{await page.locator(sel).click();await frame(page);};
  const row=name=>page.locator('.layer-row').filter({has:page.getByText(name,{exact:true})});
  const open=async()=>{if(!await page.locator('[data-menu-tab="file"]').isVisible())await click('#menuButton');await click('[data-menu-tab="file"]');await click('#menuAiImage');await page.waitForFunction(()=>!document.querySelector('#aiPrompt').disabled);};
  const preview=async()=>{
    await click('#aiEditMode');
    await page.waitForFunction(()=>!document.querySelector('#aiSource').closest('#aiPair').hidden);
    assert(!await page.locator('#aiConsent').isChecked());assert(await page.locator('#aiGenerate').isDisabled());
  };
  const send=async()=>{
    const n=await page.evaluate(()=>window.fixtureAI.requests.length);
    await page.locator('#aiConsent').check();await click('#aiGenerate');
    await page.waitForFunction(i=>window.fixtureAI.requests.length===i+1,n);
    return await page.evaluate(()=>window.fixtureAI.requests.at(-1).id);
  };
  const done=async id=>{
    await page.evaluate(id=>window.fixtureAI.complete(id),id);
    await page.waitForFunction(()=>document.querySelector('#aiCancel').hidden);
    await frame(page);
  };
  try{
    await installIPC(page,url);await page.goto(url);
    await page.waitForFunction(()=>window.__wpProbe?.session.home);
    await page.locator('#oraFileInput').setInputFiles(fixture);
    await page.waitForFunction(()=>window.__wpProbe.session.dirty&&!window.__wpProbe.session.loadingDoc);
    await page.keyboard.press('0');
    if(!await page.locator('#layersList').isVisible())await click('#layersButton');
    await fileMenu(page);assert(!await page.locator('#menuAiImage').isVisible());
    await click('[data-menu-tab="settings"]');await click('#menuGenAI');
    await open();await page.locator('#aiPrompt').fill('细节保留纸张纹理');
    await click('#aiEditMode');
    assert(await page.locator('#aiGenerate').isDisabled());
    assert.match(await page.locator('#aiStatus').innerText(),/圈选/);
    await click('#aiClose');
    pass('Default is off. An empty selection cannot submit.');
    await row('铜色').locator('.layer-tools-btn').click();
    await page.locator('.layer-tools-popup').getByRole('button',{name:/从蒙版载入选区/}).click();
    await frame(page);
    const before=await snapshot(page),coverage=await selectionCoverage(page);
    await open();await preview();await shot('preview');
    const imageURL=()=>page.locator('#aiSource').getAttribute('src');
    const firstImage=await imageURL(), firstMask=await page.locator('#aiMask').getAttribute('src');
    await page.locator('#aiConsent').check();
    await page.locator('#aiPrompt').fill('保留纸纹和阴影');
    assert(!await page.locator('#aiConsent').isChecked());
    assert(await page.locator('#aiGenerate').isDisabled());
    await page.locator('#aiConsent').check();
    await click('#aiContext');await page.waitForFunction(()=>!document.getElementById('aiPair').hidden);
    assert(!await page.locator('#aiConsent').isChecked());assert.notEqual(await imageURL(),firstImage);
    await click('#aiContext');await page.waitForFunction(()=>!document.getElementById('aiPair').hidden);
    assert.equal(await imageURL(),firstImage);
    assert.equal(await page.evaluate(()=>window.fixtureAI.requests.length),0);
    pass('Preview is local. Prompt and optional 32px context changes both invalidate consent.');
    const cancelled=await send();await click('#aiCancel');
    await page.waitForFunction(()=>document.querySelector('#aiCancel').hidden);
    await done(cancelled);assert.deepEqual(await page.evaluate(()=>window.fixtureAI.cancels),[cancelled]);
    await click('#aiClose');exact(await snapshot(page),before);
    pass('Cancellation and a late valid answer leave the original intact.');
    await open();await preview();
    const id=await send();
    const request=await page.evaluate(()=>window.fixtureAI.requests.at(-1).options);
    assert.deepEqual(Object.keys(request).sort(),['edit','moderation','prompt','quality','size']);
    assert.deepEqual(Object.keys(request.edit).sort(),['image','mask']);
    assert.equal('data:image/png;base64,'+request.edit.image===firstImage,true);
    assert.equal('data:image/png;base64,'+request.edit.mask===firstMask,true);
    const sourceBytes=Buffer.from(request.edit.image,'base64'),maskBytes=Buffer.from(request.edit.mask,'base64');
    const img=await decodePngToBytes(sourceBytes), mask=await decodePngToBytes(maskBytes);
    assert.equal(maskBytes[25],6);
    assert.equal(img.w,mask.w);assert.equal(img.h,mask.h);
    let protectedSamples=0,openSamples=0;
    for(let i=0;i<mask.data.length;i+=4){
      if(mask.data[i+3]){
        assert.equal(img.data[i]===242&&img.data[i+1]===242&&img.data[i+2]===242,true);
        protectedSamples++;
      }else openSamples++;
    }
    assert(protectedSamples>0&&openSamples>0);
    report.request={image:hash(sourceBytes),mask:hash(maskBytes),protectedSamples,openSamples};
    pass('Exact previews match the request. All protected pixels are neutral including holes and padding.');
    await done(id);await shot('inserted');await click('#aiClose');
    const edited=await snapshot(page);
    const added=edited.doc.nodes.find(n=>n.name==='选区重绘');
    assert(added?.pixels);assert.equal(edited.doc.activeId,added.id);
    assert.equal(sameTree(edited.doc.nodes.filter(n=>n.id!==added.id)),before.tree);
    let count=0,outside=0;
    for(let i=0;i<coverage.length;i++){
      const p=i*4;
      if(!edited.pixels.subarray(p,p+4).every((x,c)=>x===before.pixels[p+c])){
        count++;if(!coverage[i])outside++;
      }
    }
    assert(count>0);assert.equal(outside,0);
    assert.equal(hash(await selectionCoverage(page)),hash(coverage));
    report.result={changed:count,outside,original:before.composite,after:edited.composite};
    await shot('canvas');
    await row('选区重绘').locator('.layer-vis').click();await frame(page);
    assert.equal((await snapshot(page)).composite,before.composite);
    await page.keyboard.press('Control+z');await frame(page);exact(await snapshot(page),edited);
    await page.keyboard.press('Control+z');await frame(page);exact(await snapshot(page),before);
    await page.keyboard.press('Control+Shift+z');await frame(page);exact(await snapshot(page),edited);
    pass('Hostile full-frame output stays inside selection. Toggle, one-step undo/redo, IDs and original layers are exact.');
    const file=resolve(out,'selection-edit.ora');await writeFile(file,edited.bytes);
    const fresh=await openMaskProject(browser,file,errors);
    exact(await snapshot(fresh),edited);await fresh.context().close();
    pass('Fresh profile reopens the identical ORA with masks, layer tree and composite.');
    await open();await preview();const delayed=await send();await click('#aiClose');
    await row('阴影').locator('.layer-vis').click();await frame(page);
    const changed=await snapshot(page);await done(delayed);
    exact(await snapshot(page),changed);
    await open();await page.locator('#aiCandidate').waitFor();await shot('candidate');
    await click('#aiAccept');await click('#aiClose');
    assert.equal((await snapshot(page)).doc.nodes.length,changed.doc.nodes.length+1);
    await page.keyboard.press('Control+z');await frame(page);exact(await snapshot(page),changed);
    pass('Delayed response becomes a candidate after a background change. Manual insertion and undo preserve that edit.');
    const switchCanvas=async(w,h)=>{
      const dirty=await page.evaluate(()=>window.__wpProbe.session.dirty);
      await page.evaluate(({w,h})=>{window.fixtureSwitch=window.__wpProbe.session.newTransientDoc({w,h});},{w,h});
      if(dirty) await page.locator('#genericSheetChoices').getByRole('button',{name:'丢弃修改'}).click();
      assert(await page.evaluate(()=>window.fixtureSwitch));
      await frame(page);
    };
    const reloadDrawing=async path=>{
      await page.locator('#oraFileInput').setInputFiles([]); // Same fixture can be selected twice.
      await page.locator('#oraFileInput').setInputFiles(path);
      await page.waitForFunction(()=>window.__wpProbe.session.dirty&&!window.__wpProbe.session.loadingDoc);
      if(!await page.locator('#layersList').isVisible())await click('#layersButton');
      await row('铜色').locator('.layer-tools-btn').click();
      await page.locator('.layer-tools-popup').getByRole('button',{name:/从蒙版载入选区/}).click();
      await frame(page);
    };
    await open();await preview();const other=await send();await click('#aiClose');
    await switchCanvas(93,57);
    const small=await snapshot(page);await done(other);exact(await snapshot(page),small);
    await open();await page.locator('#aiCandidate').waitFor();
    assert(await page.locator('#aiAccept').isDisabled());await click('#aiClose');
    await switchCanvas(before.doc.width,before.doc.height);
    const blank=await snapshot(page);await open();
    assert.match(await page.locator('#aiCandidateInfo').innerText(),/原画已切换/);
    await click('#aiAccept');await click('#genericSheetCancel');
    exact(await snapshot(page),blank);
    await click('#aiAccept');await click('#genericSheetConfirm');
    await page.waitForFunction(()=>document.querySelector('#aiCandidate').hidden);
    await click('#aiClose');
    assert.equal((await snapshot(page)).doc.nodes.length,blank.doc.nodes.length+1);
    await page.keyboard.press('Control+z');await frame(page);exact(await snapshot(page),blank);
    pass('A switched canvas never receives the edit automatically. A size mismatch blocks it and equal size still requires explicit confirmation.');
    await switchCanvas(200,200);await reloadDrawing(fixture);
    // Scope this exercise to the UI policy. The real encrypted save round trip runs in release.mjs.
    await page.evaluate(()=>{window.__wpProbe.session.enc.encrypted=true;});
    await open();
    assert(await page.locator('#aiKeep').isDisabled());
    assert(!await page.locator('#aiKeep').isChecked());
    await preview();assert.match(await page.locator('#aiConsentText').innerText(),/解密图像/);
    const protectedId=await send();await click('#aiClose');
    await switchCanvas(before.doc.width,before.doc.height);
    const replacement=await snapshot(page);await done(protectedId);
    exact(await snapshot(page),replacement);
    await open(); assert(!await page.locator('#aiCandidate').isVisible());
    await click('#aiClose');
    pass('Simulated encrypted state warns before sending, disables caching and drops a result arriving after leaving the artwork.');
    const nodes=Array.from({length:64},(_,i)=>({
      id:i+1,name:i===63?'铜色':'占位'+i,visible:true,opacity:1,mode:'source-over',clippingMask:false,lockAlpha:false,
      pixels:{rect:{x:2,y:2,w:2,h:2},bytes:new Uint8ClampedArray(16).fill(255)},
      ...(i===63?{mask:new Uint8Array(64*64).fill(170)}:{})
    }));
    const full=await encodeDocToOra(paintingDataToEncodeDoc({width:64,height:64,activeId:64,nodes}),{wroteWith:'InkSoul QA'});
    const file64=resolve(out,'full-layers.ora');
    await writeFile(file64,Buffer.from(await full.arrayBuffer()));
    await reloadDrawing(file64);const n=await page.evaluate(()=>window.fixtureAI.requests.length);
    await open();await click('#aiEditMode');
    assert.match(await page.locator('#aiStatus').innerText(),/图层已达上限/);
    assert(await page.locator('#aiGenerate').isDisabled());
    assert.equal(await page.evaluate(()=>window.fixtureAI.requests.length),n);
    pass('A real 64-layer document blocks selection editing before any request.');
    assert.deepEqual(await page.evaluate(async()=>(await caches.keys()).filter(n=>n.startsWith('generated-images@'))),[]);
    await writeFile(resolve(out,'selection-ai.json'),JSON.stringify(report,null,2));
  }catch(e){
    await shot('problem').catch(()=>{});console.log(await page.locator('#aiStatus').textContent().catch(()=>null));throw e;
  }
});
