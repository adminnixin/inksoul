# WeebPaint 来源与本地改动

- 上游：https://github.com/fangzhangmnm/weebpaint
- 固定提交：`2300f5955e6cbe9a7daf69f5c5939a4ca4823c8f`
- 提交日期：2026-11-12
- 上游版本：v0.14.89
- 正式源码：`app/`，从固定提交的完整 Git archive 导入。
- 原始归档：`.research/weebpaint-2300f595.tar`
- 归档 SHA-256：`43107FB4B53472E59A72347DF37870B9B869D694A02D2A90CCD3E7EEDB4C043D`
- 主项目许可证：MIT，原文保留于 `app/LICENSE`。vendor 与打包依赖各自的许可证随源码保留；发布前仍需逐项审计。

## M0 变更范围

保留绘画架构、界面、数据格式及上游测试。原始 Bash 构建脚本仍保留供比对，不作为 Windows 的运行要求。具体改动如下：

- `scripts/build.mjs`、`lint-build.mjs`、`dev-server.mjs`：原生 Node 构建、上游构建守卫的跨平台执行、仅本机可访问的静态预览。模板编译、类型检查、结构检查必须通过才产出入口。
- `scripts/compile-vue-templates.mjs`：Windows ESM 采用文件 URL 导入。
- `package.json`、锁文件与 `.npmrc`：固定 npm esbuild 0.24.0、增加本地命令，缓存位于工作区。依赖安装使用官方 npm registry，不修改用户全局配置。
- `src/backend/gl/region-programs.ts`：加权归约按整数计算分桶位置，修复本机 Intel GPU 上四项 smudge 像素测试失败。上游像素基线和误差阈值未改。
- `src/import-image.ts`：无图库、无可写句柄的 .ora 导入进入 transient 文档，保留未保存状态；有图库的分支沿用原流程。`session-state.ts` 只更新相关注释。
- `test/nostore-import*`、`nostore-boot-child.mjs`、`run.mjs` 与双图层样本：新增真实入口的导入回归，验证文档身份、dirty 状态和重新导出的全部图层数据。已验证修复前失败、修复后通过。
- `test/editable-leaf.test.mjs`：界面文案断言采用实际语言的翻译，保留状态判定。
- `test/ledger-lint.test.mjs`：只为上游归档未附带的四个兄弟目录文档和一个私人日志增加精确路径白名单；其他断链继续失败。
- `scripts/build-qa.mjs`、`test/inksoul-qa/gl-report.ts`：在浏览器中运行原有 GL harness，显示并下载当前环境的结果。原测试逻辑不修改。
- 归档受本机 Git 换行配置影响的文本恢复为源 Git blob 的 LF；上游原本使用 CRLF 的三个 7z vendor 文件保留原字节。根 `.gitattributes` 固定规则。

`artifacts/m0/upstream-tracked.patch` 记录相对固定提交的 11 个已跟踪文件改动；新增文件直接保留在工作区。构建生成的 hash 文件位于 `app/dist/`。原始归档与完整上游 Git 检出保留在 `.research/`。

Windows 验证入口以根 README 为准。`smoke` / `test:full` 是保留的上游 Playwright 驱动入口，本阶段未移植；Windows 使用 `qa:build` 与 `dev:qa` 打开同一套 GL 测试，避免把未验证的旧入口列为可用命令。

M0 预览保留 WeebPaint 名称与原有界面，用于建立行为基线。M1.1 在这个基线上完成以下产品接缝调整；Tauri 壳留到 M1.2。

## M1.1 变更范围

- `src/config.ts` 为产品名称、版本、存储 ID 与能力开关的配置入口。当前 `APP_ID=inksoul`、`APP_NS=inksoul-2f6c91e8a4d750b3`；不复用上游 OAuth 客户端 ID，也未配置冒充 InkSoul 官网的链接。
- 页面、manifest、菜单、关于说明、诊断日志与 npm 包身份改为 InkSoul；新增本地矢量图标 `assets/inksoul.svg`。许可证和上游作者信息保留。
- 通过已有部署策略与装配接缝关闭 OneDrive、PWA 和未实现的 AI 入口。保留浏览器支持的本地文件夹图库、文件导入与下载。
- app store、device-kv、图库名册、密码记忆、崩溃备份、笔刷与锁统一使用 InkSoul 空间。主题和语言不读取或清理旧键；启动不再调用上游旧库迁移。出厂清理只处理 InkSoul 数据及对应缓存。
- `src/sheets.ts` 的确认按钮取消原生默认提交，防止确认后紧接着打开的输入框被同一次点击提交；真实浏览器复现和回归测试都已保存。
- `scripts/dev-server.mjs --m0-recovery` 与根目录 `Open-M0-Recovery.ps1` 提供原页面/主题/样式/构建的恢复入口，其余未修改的运行资源继续使用本工作区。它只监听本机，不覆盖当前源码，不公开快照目录。
- 本次调整涉及的原文件在 `artifacts/m1-1/source-before/`。最终改动清单和哈希见该目录上一级的 `change-manifest.json` 与 `SHA256SUMS.txt`。

