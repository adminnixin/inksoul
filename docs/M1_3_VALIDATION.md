# M1.3 原生文件工作流验收

日期：2026-11-17。结论：**M1.3 已完成，InkSoul 0.3.0 Windows 桌面预览可运行；M1 桌面首版仍在进行中。**

## 使用与交付

- 项目入口：根目录 `Start-InkSoul-Desktop.ps1`；重新构建使用 `-Rebuild`，依赖已缓存时可加 `-Offline`。
- 独立程序：`artifacts/m1-3/release/InkSoul-0.3.0-windows-x64/inksoul.exe`。
- ZIP：`artifacts/m1-3/release/InkSoul-0.3.0-windows-x64.zip`。
- 包内保留说明、来源与许可证材料。前端资源已嵌入程序，不需要源码、Node.js 或预览服务；运行机器需已有 WebView2 Runtime。

| 操作 | 行为 |
| --- | --- |
| Ctrl+O / 文件 → 新建 / 打开 → 打开本地文件 | Windows 对话框打开 .ora / .ora.zip；完整解码成功后才进入现有换画确认流程 |
| Ctrl+S / 顶栏保存 | 临时画作选择文件；已有文件原位保存；只读文件转另存 |
| Ctrl+Shift+S / 文件 → 另存为 | 保存成功后切换到选定文件；取消或失败不切换身份、不清 dirty |
| 文件 → 导出与另存 → 导出工程副本 | 写出副本，继续编辑原文件；导出不清 dirty |
| 已有文件的「接着改」 | 沿用底座的编辑锁；只读标识另行表示操作系统写权限，解锁编辑不改变磁盘权限 |

顶栏显示文件名和未保存 / 保存中 / 已保存 / 只读状态，悬停显示路径。外来且没有 WeebPaint 格式痕迹的 ORA 沿用导入为新文档的策略，不自动原位覆写。损坏输入不替换当前画作。

## 验证结果

环境：本机 Windows x64、Node.js 24.15.0、Rust MSVC、Tauri 2.12.4 / dialog 2.8.3、WebView2 157、Intel Arc 140T / ANGLE D3D11，200% 显示缩放。记录均位于 `artifacts/m1-3/`。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 类型、模板、目录与源码守卫、前端打包、优化原生构建 | 通过，锁定依赖离线构建 | desktop-release-build.log |
| 应用回归 | 1866 passed，0 failed，0 todo，0 leaks | app-tests.log |
| Rust 文件和导航 | 7 passed | rust-tests.log |
| 完整工程往返 | 3 passed | roundtrip.log |
| 实际发布包原生文件流程 | 16 项通过 | release-qa/native-complete/native-files-acceptance.json |
| 实际发布包窗口与宿主回归 | 15 项通过 | release-qa/desktop/desktop-acceptance.json |
| 原有 WebView2 GPU 断言 | 443 项通过，golden 未改 | release-qa/desktop/webview2-gpu.json |
| 浏览器回归 | 10 项通过 | browser/browser-acceptance.json |

套件有交集，不相加为独立测试总数。没有真实数位板、其他 GPU 或干净机器验收。

## 原生文件证据

验收直接运行交付目录内的 exe，以它所在目录为 cwd；WebView2 配置和全部画作位于独立测试目录。用真实 Windows Open/Save 对话框选文件，测试驱动只操作该 PID 所属的窗口、文件名框和按钮；没有把 mock picker 或浏览器下载当作原生验收。

覆盖首次保存与取消、中文/空格路径、原位保存、另存取消和成功、覆盖确认、导出副本身份、打开取消、脏文档挽留、重新打开与编辑锁、只读文件另存、损坏输入、外部修改取消与确认、目标移动后的失败保留和另存救回，以及进程重启后全部图层数据一致。额外验证受保护 Windows DACL 在原位保存和另存覆盖后保持原样。

适配器测试验证二进制包、时间戳、拒绝只读写入、读取不默许外部修改、确认只接受已观察的版本，以及损坏响应。真实 session 测试覆盖编码/写入错误、取消、身份切换、并发保存去重和保存期间的新编辑保持 dirty。Rust 测试覆盖未经授权的路径/令牌、只读、外部变更保留时间戳、删除、空写/超限、替换时共享锁失败清理、附加文件流保留与往返。

