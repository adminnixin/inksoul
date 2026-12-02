# M2.1 · Windows 桌面 AI 生成图层

InkSoul 0.5.0 已接入 OpenAI 文生图。默认关闭生成式 AI，在设置中启用后，入口位于「文件 → AI 生成图层」。本次真实提供商调用为 **0 次**。本机验证使用真实 Windows 凭据管理器、发布版 WebView2、可控图像响应和原生文件对话框。

## 从提示词到可编辑图层

- 「生成一张」使用用户的 OpenAI 项目，调用 `POST /v1/images/generations`，模型为 `gpt-image-2.5-flare`。每次提交请求一张 PNG，可选方形、横向、纵向以及低、中、高三档画质。审核默认 `auto`，也可选择提供商支持的 `low`。[OpenAI 图像生成指南](https://developers.openai.com/api/docs/guides/image-generation) · [参数与响应格式](https://developers.openai.com/api/reference/resources/images/methods/generate)
- Rust 端持有固定服务地址。密钥保存在当前用户的 Windows 凭据管理器，面板仅查询是否已配置。请求包含提示词和生成选项。提供商错误转换为本地错误码，用户可分别看到密钥、额度、限流或审核问题。
- 返回图像会保留透明度，在需要时等比缩小，居中写入普通栅格图层。建层和写像素处于同一个撤销步骤。等待期间可以关闭面板继续绘画。
- 任务绑定发起时的文档和文件身份。切换作品、另存为、正在落笔、编辑锁生效或图层已满时，结果保留在面板供手动插入。取消会中止本地网络等待并丢弃迟到回包。已提交请求的计费取决于提供商。
- 勾选缓存后，本机仅保留最近一次选择保存的 PNG。取消勾选时，新结果只留在当前进程。加密作品打开面板时默认取消勾选。「清除最近结果」会同时清除内存和持久缓存，已经插入的图层仍属于画作。

## 验证记录

本机构建和 TypeScript 检查通过。应用套件通过 1873 项，绘画内核套件通过 641 项，工程往返套件通过 3 项。套件之间有重叠。Rust 常规测试通过 11 项，另行执行的 Windows 凭据往返通过 1 项。桌面 AI 流程通过 9 项，浏览器原有流程回归通过 10 项。

| 验证位置 | 实际检查 |
| --- | --- |
| Rust HTTP 适配器 | 本地 HTTP 服务接收一次带测试凭据的 POST，逐字段核对模型、提示词、尺寸、画质、审核和 PNG 输出，返回有效的 1024 × 1024 PNG 并逐字节比对。另测无效参数、空或多图结果、无效 Base64、尺寸不符和错误码。 |
| Windows 凭据管理器 | 使用独立随机测试目标，完成不存在、保存、替换、读取核对和删除，全程使用虚构密钥。 |
| 发布版 WebView2 | 设置开关、密钥输入、选择画质、重复点击、取消后迟到回包、下一次限流和无效 PNG。生成期间另画的一笔可独立撤销。 |
| 工程与缓存 | 可控响应加入已有双层作品，撤销和重做逐层核对像素。真实 Windows「另存为」写出工程，重启进程后用「打开」读回，对照层 ID、边界和像素摘要。另测回包时正落笔、等待期间另存为、同尺寸换画、缓存跨进程手动插入与清理。 |

控制响应使用带透明边缘的色块。在样本中，新增图层 ID 为 3，有色区域为 512 × 512，中心像素 RGBA 为 `72, 107, 103, 255`。解包检查所有工程条目后，测试密钥和提示词的命中数均为零。[分层样本](../artifacts/m2-1/ai-layer.ora) · [窗口截图](../artifacts/m2-1/ai-panel.png) · [桌面检查与 SHA-256](../artifacts/m2-1/ai-desktop.json)

## 复验

在 `app` 目录运行下列命令。凭据往返测试使用随机测试目标并在结束时删除。桌面测试使用单独的 WebView2 配置和文件目录。

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:kernel
npm.cmd run test:roundtrip
cargo test --locked --offline --manifest-path src-tauri/Cargo.toml
cargo test --locked --offline --manifest-path src-tauri/Cargo.toml windows_credential_roundtrip -- --ignored
npm.cmd run desktop:build
npm.cmd run test:desktop:ai
```

真实账户验收还需用户在面板主动生成一次，检查实际模型访问权限、返回的图像与账户用量。选区及蒙版重绘、参考图编辑与其他提供商属于后续范围。