**格式兼容边界**：`.ora` 中的 `.weebpaint/` 目录、XML 命名空间、稳定 ID、像素与撤销协议未改。`WEEBPAINT_VERSION` 继续表示现有读写器的兼容版本，产品版本 0.1.0 单独展示；没有把旧工程伪装成更高或更低的文件格式版本。构建文件保留 `weebpaint-<hash>.mjs` 形式，避免顺带改动上游构建/打包协议。

上游 `CLAUDE.md`、历史计划和发布工作流作为来源资料保留。InkSoul 的任务范围与验收依据是根目录 `agents.md`、用户确认和 `docs/IMPLEMENTATION_PLAN.md`。不执行上游发布或登录流程。

## M1.2 变更范围

- 新增 `app/src-tauri/`，固定 Tauri 2.12.4、tauri-build 2.7.3 与 opener 2.7.2；JavaScript API/CLI 为 2.12.5，并保留两套锁文件。产品版本升为 0.2.0，原 OpenRaster 兼容版本不变。
- `prepare-desktop.mjs` 只打包运行入口、当前 bundle、样式、图标、字体、画笔/模板/颜色数据、ZIP/WASM 与许可证，不把源码、QA 页面、旧 bundle 或 source map 嵌入可执行文件。
- 新增 `desktop` 部署形态和宿主适配模块。Tauri 的拖放接管与页面缩放快捷键关闭；原有 HTML 拖动与绘画快捷键继续由绘画应用处理。F11 操作原生全屏，刷新快捷键拦截，原生退出经过基本未保存确认。
- 桌面标识 `studio.inksoul.desktop` 与 HTTPS 内部 origin 固定，不应随意更改。浏览器与桌面的本地存储互相独立；旧版数据保持原处。
- 原生权限仅限主窗口事件、全屏查询/切换和销毁。不开文件系统或 shell IPC。帮助链接通过 Rust opener 在系统浏览器打开，外部页面不能替换绘画窗口；构建保持 CSP。原生导航规则有 Rust 测试。
- 新增 `Start-InkSoul-Desktop.ps1`、可重跑的真实 WebView2 验收驱动及窗口操作夹具。测试使用一次性用户数据目录；调试端口由测试子进程环境启用，不写入产品配置。
- 源码改前快照、修改清单、补丁、发布版/像素报告与摘要保存在 `artifacts/m1-2/`。本轮未修改 `src/backend/`、图层 ID 或撤销事务。

## M1.3 变更范围

- 产品版本升至 0.3.0。增加固定的 `tauri-plugin-dialog 2.8.3` 和本地文件命令；原生对话框只在 Rust 端调用。前端得到当前进程内的随机授权 ID，读写不接受路径，也不授予通用 filesystem/dialog IPC 权限。
- `desktop-files.ts` 将二进制原生读写适配到现有 `LocalFileHandle`。`local-file-session.ts` 按部署形态选择原生适配或原有浏览器流程。工程编码、图层稳定 ID、绘画内核和撤销事务保持原样。
- `session-state.ts` 增加真正的文件另存：成功才切换文件、失败和取消保持身份；显式保存串行化，在编码/写入期间使用现有交互锁，并核对编辑序号再清 dirty。只读文件保存转为另存。导出仍为副本，不改变原文件状态。
- 原生写入先写同目录临时文件并同步，再替换目标。已有文件使用 Windows `ReplaceFileW` 保留权限和附加流，带临时备份处理其部分失败情况；新文件使用不覆盖的提交方式。保存前核对时间、长度与 SHA-256，写前再次核对；这一检查不是跨进程的原子比较交换。
- 顶栏增加文件身份状态；桌面 Ctrl+O / Ctrl+S / Ctrl+Shift+S 与文件菜单接入原生工作流。保留上游的已有文件编辑锁，另存成功的新文件可编辑。旧的解锁入口数量守卫更新为三个会话保存场景；新增行为测试覆盖另存、取消、失败和晚到编辑。
- 新增 Rust、适配器、真实 session 与原生 Windows 对话框验收。原 M1.2 桌面验收中的工程导出更新为真实原生保存框；浏览器 file-input / download 回退继续由浏览器验收独立覆盖。
- 改前快照、最终变更清单、补丁、运行包、文件和像素证据在 `artifacts/m1-3/`。自动恢复、完整退出保存、安装器和硬件验收继续按实施计划推进。

## M1.4 变更范围

- 产品版本升至 0.4.0。桌面退出沿用原生文件写入与已有编辑状态，增加保存、丢弃、取消三条路径。
- 桌面运行使用既有 IndexedDB 快照库，写入采用严格耐久性请求，快照同一记录只留最新成功写入的一份。恢复时先锁定并读取，确认解码后载入为待保存的副本。恢复副本继续使用同一快照记录，直到保存成功或明确丢弃。
- 加密快照继续使用原有密码容器。桌面文件授权仍仅存在于当前进程。
- 新增原生恢复验收驱动及场景截图，改前源码、补丁、便携版和校验记录保存在 `artifacts/m1-4/`。
