// Package the already-built desktop preview; never rebuild or overwrite a release.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,cpSync,existsSync,readdirSync,statSync} from 'node:fs';
import {resolve,dirname,relative,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {zipSync,unzipSync} from '../vendor/fflate/fflate.esm.js';
import {verify012} from './verify-012.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const pkg=JSON.parse(readFileSync(resolve(root,'package.json'),'utf8'));
const config=JSON.parse(readFileSync(resolve(root,'src-tauri/tauri.conf.json'),'utf8'));
const native=readFileSync(resolve(root,'src-tauri/Cargo.toml'),'utf8').match(/^version = "([^"]+)"/m)?.[1];
if(pkg.version!==config.version||native!==pkg.version)throw new Error('Desktop versions disagree');
const releases={
  '0.6.0':{folder:'zh-m3-3',guide:'M3_3_VALIDATION.md',browser:'zh-tilt-results.json',
    files:['tilt-flat.ora','tilt-flat-brush.json','tilt-comparison.png','brush-zh-desktop.png','brush-zh-320.png','brush-zh-390.png','two-layer-dark.png','zh-tilt-results.json','trial-renderer-test.json'],
    brush:'侧锋扁笔',preset:'tilt-flat-brush.json',samples:'tilt-flat.ora 是可编辑的双图层样本；tilt-comparison.png 从左到右展示横向侧倾、纵向侧倾、笔直立和鼠标。'},
  '0.7.0':{folder:'m3-4',guide:'M3_4_VALIDATION.md',browser:'graphite-results.json',
    files:['graphite-paper.ora','graphite-pencil.json','graphite-comparison.png','trial-ink.png','board-ink.png','trial-ui.png','board-ui.png','graphite-results.json','trial-renderer-test.json','desktop/graphite-native.ora','desktop/graphite-native-results.json','desktop/graphite-native-trial.png','desktop/graphite-native-canvas.png'],
    brush:'材质铅笔',preset:'graphite-pencil.json',samples:'graphite-paper.ora 是可编辑的压力样带；graphite-comparison.png 比较试画纸和正式图层。桌面实测原生保存的工程在 validation/desktop/graphite-native.ora。'},
  '0.8.0':{folder:'m3-5',guide:'M3_5_VALIDATION.md',browser:'watercolor-results.json',
    files:['watercolor-paper.ora','watercolor-brush.json','watercolor-comparison.png','trial-ink.png','canvas-ink.png','watercolor-trial.png','watercolor-canvas.png','watercolor-results.json','trial-renderer-test.json','desktop/watercolor-native.ora','desktop/watercolor-native-results.json','desktop/watercolor-trial.png','desktop/watercolor-canvas.png'],
    brush:'湿边水彩',preset:'watercolor-brush.json',samples:'watercolor-paper.ora 含可编辑的透明水彩层和纸白底层。watercolor-comparison.png 可对照一笔折返与抬笔叠染的差别，desktop/watercolor-native.ora 来自 Windows 原生保存。'},
  '0.9.0':{folder:'m3-6',guide:'M3_6_VALIDATION.md',browser:'brush-library-results.json',
    files:['brush-library.ora','brush-library.png','chisel-marker.json','rack-night-320.png','brush-library-results.json','desktop/brush-library-native-results.json','desktop/brush-library-native.ora','desktop/desktop-acceptance.json','desktop/webview2-gpu.json','native-files/native-files-acceptance.json'],
    rackGuide:'点已选中的顶栏画笔打开笔架，在「素描」「线描」「上色」中选笔。升级后，在画笔笔架点「补齐内置笔刷」，即可添加缺少的预设。卡片上的「编辑」可打开试画纸。',
    samples:'brush-library.png 可对照 20 支绘画笔的笔迹和用途。brush-library.ora 含纸张和 20 个命名墨迹层，可单独隐藏、编辑。'},
  '0.10.0':{folder:'m3-7',guide:'M3_7_VALIDATION.md',browser:'barrel-results.json',
    files:['barrel-paper.ora','barrel-pen.json','barrel-comparison.png','barrel-results.json','barrel-settings-320.png','desktop/barrel-native.ora','desktop/barrel-native-results.json','desktop/desktop-acceptance.json','desktop/webview2-gpu.json','native-files/native-files-acceptance.json'],
    rackGuide:'打开顶栏画笔的笔架，在「线描」选择「平尖书写笔」。卡片「编辑」里的「跟随笔杆旋转」可在示例中预览，也可保存后在画布上使用。另可直接导入 validation/barrel-pen.json。',
    samples:'barrel-comparison.png 并排展示试画与画布上的笔迹。barrel-paper.ora 含透明笔迹层和纸白层。'},
  '0.11.0':{folder:'m4-14',guide:'M4_14_VALIDATION.md',browser:'web/workflow.json',
    files:['web/workflow.json','web/ginkgo-levels.png','desktop/ginkgo-native.ora','desktop/ginkgo-native-results.json',
      'desktop/ginkgo-desktop-levels.png','desktop/desktop-acceptance.json','desktop/webview2-gpu.json','native-files/native-files-acceptance.json'],
    rackGuide:'按 Ctrl+O 打开 validation/desktop/ginkgo-native.ora，点「接着改」。选中「秋色」组里的「铜色」，用该层的 ⋯ 菜单从蒙版载入选区，再点顶栏 fx → 色阶。',
    samples:'desktop/ginkgo-native.ora 包含银杏题字、叶片、罩染和两张蒙版。web/ginkgo-levels.png 可供对照。'},
  '0.12.0':{folder:'optimization-20261211',guide:'INKSOUL_0_12_VALIDATION.md',browser:'verified-web/levels/workflow.json',
    desktop:['verified-production/desktop-release.json'],
    files:[
      'verified-production/desktop-release.json','verified-production/ginkgo-mask.ora','verified-production/mask-live.png',
      'verified-production/rack.png','verified-production/rotation.png','verified-release/release.json',
      'verified-web/brush-library/brush-library.ora','verified-web/brush-library/brush-library.png',
      'verified-web/levels/workflow.json','verified-web/first-save/first-save.json','verified-web/mask-history/history.json',
      'verified-web/transform-link/transforms.json','verified-web/canvas-mask/mask.json','verified-web/layer-layout/layout.json',
      'verified-web/selection-ai/selection-ai.json','verified-web/pen-readout/pen.json',
      'verified-reproducibility.json','verified-large/cost.json',
      'verified-large/worker-0.json','verified-large/worker-4.json',
      'verified-phases/cost.json','verified-phases/worker-0.json',
      'verified-phases/worker-4.json',
      'soak-final-lines/sparse/measurements.json',
      'soak-final-texture/texture/measurements.json',
      'solo-final/texture/measurements.json',
    ],
    rackGuide:'顶栏再点一次当前画笔可打开笔架。用 Ctrl+O 打开 validation/verified-production/ginkgo-mask.ora，点「接着改」，再点「铜色」层的黑白蒙版缩略图。画笔隐藏，橡皮恢复。先另存为练习副本可以保留样本。',
    samples:'validation/verified-web/brush-library/brush-library.ora 有 20 个独立笔迹层。选择图层旁的眼睛可逐个对照。'},
};
const release=releases[pkg.version];
if(!release)throw new Error('No release evidence profile for '+pkg.version);
const evidence=resolve(root,'../artifacts',release.folder);
const out=resolve(evidence,'release',`InkSoul-${pkg.version}-windows-x64`);
const archive=out+'.zip';
const verifyOnly=process.argv.includes('--verify-only');
if(!verifyOnly && [out,archive,archive+'.sha256'].some(path=>existsSync(path)))throw new Error('Release already exists; preserve it and choose a new release version');
const exe=resolve(root,'src-tauri/target/release/inksoul.exe');
if(!existsSync(exe))throw new Error('Build the release executable first');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const exeHash=sha(readFileSync(exe));
const readReport=name=>JSON.parse(readFileSync(resolve(evidence,name),'utf8'));
const desktopReports=(release.desktop ?? ['native-files/native-files-acceptance.json','desktop/desktop-acceptance.json']).map(readReport);
if(desktopReports.some(report=>report.status!=='passed'||report.sha256!==exeHash||report.version!==pkg.version||report.errors.length||report.consoleErrors.length||report.externalRequests.length||!report.checks.length))throw new Error('Native acceptance does not match this executable');
const browserReport=readReport(release.browser);
if(browserReport.failure||browserReport.errors.length||!browserReport.checks.length)throw new Error('Browser acceptance is incomplete');
const summary=pkg.version==='0.12.0' ? verify012({root,evidence,readReport,sha,exeHash,version:pkg.version,
  web:browserReport,desktop:desktopReports[0]}) : null;
