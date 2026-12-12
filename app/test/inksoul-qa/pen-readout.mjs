import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { webWorkflow,frame } from './web-runner.mjs';
import { openRack } from './brush-library-workflow.mjs';
import { brushTiles } from './graphite-replay.mjs';

await webWorkflow('pen-readout',async ({out,newPage,url,browser}) => {
  const page=await newPage();
  await page.goto(url);
  await page.waitForFunction(()=>window.__wpProbe?.session.home && !window.__wpProbe.session.loadingDoc);
  const dirty=()=>page.evaluate(()=>window.__wpProbe.session.dirty);
  const before=await dirty();
  await openRack(page);
  await brushTiles(page,'侧锋扁笔').getByTitle('编辑',{exact:true}).click();
  const pad=page.locator('canvas.brush-trial-canvas');
  await pad.waitFor({state:'visible'});
  await page.getByRole('button',{name:'自由试画',exact:true}).click(); await frame(page);
  const cdp=await page.context().newCDPSession(page);
  const box=await pad.boundingBox(),x=Math.round(box.x+0.26*box.width),y=Math.round(box.y+box.height/2);
  const send=async(type,force,tiltX,tiltY,twist,dx=0)=>{
    await cdp.send('Input.dispatchMouseEvent',{type,x:x+dx,y,button:type==='mouseMoved'?'none':'left',
      buttons:type==='mouseReleased'?0:1,pointerType:'pen',force,tiltX,tiltY,twist});
    await frame(page);
  };
  const data=()=>page.locator('.trial-sensors').innerText();
  const raster=()=>pad.evaluate(c=>c.toDataURL());
  await send('mousePressed',0.2,12,-18,37);
  const start=await data(),initial=await raster();
  await send('mouseMoved',0.8,33,20,123);
  const hold=await data();
  console.log({start,hold});
  assert.match(start,/20%/);
  assert.match(hold,/80%/); assert.match(hold,/44%/);
  assert.match(hold,/33° \/ 20°/); assert.match(hold,/123°/);
  assert.match(hold,/原地采样 1/);
  assert.equal(await raster(),initial,'stationary packets must not deposit ink');
  for(let i=1;i<=9;i++) await send('mouseMoved',0.8,33,20,123);
  assert.equal(await raster(),initial);
  for(let i=1;i<=14;i++) await send('mouseMoved',0.8,33,20,123,i*10);
  await send('mouseReleased',0,0,0,0,140);
  assert.notEqual(await raster(),initial);
  const end=await data();
  assert.match(end,/原地采样 10/);
  assert.match(end,/80%/);
  await page.screenshot({path:resolve(out,'pen.png')});
  await page.setViewportSize({width:320,height:770});
  await pad.scrollIntoViewIfNeeded(); await frame(page);
  await page.screenshot({path:resolve(out,'pen-320.png')});
  assert(await page.locator('.trial-sensors').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.locator('.brush-trial-clear').click(); await frame(page);
  assert(!/\d+%/.test(await data()));
  await page.locator('#brushSettingsCancel').click();
  assert.equal(await dirty(),before);
  await writeFile(resolve(out,'pen.json'),JSON.stringify({browser:browser.version(),source:'simulated CDP pen',start,hold,end,
    stationaryPixelsUnchanged:true,dirtyUnchanged:true},null,2));
});
