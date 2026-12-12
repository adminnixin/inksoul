import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { openMaskProject } from './mask-project.mjs';
import { webWorkflow, frame } from './web-runner.mjs';

await webWorkflow('layer-layout',async({out,browser,errors})=>{
  const page=await openMaskProject(browser,resolve(import.meta.dirname,'../fixtures/inksoul/ginkgo-rotated-180.ora'),errors);
  const results=[];
  const bounds=()=>page.evaluate(()=>{
    const el=id=>document.getElementById(id);
    const panel=el('layersPanel').getBoundingClientRect(),side=el('leftSidebar').getBoundingClientRect();
    const hit=id=>{
      const r=el(id).getBoundingClientRect();
      return [0.25,0.5,0.75].every(t=>document.elementFromPoint(r.x+r.width/2,r.y+t*r.height)===el(id));
    };
    return {width:innerWidth,x:panel.x,right:panel.right,w:panel.width,side:side.right,
      size:hit('sizeSlider'),opacity:hit('opacitySlider'),overflow:el('layersList').scrollWidth-el('layersList').clientWidth};
  });
  for(const [width,height] of [[1330,870],[880,600],[390,800],[320,680]]){
    await page.setViewportSize({width,height});await page.keyboard.press('0');await frame(page);
    const row=page.locator('.layer-row').filter({has:page.getByText('铜色',{exact:true})});
    await row.locator('.mask-thumb').click();await frame(page);
    const entry=await bounds();
    entry.controls=await page.evaluate(()=>{
      const hit=id=>{
        const node=document.getElementById(id),r=node.getBoundingClientRect();
        return [0.12,0.5,0.88].every(t=>node.contains(document.elementFromPoint(r.x+r.width*t,r.y+r.height/2)));
      };
      return {exit:hit('maskPaintExit'),color:hit('activeSwatch'),layers:hit('layersButton')};
    });
    console.log(entry);
    await page.screenshot({path:resolve(out,width+'.png')});
    assert(entry.right<=width && entry.x>=entry.side+4);
    assert(entry.size && entry.opacity,'both sliders must be operable');
    assert(entry.overflow<=1,'layer list must fit');
    assert(Object.values(entry.controls).every(Boolean),'mask exit, layer and colour controls must be reachable');
    await page.locator('#maskPaintExit').click();await frame(page);
    assert(!await page.locator('#maskPaintBar').isVisible());
    results.push(entry);
  }
  await page.setViewportSize({width:1330,height:870});await frame(page);
  const initial=await bounds(),head=await page.locator('#layersPanelHead').boundingBox();
  await page.mouse.move(head.x+35,head.y+14);await page.mouse.down();
  await page.mouse.move(head.x-215,head.y+65,{steps:8});await page.mouse.up();await frame(page);
  const moved=await bounds();assert(Math.abs(moved.x-initial.x+250)<=1);
  await page.locator('#layersButton').click();await page.locator('#layersButton').click();await frame(page);
  assert.equal((await bounds()).x,moved.x);
  await writeFile(resolve(out,'layout.json'),JSON.stringify({results,dragged:moved.x},null,2));
  await page.context().close();
});
