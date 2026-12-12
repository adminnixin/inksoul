import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { openMaskProject } from './mask-project.mjs';
import { largeFixture } from './large-fixture.mjs';
import { webWorkflow, frame } from './web-runner.mjs';

// Same five sparse layers and optional four full-document masks as the 0.11.0 audit.
await webWorkflow('mask-history',async ({out,browser,errors})=>{
  const results=[];
  for(const masks of [0,4]) {
    const file=await largeFixture(out,masks), size=4096;
    const page=await openMaskProject(browser,file,errors);
    const v=page.locator('.layer-row').filter({has:page.getByText('撤销测试5',{exact:true})}).locator('.layer-vis');
    const visible=async()=>!(await v.getAttribute('class')).includes('hidden-icon');
    for(let i=0;i<20;i++){ await v.click(); await frame(page); assert.equal(await visible(),!!(i%2)); }
    for(let i=0;i<20;i++){
      assert(!await page.locator('#undoButton').isDisabled(),'history was evicted at step '+i);
      await page.keyboard.press('Control+z'); await frame(page); assert.equal(await visible(),!!(i%2));
    }
    assert(await page.locator('#undoButton').isDisabled());
    for(let i=0;i<20;i++){await page.locator('#redoButton').click(); await frame(page); assert.equal(await visible(),!!(i%2));}
    results.push({size,masks,toggles:20,undo:20,redo:20});
    await page.context().close();
  }
  console.table(results);
  await writeFile(resolve(out,'history.json'),JSON.stringify(results,null,2));
});
