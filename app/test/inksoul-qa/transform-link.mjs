import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hash, decode, merged, copper, openMaskProject, snapshotOra, downloadFile } from './mask-project.mjs';
import { webWorkflow, frame } from './web-runner.mjs';
import { checkMask } from './transform-oracle.mjs';

const source = resolve(import.meta.dirname, '../fixtures/inksoul/ginkgo-selection.ora');
const original = hash(await readFile(source));
assert.equal(original,'359303850c27ada848f2b98ee6ee2bf8257464fcfa2d2568b11f1d8e8e464b8f');
const fingerprint = async bytes => {
  const doc = await decode(bytes);
  return [hash(await merged(bytes)), JSON.stringify(doc.nodes, (_, v) => ArrayBuffer.isView(v) ? hash(v) : v)];
};

await webWorkflow('transform-link',async ({out,browser,errors}) => {
  const cases = [];
  for (const [name,kind,group] of [
    ['move','move',false],['group','move',true],['scale','scale',false],['groupScale','scale',true],
    ['nearest','scale',false],['rotation','rotation',false],['groupRotation','rotation',true],
    ['perspective','perspective',true],['unlinked','fixed',false],['cancel','fixed',true],
  ]) {
    if (process.env.QA_TRANSFORMS && !process.env.QA_TRANSFORMS.split(',').includes(name)) continue;
    const page = await openMaskProject(browser,source,errors);
    const click = sel => page.locator(sel).click();
    const row = page.locator('.layer-row').filter({has:page.getByText(group?'秋色':'铜色',{exact:true})});
    if (!(await row.getAttribute('class')).split(' ').includes('active')) await row.locator('.layer-name').click();
    const initial = await snapshotOra(page), a = copper(await decode(initial));
    if (await page.locator('#layersList').isVisible()) await click('#layersButton');
    await page.keyboard.press('l');
    await click('#lassoTransformBtn'); await frame(page);
    const link = page.locator('#lassoLinkMasksBtn');
    assert(await link.isVisible()); assert.equal(await link.getAttribute('aria-pressed'),'true');
    let steps = 3;
    if (name==='unlinked') {
      await link.click(); assert.equal(await link.getAttribute('aria-pressed'),'false');
      await click('#undoButton'); await frame(page); assert.equal(await link.getAttribute('aria-pressed'),'true');
      await click('#redoButton'); await frame(page); assert.equal(await link.getAttribute('aria-pressed'),'false');
      steps++;
    }
    if (kind==='perspective') { await click('[data-lasso-mode=distort]'); steps++; }
    if(name==='nearest'){
      await click('#lassoSampleSel');await click('[data-id="nearest"]:visible');
      assert.equal(await page.locator('#lassoSampleSel').getAttribute('data-value'),'nearest');
    }
    const box=await page.locator('#board').boundingBox();
    const scale=Math.min((box.width-48)/640,(box.height-48)/640);
    const corner=kind==='scale'||kind==='perspective';
    const turning=kind==='rotation';
    const cx=group?275.5:175,cy=261.5;
    const x=turning?cx:corner?(group?529:328):175, y=turning?461+28/scale:corner?461:255;
    const startX=Math.round(box.x+box.width/2+(x-320)*scale), startY=Math.round(box.y+box.height/2+(y-320)*scale);
    const dx=Math.round((turning?-93:corner?84:48)*scale),dy=Math.round((turning?-35:corner?81:27)*scale);
    const rx=startX-(box.x+box.width/2+(cx-320)*scale),ry=startY-(box.y+box.height/2+(cy-320)*scale);
    const theta=Math.atan2(ry+dy,rx+dx)-Math.atan2(ry,rx);
    if(turning) {
      const covered=await page.evaluate(([x,top,y])=>({
        blocked:!!document.elementFromPoint(x,top)?.closest('#lassoToolbarStack'),
        free:document.elementFromPoint(x,y)?.id==='board',
      }),[startX,Math.round(box.y+box.height/2+(62-320)*scale)-28,startY]);
      console.log('rotate target at fit',covered);
      assert(covered.blocked && covered.free);
      await page.screenshot({path:resolve(out,name+'-handle.png')});
    }
    await page.mouse.move(startX,startY); await page.mouse.down();
    await page.mouse.move(startX+dx,startY+dy,{steps:12}); await page.mouse.up(); await page.mouse.move(3,3); await frame(page);
    await page.screenshot({path:resolve(out,name+'-preview.png')});
    const view=async()=>Buffer.from(await page.evaluate(()=>new Uint8Array(window.__wpProbe.displayBytes()).toBase64()),'base64');
    const before = await view();
    await click(name==='cancel'?'#lassoCancelBtn':'#lassoCommitBtn'); await frame(page);
    assert(!await page.evaluate(()=>window.__wpProbe.floating()));
    const applied = await snapshotOra(page), b = copper(await decode(applied));
    const metrics=checkMask(a.mask,b.mask,kind,group,dx/scale,dy/scale,name==='nearest',theta);
    if(turning)metrics.angle=theta*180/Math.PI;
    if(name!=='cancel'){
      const after=await view();
      let max=0,changed=0,aboveOne=0;
      for(let i=0;i<before.length;i+=4) {
        const delta=Math.max(...[0,1,2,3].map(c=>Math.abs(before[i+c]-after[i+c])));
        if(delta)changed++;
        if(delta>1)aboveOne++;
        max=Math.max(max,delta);
      }
      metrics.preview={max,changed,aboveOne};
      assert.equal(aboveOne,0,'live preview must match committed 8-bit rendering within one level');
      console.log('preview',name,max,changed,aboveOne);
    }
    console.log(name,metrics,b.pixels.rect,dx/scale,dy/scale);
    assert.equal(metrics.maxError,0);
    assert.equal(metrics.changed===0,kind==='fixed');
    if (kind==='move') assert.equal(metrics.changed,74014);
    if (name==='cancel') assert.deepEqual(await fingerprint(applied),await fingerprint(initial));
    else {
      assert.notDeepEqual(a.pixels.rect,b.pixels.rect);
      for (let i=0;i<steps;i++) await click('#undoButton');
      assert.deepEqual(await fingerprint(await snapshotOra(page)),await fingerprint(initial));
      for (let i=0;i<steps;i++) await click('#redoButton');
      assert.deepEqual(await fingerprint(await snapshotOra(page)),await fingerprint(applied));
    }
    const file = resolve(out,name+'.ora');
    await downloadFile(page,'存为本地 .ora 文件',file);
    await page.context().close();
    const reopened=await openMaskProject(browser,file,errors);
    const result = await fingerprint(applied);
    assert.deepEqual(await fingerprint(await readFile(file)),result);
    assert.deepEqual(await fingerprint(await snapshotOra(reopened)),result);
    await reopened.screenshot({path:resolve(out,name+'-reopened.png')});
    await reopened.context().close();
    cases.push({name,...metrics,rect:b.pixels.rect,mask:hash(b.mask),composite:result[0],undoRedo:name!=='cancel',reopened:true});
    await writeFile(resolve(out,'transforms.json'),JSON.stringify({browser:browser.version(),original,cases},null,2));
  }
  assert(cases.length>0,'no transform scenarios matched');
  assert.equal(hash(await readFile(source)),original);
});
