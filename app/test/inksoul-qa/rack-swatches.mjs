import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { webWorkflow,frame } from './web-runner.mjs';
import { openRack,drawing } from './brush-library-workflow.mjs';
import { brushTiles } from './graphite-replay.mjs';

await webWorkflow('rack-swatches',async ({out,newPage,url,browser})=>{
  const page = await newPage();
  await page.goto(url);
  await page.waitForFunction(()=>window.__wpProbe?.session.home&&!window.__wpProbe.session.loadingDoc);
  const before = await page.evaluate(()=>window.__wpProbe.session.dirty);
  const rack = page.locator('#brushRackSheet');
  const report = {};
  const read = async name => {
    await page.waitForFunction(()=>{
      const samples = [...document.querySelectorAll('.brush-rack-tile-preview')];
      return samples.length && samples.every(c=>c.dataset.preview==='ready');
    });
    await frame(page);
    const info=await rack.evaluate(async el=>{
      const tiles=await Promise.all([...el.querySelectorAll('.brush-rack-tile')].map(async item=>{
        const c=item.querySelector('canvas');
        const {data}=c.getContext('2d').getImageData(0,0,c.width,c.height);
        const alpha=Uint8Array.from({length:data.length/4},(_,i)=>data[i*4+3]);
        const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',alpha)).toHex();
        const title=item.querySelector('.brush-rack-tile-name');
        const columns=new Set();
        let filled=0;
        for(let i=0;i<alpha.length;i++) if(alpha[i]){filled++;columns.add(i%c.width);}
        return {name:title.textContent,hash,columns:columns.size,filled,clipped:title.scrollWidth>title.clientWidth+1};
      }));
      const rect=el.getBoundingClientRect();
      const grid=el.querySelector('.brush-rack-grid');
      return {tiles,fits:rect.x>=0 && rect.right<=innerWidth+1 && grid.scrollWidth<=grid.clientWidth+1};
    });
    report[name]=info;
    await page.screenshot({path:resolve(out,name+'.png')});
    console.log(name,info.tiles.map(t=>[t.name,t.columns,t.clipped]));
    assert(info.fits);
    for(const tile of info.tiles) { assert(tile.columns>100,tile.name); assert(tile.filled>100); }
    return info.tiles.map(t=>t.hash);
  };
  const start=Date.now();
  await openRack(page);
  const day=await read('favorites');
  const readyWithScreenshotMs=Date.now()-start;
  const seen=[...day];
  for(const [folder,name] of [['素描','sketch'],['线描','ink'],['上色','paint']]){
    await page.getByRole('button',{name:folder,exact:true}).click();
    seen.push(...await read(name));
  }
  assert.equal(seen.length,drawing.length);
  console.log('distinct coverage',new Set(seen).size);
  assert(new Set(seen).size>=18);
  await page.getByRole('button',{name:'我的常用',exact:true}).click();
  assert.deepEqual(await read('cached'),day);
  await brushTiles(page,'材质铅笔').locator('.brush-rack-pick').press('Enter');
  assert(!await rack.isVisible());
  assert.equal(await page.evaluate(()=>window.__wpProbe.session.dirty),before);
  await page.locator('#menuButton').click(); await page.locator('[data-menu-tab="settings"]').click();
  await page.locator('#menuThemeBtn').click(); await page.getByText('夜',{exact:true}).last().click();
  if(await page.locator('#menuButton').getAttribute('aria-expanded')==='true') await page.locator('#menuButton').click();
  await page.setViewportSize({width:320,height:820}); await openRack(page);
  assert.deepEqual(await read('night-320'),day);
  await page.getByRole('button',{name:'线描',exact:true}).click();
  await read('night-ink');
  await page.locator('#brushRackClose').click();
  const result={browser:browser.version(),readyWithScreenshotMs,distinct:new Set(seen).size,report};
  await writeFile(resolve(out,'rack.json'),JSON.stringify(result,null,2));
});
