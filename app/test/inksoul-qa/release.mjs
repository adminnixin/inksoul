// Exercise only buttons, shortcuts and real OPFS files in the uninstrumented release.
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { webWorkflow, frame } from './web-runner.mjs';
import { fileMenu, decode, hash, merged } from './mask-project.mjs';

await webWorkflow('release',async({url,out,newPage})=>{
  const password='InkSoul-Temporary-Example-8742';
  let page;
  const open=async()=>{
    page=await newPage();
    await page.addInitScript(()=>{
      window.writes=[];
      window.showSaveFilePicker=async opts=>{
        const root=await navigator.storage.getDirectory();
        const name=opts.suggestedName.endsWith('.zip')?'brush.ora.zip':'brush.ora';
        const file=await root.getFileHandle(name,{create:true});
        return {kind:'file',name,getFile:()=>file.getFile(),createWritable:async()=>{
          const stream=await file.createWritable();
          return {write:data=>stream.write(data),close:async()=>{await stream.close();window.writes.push(name);}};
        }};
      };
      window.showOpenFilePicker=async()=>[await (await navigator.storage.getDirectory()).getFileHandle('brush.ora.zip')];
    });
    await page.goto(url);await page.locator('#menuButton').waitFor();
    await page.waitForFunction(()=>document.querySelector('#versionLabel')?.textContent.includes('.'));
    await frame(page);
    assert(!await page.evaluate(()=>'__wpProbe' in globalThis));
  };
  const passwordInput=async()=>{
    const input=page.locator('#genericSheet[data-open] #genericSheetInput[type="password"]');
    await input.fill(password);await input.press('Enter');
  };
  const read=async name=>Buffer.from(await page.evaluate(async name=>{
    const f=await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile();
    return new Uint8Array(await f.arrayBuffer()).toBase64();
  },name),'base64');
  const stroke=async y=>{
    await page.mouse.move(508,y);await page.mouse.down();
    await page.mouse.move(748,y+78,{steps:15});await page.mouse.up();await frame(page);
    await page.locator('#topSaveBtn[data-state="dirty"]').waitFor();
  };
  const waitSaved=async()=>{await page.locator('#topSaveBtn[data-state="local-only"]').waitFor();await frame(page);};
  const exportPlain=async()=>{
    const count=await page.evaluate(()=>window.writes.length);
    await fileMenu(page);await page.locator('#menuExportImage').click();
    await page.getByRole('button',{name:/存为本地 .ora 文件.*明文/}).click();
    await page.waitForFunction(n=>window.writes.length>n&&window.writes.at(-1)==='brush.ora',count);
    const copy=await read('brush.ora');
    assert(copy.length>4 && copy[0]===0x50 && copy[1]===0x4b,'expected a complete OPFS file, got '+copy.length);
    return copy;
  };
  const report={};
  try{
    await open();
    const meta=await (await page.request.get(new URL('dist/build-meta.json',url).href)).json();
    assert(!meta.qa); report.release=meta.payloadHash;
    for(const path of ['.qa/test-app.mjs','.qa/index.html','src/app.ts'])assert.equal((await page.request.get(new URL(path,url).href)).status(),404);
    report.noProbe=true;
    await stroke(259);await page.keyboard.press('Control+s');await waitSaved();
    const original=await read('brush.ora');report.before=hash(await merged(original));
    await fileMenu(page);await page.locator('#menuEncrypt').click();await passwordInput();await passwordInput();
    await page.waitForFunction(()=>window.writes.at(-1)==='brush.ora.zip');
    await waitSaved();
    const enc1=await read('brush.ora.zip');
    await assert.rejects(decode(enc1));assert.equal(hash(await read('brush.ora')),hash(original));
    await stroke(420);await page.keyboard.press('Control+s');await waitSaved();
    const enc2=await read('brush.ora.zip');
    assert.notEqual(hash(enc1),hash(enc2));await assert.rejects(decode(enc2));
    assert.equal(hash(await read('brush.ora')),hash(original));
    // Remove only a disposable OPFS test entry so the explicit plaintext export can be observed.
    await page.evaluate(async()=>{await (await navigator.storage.getDirectory()).removeEntry('brush.ora');});
    const current=await exportPlain();await writeFile(resolve(out,'two-strokes.ora'),current);
    report.after=hash(await merged(current));
    assert.notEqual(report.after,report.before);
    await page.screenshot({path:resolve(out,'encrypted.png')});
    await page.context().close();
    await open();
    await page.evaluate(async bytes=>{
      const root=await navigator.storage.getDirectory();
      const writer=await (await root.getFileHandle('brush.ora.zip',{create:true})).createWritable();
      await writer.write(Uint8Array.fromBase64(bytes));await writer.close();
    },enc2.toString('base64'));
    await fileMenu(page);await page.locator('#menuNewArtwork').click();
    await page.locator('#addOpenLocalFile').click();await passwordInput();await waitSaved();
    await page.screenshot({path:resolve(out,'reopened.png')});
    const opened=await exportPlain();
    assert.equal(hash(await merged(opened)),report.after);
    const layers=d=>JSON.stringify(d.nodes,(_,v)=>ArrayBuffer.isView(v)?hash(v):v);
    assert(layers(await decode(opened))===layers(await decode(current)));
    report.encryptedCopies=[hash(enc1),hash(enc2)];report.newProfileExact=true;
    await writeFile(resolve(out,'release.json'),JSON.stringify(report,null,2));console.log(report);
  }catch(error){
    if(page&&!page.isClosed()){
      console.error(await page.locator('#statusLabel').textContent().catch(()=>null));
      await page.screenshot({path:resolve(out,'problem.png')}).catch(()=>{});
    }
    throw error;
  }
},{release:true});
