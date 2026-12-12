import { writeFile,readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { webWorkflow,frame } from './web-runner.mjs';
import { openRack } from './brush-library-workflow.mjs';
import { brushTiles } from './graphite-replay.mjs';
import { copper,hash,decode,merged,openMaskProject,snapshotOra,downloadFile } from './mask-project.mjs';

const source = resolve(import.meta.dirname,'../fixtures/inksoul/ginkgo-rotated-180.ora');
const srcHash = hash(await readFile(source));
assert.equal(srcHash,'dd9062168a61aac858d8e0c78a5fc56728ba5a537b5515c278de108ec6f9c40a');
const tree = nodes => JSON.stringify(nodes,(_,v)=>ArrayBuffer.isView(v)?hash(v):v);
async function snapshot(page) {
  const file=await snapshotOra(page), doc=await decode(file);
  return {doc,tree:tree(doc.nodes),composite:hash(await merged(file)),mask:copper(doc).mask};
}
function equals(actual,expected) {
  assert(actual.tree===expected.tree,'exact layer IDs, properties, pixels, masks and order');
  assert.equal(actual.composite,expected.composite,'exact flattened image');
}
function compare(a,b,direction,selection) {
  const allowed=structuredClone(a.doc);
  copper(allowed).mask=b.mask;
  assert.equal(tree(allowed.nodes)===b.tree,true,'only the active mask should change');
  let changes=0,soft=0;
  for(let i=0;i<a.mask.length;i++) if(a.mask[i]!==b.mask[i]){
    assert(!selection||selection[i]>=128,'outside selection');
    assert(direction*(b.mask[i]-a.mask[i])>0);
    if(b.mask[i]!==255&&b.mask[i]!==0) soft++;
    changes++;
  }
  assert(changes>0); assert.notEqual(a.composite,b.composite);
  return {changes,soft,mask:hash(b.mask),composite:b.composite};
}

await webWorkflow('canvas-mask',async({out,browser,errors})=>{
  const page=await openMaskProject(browser,source,errors);
  const report={srcHash,browser:browser.version()};
  const shot=name=>page.screenshot({path:resolve(out,name+'.png')});
  const row=name=>page.locator('.layer-row').filter({has:page.getByText(name,{exact:true})});
  const click=async selector=>{await page.locator(selector).click();await frame(page);};
  const choose=async name=>{await openRack(page);await brushTiles(page,name).first().click();await frame(page);};
  const activate=async()=>{
    assert(await row('铜色').locator('.layer-name').evaluate(el=>el.clientWidth>=el.scrollWidth),'visible name beside both thumbnails in the saved panel');
    await row('铜色').locator('.mask-thumb').click(); await frame(page);
    assert(await page.locator('#maskPaintBar').isVisible());
    assert.equal(await row('铜色').locator('.mask-thumb').getAttribute('aria-pressed'),'true');
  };
  const drag=async(x1,y1,x2,y2,live,cancel=false)=>{
    const box=await page.locator('#board').boundingBox();
    const scale=Math.min((box.width-48)/640,(box.height-48)/640);
    const x=n=>Math.round(box.x+box.width/2+(n-320)*scale);
    const y=n=>Math.round(box.y+box.height/2+(n-320)*scale);
    if(cancel) await page.locator('#board').evaluate(el=>el.addEventListener('pointerdown',e=>el.pointerForCancel=e.pointerId,{once:true}));
    await page.mouse.move(x(x1),y(y1));await page.mouse.down();
    await page.mouse.move(x(x2),y(y2),{steps:24});await frame(page);
    if(live) await shot(live);
    if(cancel) await page.locator('#board').evaluate(el=>el.dispatchEvent(new PointerEvent('pointercancel',{
      bubbles:true,pointerId:el.pointerForCancel,pointerType:'mouse',isPrimary:true,button:0})));
    await page.mouse.up();await page.mouse.move(1,1);await frame(page);
  };
  try {
    await activate();
    await choose('平涂');
    const initial=await snapshot(page);
    await shot('before');
    await drag(210,220,310,270,'live');
    const painted=await snapshot(page);
    await shot('painted');
    report.hide=compare(initial,painted,-1);
    console.log('brush',report.hide);
    assert(report.hide.soft>0);
    await click('#undoButton');equals(await snapshot(page),initial);
    await click('#redoButton');equals(await snapshot(page),painted);
    await drag(160,275,318,300,null,true);
    equals(await snapshot(page),painted);
    await click('#toolEraser');
    assert.match(await page.locator('#maskPaintBar').innerText(),/橡皮恢复/);
    await drag(211,220,310,270,'restore-live');
    const revealed=await snapshot(page);
    report.restore=compare(painted,revealed,1);
    console.log('eraser',report.restore);
    await click('#undoButton'); equals(await snapshot(page),painted);
    await click('#redoButton'); equals(await snapshot(page),revealed);
    await choose('像素笔');
    await drag(201,221,305,275,'pixel-live');
    const pixel=await snapshot(page);
    report.pixel=compare(revealed,pixel,-1);
    console.log('pixel',report.pixel);
    await click('#undoButton');equals(await snapshot(page),revealed);
    await click('#redoButton');equals(await snapshot(page),pixel);
    await row('铜色').locator('.art-thumb').click();await frame(page);
    assert(!await page.locator('#maskPaintBar').isVisible());
    await row('铜色').locator('.layer-tools-btn').click();
    await page.locator('.layer-tools-popup').getByRole('button',{name:/从蒙版载入选区/}).click();
    assert(await page.evaluate(()=>window.__wpProbe.hasSelection()));
    await activate();await choose('材质铅笔');
    await drag(110,315,400,215,'grain-live');
    const selected=await snapshot(page);
    report.selected=compare(pixel,selected,-1,pixel.mask);
    console.log('selection',report.selected);
    await click('#undoButton');equals(await snapshot(page),pixel);
    await click('#redoButton');equals(await snapshot(page),selected);
    await click('#maskPaintExit');
    assert(!await page.locator('#maskPaintBar').isVisible());
    const file=resolve(out,'ginkgo-canvas-mask.ora');
    await downloadFile(page,'存为本地 .ora 文件',file);
    await row('阴影').locator('.layer-tools-btn').click();
    await page.locator('.layer-tools-popup').getByRole('button',{name:'添加蒙版并在画布上绘制'}).click();
    await frame(page);
    assert(await page.locator('#maskPaintBar').isVisible());
    assert((await snapshot(page)).doc.nodes.find(n=>n.name==='阴影').mask.every(v=>v===255));
    await row('轮廓').locator('.art-thumb').click();await frame(page);
    assert(!await page.locator('#maskPaintBar').isVisible());
    await click('#undoButton');equals(await snapshot(page),selected);
    await page.context().close();
    const reopened=await openMaskProject(browser,file,errors);
    equals(await snapshot(reopened),selected);
    assert(!await reopened.locator('#maskPaintBar').isVisible());
    await reopened.screenshot({path:resolve(out,'reopened.png')});
    assert.equal(hash(await readFile(source)),srcHash);
    Object.assign(report,{undoRedo:true,cancel:true,artworkUnchanged:true,reopen:true,sourceUnchanged:true});
    await writeFile(resolve(out,'mask.json'),JSON.stringify(report,null,2));
  } catch(error) {
    if(!page.isClosed())await shot('failure');
    console.log(errors);throw error;
  }
});