## 文件权限与写入约定

原生权限只给主窗口。选择器在 Rust 端创建当前进程内的随机授权 ID；读写只接受 ID，没有任意路径或目录枚举命令。一般 filesystem/dialog 插件 IPC 仍无权限。原生文件上限为 **256 MiB**，不等于解压后文档大小或专业大画布性能保证。

已有文件先核对时间、长度和内容摘要；写入到同目录临时文件并同步，再次核对后调用 Windows ReplaceFile，保留目标权限与附加流。替换附带随机备份：正常成功清理；部分失败时保留恢复文件并在错误信息中给出位置。若清理被占用，已提交的保存仍成功，旧备份保留。新文件提交不覆盖意外出现的同名文件。这里没有承诺断电耐久性、跨进程原子比较交换或任意文件系统上的同等保证。

原生文件授权不会写进持久化存储，重启后通过打开对话框重新授权。加密文件仍走已有容器编码，未添加明文回退；本次完整真实对话框矩阵使用明文 ORA，加密文件和加密恢复的端到端验收仍待补充。

## 明确未完成的范围

M1.4 将处理自动恢复、退出时保存 / 失败 / 取消、强制终止与异常恢复。当前关闭窗口仍为“取消返回画布 / 确定直接退出”的基础未保存确认。请先保存文件，不把缓存当作文件保存。

文件夹图库、文件关联双击启动、最近文件列表、安装器、签名、干净机器、升级/回退、磁盘满与断电注入、网络盘和真实数位板不在本轮完成范围内。浏览器文件夹入口继续保留；AI 接入不在 M1.3 内。

首次构建在受限环境下遇到 esbuild 父目录读取拒绝；同一命令在获准宿主环境成功。原生测试驱动初次等待过早、UI Automation 未返回文件名控件、丢弃按钮匹配不准确的记录保留在 `native-files/`、`native-attempt-02/`、`native-attempt-03/`；改为等待启动完成、限定 PID 的 Win32 控件与实际按钮文案后通过，没有修改产品来绕过这些测试。

补充权限验收时，本机 PowerShell 模块自动加载失败，改用 .NET ACL API；系统覆盖确认是 Task Dialog，最终依据 Windows SDK 的 `TDM_CLICK_BUTTON` 操作其 Yes 按钮。中间失败证据保留在 `release-qa/native*` 的其他目录，只有 `native-complete` 是最终 16 项通过记录。最终两套桌面报告的 exe SHA-256 均为 `ffae7cc433eb54244009d9227aea35fee0cb8b6b4fbe017169d9b5206fddbd24`。Rustfmt 未安装，本轮未执行自动 Rust 格式检查；原生编译和测试均已通过。

## 复现与恢复材料

在 `app/` 目录运行：

```powershell
npm.cmd test
npm.cmd run test:roundtrip
cargo test --locked --offline --manifest-path src-tauri/Cargo.toml
$env:CARGO_NET_OFFLINE = 'true'
npm.cmd run desktop:build
$env:INKSOUL_EXE = (Resolve-Path 'src-tauri/target/release/inksoul.exe').Path
$env:QA_OUT = Join-Path (Resolve-Path '../artifacts/m1-3') 'repeat-native'
npm.cmd run test:desktop:files
$env:QA_OUT = Join-Path (Resolve-Path '../artifacts/m1-3') 'repeat-desktop'
npm.cmd run test:desktop
```

每次复现使用新的 QA_OUT，保留历史证据。浏览器回归可在独立端口启动普通预览，设置 QA_URL 后运行 `test/inksoul-qa/product-smoke.mjs`。绘画源码的改前快照在 `source-before/`；最终变更见 `changes.patch`、`change-manifest.json` 和 `SHA256SUMS.txt`。原 M1.2 可执行文件与 M0 恢复入口均保留。

原生接入依据 [Tauri Dialog 官方说明](https://v2.tauri.app/plugin/dialog/)、[tempfile 提交接口](https://docs.rs/tempfile/3.27.0/tempfile/struct.NamedTempFile.html#method.persist_noclobber) 和 [Windows ReplaceFileW 的权限及失败语义](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew)。系统确认框验收使用官方 [Task Dialog 按钮消息](https://learn.microsoft.com/en-us/windows/win32/controls/tdm-click-button)。
