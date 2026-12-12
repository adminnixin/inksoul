import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { openMaskProject, merged, hash, snapshotOra } from './mask-project.mjs';
import { webWorkflow, frame } from './web-runner.mjs';

await webWorkflow('first-save', async ({out,browser,errors,newPage,url}) => {
  const page = await newPage();
  await page.addInitScript(() => {
    window.picked = 0;
    window.showSaveFilePicker = async () => {
      window.picked++;
      const root = await navigator.storage.getDirectory();
      const file = window.currentFile = await root.getFileHandle('first.ora', {create:true});
      return { kind:'file', name:file.name, getFile: () => file.getFile(), createWritable:async () => {
        const w = await file.createWritable();
        return { write: b => w.write(b), close:async () => {
          if (!window.resumeClose) await new Promise(resume => {window.resumeClose = resume;});
          await w.close();
        }};
      }};
    };
  });
  await page.goto(url);
  await page.waitForFunction(() => window.__wpProbe?.session.home);
  const stroke = async y => {
    await page.mouse.move(500,y); await page.mouse.down();
    await page.mouse.move(810,y+26,{steps:12}); await page.mouse.up(); await frame(page);
  };
  const read = async () => Buffer.from(await page.evaluate(async () =>
    new Uint8Array(await (await window.currentFile.getFile()).arrayBuffer()).toBase64()), 'base64');
  const status = () => page.evaluate(() => {
    const s=window.__wpProbe.session;
    return {home:s.home.kind,dirty:s.dirty,saving:s.saving,confirm:s.needsCloseConfirmation(),picks:window.picked,
      badge:document.getElementById('topSaveBtn').dataset.state};
  });
  await stroke(250);
  const first=hash(await merged(await snapshotOra(page)));
  await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>window.resumeClose);
  assert.equal((await status()).saving,true);
  await page.keyboard.press('Control+s'); // do not open a second picker
  await stroke(453);
  await page.evaluate(()=>window.resumeClose());
  await page.waitForFunction(()=>!window.__wpProbe.session.saving);
  const partial=await status(), live=hash(await merged(await snapshotOra(page)));
  assert.notEqual(first,live,'painting during first save was blocked');
  assert.equal(hash(await merged(await read())),first);
  assert.deepEqual(partial,{home:'file',dirty:true,saving:false,confirm:true,picks:1,badge:'dirty'});
  await page.screenshot({path:resolve(out,'newer-edits.png')});
  await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>!window.__wpProbe.session.saving && !window.__wpProbe.session.dirty);
  const final=await status(), file=resolve(out,'two-strokes.ora');
  assert.deepEqual(final,{home:'file',dirty:false,saving:false,confirm:false,picks:1,badge:'local-only'});
  const saved=await read();
  await writeFile(file,saved);
  assert.equal(hash(await merged(saved)),live);
  const fresh=await openMaskProject(browser,file,errors);
  assert.equal(hash(await merged(await snapshotOra(fresh))),live);
  await fresh.screenshot({path:resolve(out,'reopened.png')});
  await writeFile(resolve(out,'first-save.json'),JSON.stringify({partial,final,first,live,reopened:true},null,2));
});
