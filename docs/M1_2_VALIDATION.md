# M1.2 Tauri 桌面壳验收

日期：2026-11-17。结论：**M1.2 已完成，InkSoul 0.2.0 桌面预览可运行；M1 桌面首版仍在进行中。**

## 交付

- 项目启动：根目录 `Start-InkSoul-Desktop.ps1`。已有 release 构建时直接打开窗口；`-Rebuild` 重新构建，缓存齐全时可加 `-Offline`。
- 独立可执行文件：`artifacts/m1-2/release/InkSoul-0.2.0-windows-x64/inksoul.exe`。资源已嵌入，无 Node.js、源码目录或 HTTP 预览服务运行依赖；需要机器已有 WebView2 Runtime。
- ZIP：`artifacts/m1-2/release/InkSoul-0.2.0-windows-x64.zip`，包含同一可执行文件、使用说明和许可证材料。
- 原生标识：`studio.inksoul.desktop`；固定内部地址 `https://tauri.localhost`。改变标识或 scheme 会影响持久化位置，因此后续不得随意改动。
- `.ora` 编解码器、稳定图层 ID、像素及撤销事务保持原样。浏览器版继续可用。

这是桌面开发预览。安装器、签名、干净机器、升级/回退、原生文件适配与完整恢复流程不在本轮完成范围内。

## 检查结果

环境：Windows x64；Node.js 24.15.0；Rust 1.98.1 MSVC；Tauri 2.12.4；WebView2 157；Intel Arc 140T GPU，ANGLE / Direct3D11，显示缩放 200%。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 前端构建 | 模板、TypeScript、源码守卫与目录约束通过 | `desktop-release-build.log` |
| 锁定依赖的原生构建 | debug、优化 release 均成功；release 9,905,664 字节 | `desktop-debug-build-offline.log`、`desktop-release-build.log` |
| 应用回归 | 1859 passed，0 failed，0 todo，0 leaks | `app-tests.log` |
| Rust 导航规则 | 1 passed，0 failed | `rust-tests.log` |
| 实际 release 桌面流程 | 15 项通过；无页面错误、console 错误或外部网络请求 | `release-qa/desktop-acceptance.json` |
| WebView2 GPU 套件 | 原有 443 项全部通过；基线未更新 | `release-qa/webview2-gpu.json` |
| 浏览器流程回归 | 原有 10 项全部通过 | `browser/browser-acceptance.json` |

证据目录均相对 `artifacts/m1-2/`。以上套件有重叠，不应相加为独立测试总数。Rustfmt 在本机未安装，本轮未完成自动 Rust 格式化检查；原生编译与测试已实际通过。

## 桌面流程覆盖

测试直接启动交付目录里的 release 可执行文件，以该目录为 cwd，连接它自己的 WebView2。每次验收创建新的 WebView2 用户数据目录，未读取或清除日常浏览器和真实用户画作。

1. 内部 HTTPS origin、独立窗口标题、secure context 和真实硬件 WebGL2 正常。
2. 27 个打包资源可读，其中 26 个按 SHA-256 精确核对；HTML 经 Tauri 注入 IPC 与 CSP 后按解析结构检查，WASM 实际编译成功。
3. 未授权的原生窗口命令被拒绝。
4. 关于面板识别桌面模式并说明本阶段范围。
5. 通过真实 WebView2 文件输入导入双图层样本，全部文档数据与原样本相同。
6. 通过 pointer 输入绘画；Ctrl+Z / Ctrl+Shift+Z 精确恢复笔画前后全部图层数据；B / E 切换工具。
7. F5 / Ctrl+R / Ctrl+Shift+R 不触发刷新，未保存像素不丢失。
8. F11 开关原生全屏，文档数据不变。
9. 实际 Win32 窗口缩放、最大化和恢复后画布可用、无横向溢出、文档不变。
10. 通过 UI 导出 `.ora`，从磁盘读取实际下载文件并比较所有图层数据。
11. 向真实窗口发送关闭消息后出现未保存确认；取消返回原画作，像素不变。
12. 确认退出并重新启动同一测试配置，夜间主题保留。
13. 新进程重新打开实际导出文件，所有图层数据一致。
14. 在同一 WebView2 的空白同源 iframe 内执行原有 GPU 套件，443 项通过。
15. 流程无页面错误、console 错误和外部网络请求。

**文件测试边界**：测试禁用 WebView2 的浏览器 File System Access picker，以触发原有文件输入/下载回退；CDP 只指定一次性下载目录。没有将这些结果算作原生保存框、目录权限、原位保存或保存失败保护验收。下一阶段须独立实现并验证这些流程。

**GPU 测试边界**：原套件包含绘画 GPU 与组件断言，组件夹具要求无应用图标 sprite。最初直接在应用文档内运行时 442/443 通过，唯一失败是该夹具条件不满足；改为同一 WebView2 的空白 iframe 后 443/443 通过。未删断言、未改绘画内核、未更新 golden。原始记录为 `debug-gpu-with-app-sprites.json`。

## 实现与运行边界

运行资源采用明确清单构建，不包含测试、源码、恢复快照或 source map。HTML 拖放留给应用；禁用 WebView2 自带页面缩放，避免拦截画布输入。原生桥只给主窗口事件、全屏和销毁权限；不开放文件系统或 shell API。外部页面不能导航进主窗口，帮助链接在系统浏览器打开。

原生关闭目前提供“取消继续画 / 确定退出”的基础确认。完整的保存后退出、保存失败保留、强制终止恢复、自动恢复与加密文件恢复仍属于 M1.3 / M1.4。请通过文件菜单保存作品，不能把恢复缓存当作文件保存。

初次 Cargo 在线解析停在 crates.io 索引更新；只停止了本次启动的 Cargo 进程，使用本机已有缓存离线构建成功。最初 esbuild 受沙箱父目录读取限制，同一构建在获准宿主环境成功。这些环境问题与应用运行结果分开记录。

## 复现

在 `app/` 下：

```powershell
npm.cmd ci
npm.cmd test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm.cmd run desktop:build
$env:INKSOUL_EXE = (Resolve-Path 'src-tauri/target/release/inksoul.exe').Path
$env:QA_OUT = Join-Path (Resolve-Path '../artifacts/m1-2') 'release-qa-repeat'
npm.cmd run test:desktop
```

若依赖都已缓存，可先设置 `$env:CARGO_NET_OFFLINE = 'true'`，原生测试加 `--offline`。开发窗口为 `npm.cmd run desktop:dev`，使用固定本机端口 4323；release 不依赖该服务。验收脚本需要 Windows、WebView2、PowerShell 与本项目开发依赖。

浏览器回归：运行普通预览于 4321，设置 `QA_OUT` 为新的测试目录，再执行 `node test/inksoul-qa/product-smoke.mjs`。不要覆盖历史验收目录。

## 参考与下一步

宿主配置依据 [Tauri 前端配置](https://v2.tauri.app/start/frontend/)、[窗口配置](https://v2.tauri.app/reference/config/#windowconfig) 和 [CSP 说明](https://v2.tauri.app/security/csp/)。真实 WebView2 验证使用 [Playwright 官方 WebView2 接入方式](https://playwright.dev/docs/webview2)，调试端口仅由测试子进程环境开启。

下一步 **M1.3**：原生打开、保存、另存、文件状态与权限适配。真实数位板压力/倾斜/旋转、AI 提供商、长期性能、安装器和干净机器验收仍待后续阶段。

代码改前快照在 `source-before/`；最终补丁、文件清单及摘要见 `changes.patch`、`change-manifest.json` 和 `SHA256SUMS.txt`。
