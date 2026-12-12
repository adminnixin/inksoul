// 0.12.0 runs black-box release acceptance separately from the instrumented
// desktop suite. Keep both executables and web bundles tied to their own evidence.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function verify012({ root, evidence, readReport, sha, exeHash, version, web, desktop }) {
  const read = p => readFileSync(resolve(root,p));
  const json = p => JSON.parse(read(p));
  const artifactHash = p => sha(readFileSync(resolve(evidence,p)));
  const data = json('dist/build-meta.json'), qa = json('.qa/build-meta.json');
  const release = readReport('verified-release/release.json');
  assert(qa.qa && !data.qa && qa.payloadHash !== data.payloadHash);
  assert.equal(qa.releaseHash,data.payloadHash);
  assert.equal(web.build,qa.payloadHash);
  assert.equal(release.release,data.payloadHash);
  assert.equal(desktop.build,data.payloadHash);
  assert(release.noProbe && release.newProfileExact && desktop.noProbe && desktop.nativeReopen);
  assert.notEqual(release.before,release.after);
  assert.equal(new Set(release.encryptedCopies).size,2);
  assert.equal(desktop.oraSha256,artifactHash('verified-production/ginkgo-mask.ora'));
  assert(desktop.mask.changed>0 && desktop.mask.before!==desktop.mask.after);
  assert(desktop.rotation.mismatch===0 && desktop.rotation.changed>0);
  assert(desktop.large.side===4096 && desktop.large.masks===4 && desktop.large.worker===data.worker);
  const stage = json('.desktop-dist/desktop-assets.json');
  assert(stage.version===version && stage.resources.every(r=>!/(?:\.map$|test-app|\.qa\/)/.test(r.path)));
  for (const path of ['dist/'+data.entry,'dist/'+data.worker,'styles.css']) {
    const expected = sha(read(path));
    assert(stage.resources.some(r=>r.path===path && r.sha256===expected));
    assert(desktop.resources.some(r=>r.path===path && !r.probe && r.actual===expected));
  }

  const qaHash = sha(read('src-tauri/target/debug/inksoul.exe'));
  assert.notEqual(exeHash,qaHash);
  const reports = {
    shell:readReport('verified-native-ui/desktop-acceptance.json'),
    files:readReport('verified-native-files/native-files-acceptance.json'),
    recovery:readReport('verified-native-recovery/desktop-recovery-acceptance.json'),
    ai:readReport('verified-native-ai/ai-desktop.json'),
  };
  for (const [key,r] of Object.entries(reports)) {
    assert.equal(r.status,'passed',key); assert.equal(r.version,version);
    assert.equal(r.sha256??r.exeSha256,qaHash);
    assert(r.checks.length>0);
    assert.deepEqual(r.errors??r.pageErrors,[]);
    if(key!=='recovery')assert.deepEqual(r.externalRequests,[]);
    if(key==='shell'||key==='files')assert.deepEqual(r.consoleErrors,[]);
  }
  assert.equal(reports.ai.liveProviderCalls,0);
  const gpu=readReport('verified-native-ui/webview2-gpu.json');
  assert(gpu.ok && gpu.checks.length===443 && gpu.checks.every(c=>c.ok));
  assert.equal(gpu.baselineSha256,sha(read('test/gl-smoke/goldens.json')));
  const levels=readReport('verified-native-ui/ginkgo-native-results.json');
  assert(levels.nativeReopen && levels.executableSha256===qaHash && levels.version===version);
  assert.equal(levels.oraSha256,artifactHash('verified-native-ui/ginkgo-native.ora'));
  assert.equal(levels.sourceSha256,web.sourceSha256);
  assert.equal(levels.compositeRgbaSha256,web.compositeRgbaSha256);
  const brushes=readReport('verified-web/brush-library/brush-library-results.json');
  assert.equal(brushes.oraSha256,artifactHash('verified-web/brush-library/brush-library.ora'));
  assert.equal(brushes.version,version);
  assert.equal(brushes.status,'passed');assert.deepEqual(brushes.errors,[]);assert.deepEqual(brushes.externalRequests,[]);
  assert.equal(new Set(brushes.samples.map(s=>s.alphaSha256)).size,20);
  const result = name=>readReport('verified-web/'+name+'.json');
  assert.equal(result('rack-swatches/rack').distinct,20);
  assert(result('pen-readout/pen').stationaryPixelsUnchanged);
  const save=result('first-save/first-save');
  assert(save.partial.dirty && save.partial.confirm && save.partial.picks===1 && !save.final.dirty && save.reopened);
  const history=result('mask-history/history');
  for (const masks of [0,4]) assert(history.some(r=>r.size===4096&&r.masks===masks&&r.toggles===20&&r.undo===20&&r.redo===20));
  const paint=result('canvas-mask/mask');
  assert(paint.artworkUnchanged && paint.sourceUnchanged && paint.cancel && paint.undoRedo && paint.reopen);
  const layout=result('layer-layout/layout');
  for(const width of [320,390,880,1330])assert(layout.results.some(r=>r.width===width&&r.size&&r.opacity&&r.overflow<=1&&r.controls.exit&&r.controls.layers&&r.controls.color));
  const transforms=result('transform-link/transforms').cases;
  for(const name of ['move','group','scale','groupScale','nearest','rotation','groupRotation','perspective','unlinked','cancel']) {
    const c=transforms.find(x=>x.name===name);
    assert(c?.reopened && c.mismatch===0 && c.maxError===0,name);
    if(name!=='cancel')assert(c.undoRedo && c.preview.max<=1 && c.preview.aboveOne===0,name);
  }
  const edit=result('selection-ai/selection-ai');
  assert(edit.simulatedProvider && edit.paidRequests===0 && edit.result.changed>0 && edit.result.outside===0 && edit.checks.length>=10);
  const outputs=readReport('verified-reproducibility.json');
  const expected=['dist/'+data.entry,'dist/'+data.worker,'.qa/test-app.mjs','styles.css','index.html','src/vue-templates.compiled.ts'];
  assert.deepEqual(outputs.map(o=>o.path).sort(),expected.sort());
  for(const {path,main,isolated} of outputs) {
    assert.equal(main,isolated,path);assert.equal(sha(read(path)),main,path);
  }
  for(const series of ['verified-large','verified-phases']){
    const rows=readReport(series+'/cost.json');
    for(const count of [0,4]){
      const worker=readReport(series+'/worker-'+count+'.json');
      assert(worker.attempts===1 && worker.identicalBytes && worker.treeAndCompositeEqual);
      const byName=name=>rows.filter(r=>r.count===count && r.label.startsWith(name+'-'));
      const points=byName('down'), foreground=byName('foreground'), background=byName('encode');
      assert(points.length && points.every(r=>r.meta.readBytes>0 && r.meta.readBytes<=512*1024));
      assert(background.length>=5 && background.length===foreground.length);
      assert(worker.workers.length>=background.length && worker.workers.every(w=>w===data.worker));
      if(series==='verified-phases')assert(background.every(r=>r.phases?.readCalls>0 && r.phases.syncMs>=r.phases.readPixelsMs));
    }
  }
  const sessions=[];
  for(const [dir,scene,seconds] of [['soak-final-lines','sparse',1800],['soak-final-texture','texture',1800],['solo-final','texture',180]]){
    const s=readReport(dir+'/'+scene+'/measurements.json');
    assert(s.scene===scene && s.requestedSeconds===seconds && s.elapsedMs>=seconds*1000 && s.strokes>0 && s.saves.length);
    assert(s.recovery.freshProfile && s.recovery.pixelDifferences===0 && s.recovery.source==='automatic IndexedDB snapshot');
    assert.equal(s.css,sha(read('styles.css')));
    // The long runs predate the rotation-handle fix; label their pinned bundles independently.
    if(dir==='solo-final') assert.equal(s.bundle,sha(read('.qa/test-app.mjs')));
    sessions.push({scene,seconds,bundle:s.bundle,strokes:s.strokes,pixelDifferences:s.recovery.pixelDifferences});
  }
  return { version, executable:exeHash, web:data.payloadHash, webQA:qa.payloadHash, desktopQA:qaHash, sessions,
    nativeChecks:Object.fromEntries(Object.entries(reports).map(([name,r])=>[name,r.checks.length])),
    nativeGL:gpu.checks.length, releaseChecks:desktop.checks.length, liveProviderCalls:0 };
}
