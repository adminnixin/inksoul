# M1.4 自动恢复与退出保存

2026-11-17 · InkSoul 0.4.0 · Windows x64 便携预览

解压 [便携版 ZIP](../artifacts/m1-4/release/InkSoul-0.4.0-windows-x64.zip) 后运行 `inksoul.exe`。本机需要已有 Microsoft Edge WebView2 Runtime。源码工作区可用 `Start-InkSoul-Desktop.ps1` 启动。

## 桌面行为

| 场景 | 行为 |
| --- | --- |
| 停笔后空闲约 5 秒 | 本地未保存作品进入快照写入队列。落盘时间随画作大小、可用存储和当前操作变化；窗口进入后台时也会尝试生成快照 |
| 强制终止后重新启动 | 点击「恢复」打开最新可用快照，画作显示为待保存。快照保留到另存成功或明确丢弃，恢复后再次异常终止仍可恢复 |
| 加密画作 | 快照使用原 .ora.zip 密码容器。恢复需要原密码，继续编辑和保存时沿用加密格式 |
| 保存并退出 | 已有可写文件原位保存；临时或只读画作打开原生另存框。只有保存完成后才关闭窗口 |
| 保存失败或用户取消 | 返回原画布并保留未保存状态。实际写入失败时会尝试立即更新恢复快照；已有成功快照仍可用 |
| 丢弃并退出 | 清理当前作品的恢复记录后关闭，磁盘作品保留此前保存的版本 |

恢复使用同一 InkSoul WebView2 配置中的 IndexedDB。恢复时持有该记录的会话锁，解密和解码完成后才进入现有换画流程。恢复件使用新文件身份，用户选择另存路径后才获得写入授权。快照记录只保存最近一次成功提交的完整工程，恢复粒度以最后一份已提交的快照为准，撤销历史随进程结束。

快照与正式保存共用现有 OpenRaster 编码。快照可以包含已经提交的笔画、图层及工程数据。仍处于预览的填色、进行中的笔画或临时变换应先确认后保存。

## 验收

环境为本机 Windows x64、Node.js 24.15.0、Rust MSVC、锁定的 Tauri 2 与 WebView2，GPU 为 Intel Arc 140T / ANGLE D3D11。以下证据位于 `artifacts/m1-4/`。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 前端类型、构建守卫、原生离线优化构建 | 通过 | final-build.log |
| 应用回归 | 1867 通过，0 失败，0 泄漏 | app-tests-final.log |
| Rust 测试 | 7 通过 | rust-tests.log |
| 工程往返 | 3 通过 | roundtrip.log |
| Windows 强制终止及恢复 | 12 项 | release-qa/recovery/desktop-recovery-acceptance.json |
| Windows 原生文件回归 | 16 项 | release-qa/native-files/native-files-acceptance.json |
| 桌面宿主回归 | 15 项 | release-qa/desktop/desktop-acceptance.json |
| WebView2 GPU 原断言 | 443 项，沿用原像素基线 | release-qa/desktop/webview2-gpu.json |
| 浏览器回归 | 10 项 | browser/browser-acceptance.json |

Windows 验收使用隔离的 WebView2 配置、实际窗口关闭请求和系统文件对话框。强制终止用 `taskkill /T /F` 限定到本次测试进程树。恢复后的画布与重新打开的保存文件均逐项比较图层数据、图层 ID 和像素。测试还覆盖两次连续强制终止、退出取消、另存取消、原文件被移动、解密取消与错密码重试、损坏快照保留和显式丢弃。

配额检查在测试页的 IndexedDB 写入边界注入 `QuotaExceededError`，验证备用快照和内存编辑仍可用。物理磁盘耗尽、物理断电、干净机器、升级回退、真实数位板与其他显卡待验收。Windows 安装器属于 M1.5。本报告中的测试套件有交集，请分别读取各自结果。

首次构建遇到受限环境的 esbuild 父目录读取错误，改在宿主离线构建。首轮应用测试定位到新增 Web Locks 用法需要纳入现有存储名单，最终测试已覆盖其命名空间。原生验收先后修正了移动目标后的冲突确认操作和密码输入等待条件。原始运行日志保存在同一证据目录。

## 复现

在 `app/` 下执行。为每套桌面测试设置新的 `QA_OUT` 路径。

```powershell
npm.cmd test
npm.cmd run test:roundtrip
cargo test --locked --offline --manifest-path src-tauri/Cargo.toml
$env:CARGO_NET_OFFLINE = 'true'
npm.cmd run desktop:build
$env:INKSOUL_EXE = (Resolve-Path 'src-tauri/target/release/inksoul.exe').Path
$env:QA_OUT = Join-Path (Resolve-Path '../artifacts/m1-4') 'repeat-recovery'
npm.cmd run test:desktop:recovery
$env:QA_OUT = Join-Path (Resolve-Path '../artifacts/m1-4') 'repeat-native-files'
npm.cmd run test:desktop:files
$env:QA_OUT = Join-Path (Resolve-Path '../artifacts/m1-4') 'repeat-desktop'
npm.cmd run test:desktop
```

改前源码位于 `source-before/`，变更补丁及摘要见 `changes.patch` 与 `change-manifest.json`。便携版核验见 `release-verification.json` 与 `SHA256SUMS.txt`。
