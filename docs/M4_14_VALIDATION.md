# M4.14 · Windows 便携版 0.11.0

解压便携包，运行 `inksoul.exe`。在已有 WebView2 Runtime 的 Windows x64 上，绘画界面由程序自身加载。按 **Ctrl+O** 打开[随包银杏工程](../artifacts/m4-14/desktop/ginkgo-native.ora)，点 **接着改**。展开「秋色」，选「铜色」，点该行 **⋯ → 从蒙版载入选区**，再打开顶栏 **fx → 色阶**。用 **Ctrl+Shift+S** 把练习另存到自己的目录。[桌面操作截图](../artifacts/m4-14/desktop/ginkgo-desktop-levels.png)

本版将截至 M4.13 的绘画工具整合进 Tauri 桌面程序，包括灰度蒙版与图层变换、蒙版载入选区、文字落款、色阶、PSD 和 A4 PDF 导出。本轮桌面验收集中在蒙版选区调色与原生工程文件。

## 用同一张画核对两个平台

2026-11-21，在隔离的 WebView2 配置中，通过 Windows 文件对话框打开 M4.12 题字原稿的副本。从铜色层蒙版载入选区，将黑场、中间调和白场设为 **42、0.78、238**。直方图统计到选区内 71,485 个非透明铜色像素。提交、撤销、重做均通过界面完成。另存 ORA 后正常退出，启动新进程，通过原生对话框打开刚保存的文件。

| 核对项 | 结果 |
| --- | --- |
| 调色与历史 | 提交态及重做态与 M4.13 Web 参考工程的解码数据一致。撤销一步，七层原始像素、组、蒙版、混合和剪贴属性恢复，临时选区覆盖值也与应用前一致。 |
| Windows 另存与重开 | 原稿副本的 SHA-256 保持相同。另存件在新进程中重开，图层数据与参考工程一致，640 × 640 合成图逐像素相同。[桌面往返结果](../artifacts/m4-14/desktop/ginkgo-native-results.json) |
| 本版 Web 对照 | Edge 使用与桌面嵌入资源相同的前端构建 `cf95d7e22214` 重跑 8 项色阶流程。选区内有 70,362 个铜色像素改变，合成图有 36,464 个像素改变，选区外零差异。[逐项记录](../artifacts/m4-14/web/workflow.json) · [合成图](../artifacts/m4-14/web/ginkgo-levels.png) |
| 桌面绘图与文件 | 桌面流程 16 项通过。Intel Arc 140T 上的 WebView2 GPU 像素断言 443 项通过。原生文件流程 16 项通过，覆盖取消、只读、损坏文件、外部修改冲突、写入失败另存和重启重开。[桌面记录](../artifacts/m4-14/desktop/desktop-acceptance.json) · [GPU 记录](../artifacts/m4-14/desktop/webview2-gpu.json) · [原生文件记录](../artifacts/m4-14/native-files/native-files-acceptance.json) |

应用测试 1,911 项、内核测试 649 项、工程往返 3 项通过，套件有交集。Rust 测试通过 11 项，依照现有测试配置跳过 1 项凭据管理器写入测试。发布程序 SHA-256 为 `c597dd9c8b696957c8572302bbc2d3d6f3c6295848927b8ad932dcc4e53cbdc8`。发布目录附文件清单，ZIP 旁附 SHA-256。

本轮使用本机 WebView2 和自动化鼠标、键盘输入。0.11.0 的实体笔复测、干净 Windows 安装和真实 AI 账户调用仍待验证。各项变换、文字插入与 PSD/PDF 导出的完整操作回放记录在各自的 Web 里程碑。

## 从源码复测

在 `app/` 下用 PowerShell 执行以下命令。每次写入新的复测目录，保留已交付的样张。

```powershell
$env:CARGO_NET_OFFLINE = 'true'
npm.cmd run desktop:build
$run = Join-Path '../.cache' ('m4-14-' + [guid]::NewGuid())
$env:INKSOUL_EXE = 'src-tauri/target/release/inksoul.exe'
$env:QA_LEVELS = '1'
$env:QA_OUT = Join-Path $run 'desktop'
npm.cmd run test:desktop
$env:QA_OUT = Join-Path $run 'native-files'
npm.cmd run test:desktop:files
```

离线构建需已缓存项目依赖。Web 对照可在同目录启动 `npm.cmd run dev`，在另一终端执行 `npm.cmd run test:web:levels`。