if(pkg.version==='0.11.0'){
  const levels=readReport('desktop/ginkgo-native-results.json');
  const assets=JSON.parse(readFileSync(resolve(root,'.desktop-dist/desktop-assets.json'),'utf8'));
  if(!assets.resources.some(r=>r.path==='dist/weebpaint-'+browserReport.build+'.mjs')||
     levels.version!==pkg.version||levels.executableSha256!==exeHash||!levels.nativeReopen||
     levels.oraSha256!==sha(readFileSync(resolve(evidence,'desktop/ginkgo-native.ora')))||
     browserReport.pngSha256!==sha(readFileSync(resolve(evidence,'web/ginkgo-levels.png')))||
     levels.sourceSha256!==browserReport.sourceSha256||levels.compositeRgbaSha256!==browserReport.compositeRgbaSha256)
    throw new Error('Desktop artwork or Web build does not match the verified levels workflow');
}else if(!summary&&browserReport.externalRequests.length)throw new Error('Unexpected browser brush requests');
if(pkg.version==='0.7.0'){
  const graphite=readReport('desktop/graphite-native-results.json'), render=readReport('trial-renderer-test.json');
  if(browserReport.version!==pkg.version||browserReport.status!=='passed'||graphite.executableSha256!==exeHash||!graphite.nativeReopen||
     graphite.oraSha256!==sha(readFileSync(resolve(evidence,'desktop/graphite-native.ora')))||
     graphite.comparison.testedPixels!==6048||graphite.comparison.maxCoreError>2||
     !render.cases.some(item=>item.renderer==='SoftGl2Port'&&item.grainParity?.maximum<=2))throw new Error('Graphite samples did not pass cross-surface and cross-renderer checks');
}
if(pkg.version==='0.8.0'){
  const nativeWet=readReport('desktop/watercolor-native-results.json'), render=readReport('trial-renderer-test.json');
  if(browserReport.status!=='passed'||browserReport.version!==pkg.version||!nativeWet.nativeReopen||
     nativeWet.executableSha256!==exeHash||nativeWet.oraSha256!==sha(readFileSync(resolve(evidence,'desktop/watercolor-native.ora')))||
     browserReport.oraSha256!==sha(readFileSync(resolve(evidence,'watercolor-paper.ora'))))throw new Error('Watercolor evidence does not match this release');
  for(const measurements of [browserReport.watercolor,nativeWet]){
    if(measurements.comparison.count!==23936||measurements.comparison.maximum>3||measurements.board.glazed<=measurements.board.joined*1.8)throw new Error('Incomplete watercolor pressure and glazing checks');
  }
  if(!render.cases.some(c=>c.renderer==='SoftGl2Port'&&c.watercolorParity?.maximum<=2)||
     !render.cases.some(c=>c.contextLost&&c.watercolorLossParity?.maximum<=2))throw new Error('Watercolor renderer comparison is incomplete');
}
if(pkg.version==='0.9.0'){
  const native=readReport('desktop/brush-library-native-results.json');
  const ids=JSON.parse(readFileSync(resolve(root,'builtin-brushes.json'),'utf8')).filter(b=>b.tool==='brush').map(b=>b.id);
  for(const result of [browserReport,native]){
    if(result.version!==pkg.version||result.samples?.length!==20||ids.length!==20||
       ids.some(id=>!result.samples.some(s=>s.id===id&&s.inkPixels>160))||
       new Set(result.samples.map(s=>s.alphaSha256)).size!==20)throw new Error('Incomplete brush library swatches');
  }
  if(browserReport.status!=='passed'||browserReport.oraSha256!==sha(readFileSync(resolve(evidence,'brush-library.ora')))||
     !native.nativeReopen||native.executableSha256!==exeHash||native.oraSha256!==sha(readFileSync(resolve(evidence,'desktop/brush-library-native.ora'))))
    throw new Error('Brush library evidence does not match this release');
}
for(const file of release.files)if(!existsSync(resolve(evidence,file)))throw new Error('Missing sample or evidence: '+file);
if(pkg.version==='0.10.0'){
  const pen=readReport('desktop/barrel-native-results.json');
  if(browserReport.status!=='passed'||browserReport.version!==pkg.version||pen.version!==pkg.version||!pen.nativeReopen||
     pen.executableSha256!==exeHash||pen.oraSha256!==sha(readFileSync(resolve(evidence,'desktop/barrel-native.ora')))||
     browserReport.oraSha256!==sha(readFileSync(resolve(evidence,'barrel-paper.ora')))||!readReport('barrel-pen.json').shape.followTwist)
    throw new Error('Barrel rotation samples do not match the release');
  for(const m of [browserReport.measurements,browserReport.eraser,pen]){
    for(const surface of [m.trial,m.board]){
      if(surface.angles.length!==4||!(surface.turning[1]>3*surface.turning[0]))throw new Error('Missing barrel rotation measurements');
    }
  }
}
const metadata=JSON.parse(execFileSync('cargo',['metadata','--locked','--offline','--filter-platform','x86_64-pc-windows-msvc','--format-version','1','--manifest-path',resolve(root,'src-tauri/Cargo.toml')],{encoding:'utf8',maxBuffer:20*1024*1024,windowsHide:true}));
const reachable=new Set(metadata.resolve.nodes.map(x=>x.id));
if(!existsSync(resolve(root,'../docs',release.guide)))throw new Error('Missing validation guide');
if(summary){
  const guide = readFileSync(resolve(root,'../docs',release.guide),'utf8');
  for(const [,url] of guide.matchAll(/\]\(([^)]+)\)/g)) {
    if(/^(?:https:\/\/|#)/.test(url))continue;
    const path=url.replace('../artifacts/'+release.folder+'/','');
    if(path===url || !release.files.includes(path))throw new Error('Unpackaged guide link: '+url);
  }
}
if(verifyOnly){
  console.log(JSON.stringify(summary ?? {version:pkg.version,exeHash},null,2));
  process.exit(0);
}
mkdirSync(out,{recursive:true});
copyFileSync(exe,resolve(out,'inksoul.exe'));
copyFileSync(resolve(root,'LICENSE'),resolve(out,'WeebPaint-LICENSE.txt'));
cpSync(resolve(root,'.desktop-dist/licenses'),resolve(out,'licenses'),{recursive:true});
const dependencies=[];
for(const p of metadata.packages.filter(p=>reachable.has(p.id)&&p.source)){
  const source=dirname(p.manifest_path),dest=resolve(out,'licenses/native',`${p.name}-${p.version}`);
  const names=readdirSync(source).filter(n=>/^(licen[sc]e|copying|notice|copyright)([.-]|$)/i.test(n));
  if(names.length)mkdirSync(dest,{recursive:true});
  for(const n of names)cpSync(resolve(source,n),resolve(dest,n),{recursive:true});
  dependencies.push({name:p.name,version:p.version,license:p.license,repository:p.repository,notices:names});
}
writeFileSync(resolve(out,'licenses/native-dependencies.json'),JSON.stringify(dependencies,null,2)+'\n');
writeFileSync(resolve(out,'README.txt'),summary ? `墨魂 InkSoul ${pkg.version} · Windows x64 便携预览版

解压完整目录，在装有 Microsoft Edge WebView2 运行时的 Windows 上运行 inksoul.exe。
应用自带绘画界面。离线绘画无需账户、开发工具或预览服务器。本地预览包未签名。
${release.rackGuide}
${release.samples}

Ctrl+S 保存当前画稿，Ctrl+Shift+S 另存，Ctrl+Z 撤销，Ctrl+Shift+Z 重做。
导出副本不替换原稿。原生读写上限为编码后 256 MiB，加密开销也计入。
保存提示若显示较早版本已写入，请等当前操作结束再保存一次。
意外退出后重启可查看已有恢复记录。恢复的画作请另存，加密画作需要原密码。
保留原始 .ora 或加密工程。第三方工具可能忽略墨魂灰度蒙版。PSD 中的文字为栅格图层。

可选的生成式 AI 默认关闭。启用并配置个人密钥后，服务商可能按量收费。
选区重绘会先预览要发送的画面与蒙版。确认时将明文图像、蒙版及提示词发送给 OpenAI。
加密原稿也会发送已解密的预览内容。不要提交无权分享的内容。局部结果不会写入最近生成缓存。

Extract the entire folder and run inksoul.exe on Windows x64 with WebView2.
This unsigned preview supports offline drawing. Choose Keep editing to unlock an opened project.
Ctrl+O opens a file. Ctrl+S saves, and Ctrl+Shift+S saves a separate project.
Optional online edits use your own OpenAI account and send the confirmed plaintext preview, mask and prompt.
Keep the original project, as other editors may ignore private grayscale masks.

绘画底座采用 WeebPaint，版权声明见 WeebPaint-LICENSE.txt。
https://github.com/fangzhangmnm/weebpaint
Native dependency notices and the resolved inventory are in licenses/.
本版检查范围见 ${release.guide}。manifest.json 列出文件校验值。
inksoul.exe SHA-256   ${exeHash}
` : `墨魂 InkSoul ${pkg.version} — Windows x64 中文便携预览版

解压整个目录后运行 inksoul.exe；本机需已有 Microsoft Edge WebView2 Runtime。程序自带绘画界面，不用启动服务器。
新用户默认简体中文。恢复中文：顶部菜单 → Settings（设置）→ Language（语言）→ 中文。你原有的作品名与图层名不做翻译。
${release.rackGuide ?? `点已选中的顶栏画笔打开笔架，在“我的常用”里选“${release.brush}”。卡片上的“编辑”可打开试画纸。
旧笔架若没有这支笔：点笔架的“导入单支笔刷（JSON）”，选 validation/${release.preset}，不要重置笔架。`}
validation/ 中的样本：${release.samples}
界面字体优先使用本机微软雅黑，无需下载字体。真实数位板手感、干净机器安装与在线 AI 调用未在本轮验收。
Ctrl+O 打开；Ctrl+S 保存；Ctrl+Shift+S 另存为。
已有文件打开后点击「接着改」解锁编辑。只读文件可另存。
导出副本继续编辑原文件；取消/失败保留未保存修改。
关闭有修改的窗口时可保存并退出、丢弃并退出或取消。
异常退出后，重新启动 InkSoul 并点击「恢复」。恢复画作需要另存。
加密画作恢复时需要原密码。原生工程文件大小上限为 256 MiB。
在设置中启用生成式 AI，再打开「文件 → AI 生成图层」。保存自己的 OpenAI API 密钥后点击「生成一张」。
请求使用 OpenAI 账户额度，默认启用自动内容审核。可清除最近生成图，也可单独移除密钥。

Run inksoul.exe. The executable embeds its frontend; no preview server,
Node.js or source checkout is required at runtime.
Ctrl+O: native Open. Ctrl+S: Save. Ctrl+Shift+S: Save As.
Save As changes the current file after success; exporting a copy does not.
Opened files retain the existing editing lock: choose Keep editing to draw.
Read-only files can be saved as a new file. Maximum native project size: 256 MiB.
F11: fullscreen. Ctrl+Z / Ctrl+Shift+Z: undo / redo.
Closing with edits offers Save and quit, Discard and quit, and Cancel.
After an abnormal exit, reopen InkSoul to recover an unsaved copy.
Encrypted snapshots require the original password.
Enable generative AI in Settings, then open File → Generate AI layer. Save your OpenAI API key and choose Generate one image.
Submitted requests use your OpenAI credits. The panel can clear the latest image and remove the saved key.

This preview is unsigned and portable. The Windows installer is scheduled for M1.5.
Folder galleries, file associations, physical pen validation, clean machines,
network filesystems, physical full-disk/power-loss and upgrades remain unverified.

Drawing foundation: WeebPaint, MIT.
https://github.com/fangzhangmnm/weebpaint
Fixed upstream commit: 2300f5955e6cbe9a7daf69f5c5939a4ca4823c8f
Tauri: https://github.com/tauri-apps/tauri (MIT OR Apache-2.0)
License files and a resolved native dependency inventory are in licenses/.
A complete distribution license audit remains in M5.

Executable SHA-256: ${exeHash}
详见 ${release.guide}；manifest.json 列出各文件的 SHA-256。
`);
mkdirSync(resolve(out,'validation'));
if(summary)writeFileSync(resolve(out,'validation','builds.json'),JSON.stringify(summary,null,2)+'\n');
for(const file of release.files){
  const dest=resolve(out,'validation',file);
  mkdirSync(dirname(dest),{recursive:true});copyFileSync(resolve(evidence,file),dest);
}
const validationText=readFileSync(resolve(root,'../docs',release.guide),'utf8');
writeFileSync(resolve(out,release.guide),validationText.replaceAll('../artifacts/'+release.folder+'/','validation/'));
const files=[];
function walk(dir){for(const item of readdirSync(dir,{withFileTypes:true})){const p=resolve(dir,item.name);if(item.isDirectory())walk(p);else files.push({path:relative(out,p).replaceAll('\\','/'),bytes:statSync(p).size,sha256:sha(readFileSync(p))});}}
walk(out);
writeFileSync(resolve(out,'manifest.json'),JSON.stringify({version:pkg.version,platform:'windows-x64',executableSha256:exeHash,files},null,2)+'\n');
const prefix=basename(out)+'/';
const entries=Object.fromEntries([...files.map(item=>item.path),'manifest.json'].map(name=>[prefix+name,new Uint8Array(readFileSync(resolve(out,name)))]));
writeFileSync(archive,zipSync(entries,{level:6}),{flag:'wx'});
const archivedBytes=readFileSync(archive),unpacked=unzipSync(archivedBytes);
if(Object.keys(unpacked).length!==Object.keys(entries).length||Object.entries(entries).some(([path,bytes])=>!unpacked[path]||sha(unpacked[path])!==sha(bytes)))throw new Error('Archive verification failed');
const archiveHash=sha(archivedBytes);
writeFileSync(archive+'.sha256',`${archiveHash}  ${basename(archive)}\n`,{flag:'wx'});
console.log(JSON.stringify({directory:out,archive,archiveHash,exeHash,files:files.length,verifiedArchiveEntries:Object.keys(unpacked).length,nativePackages:dependencies.length,missingTopLevelNotices:dependencies.filter(x=>!x.notices.length).map(x=>x.name)},null,2));
