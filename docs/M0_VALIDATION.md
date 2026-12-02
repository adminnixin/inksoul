# M0 验证记录

日期：2026-11-17。结论：**软件底座验证通过，继续采用固定版本的 WeebPaint**。当前成果可在本机运行，尚不是 InkSoul 桌面发行版。

## 环境与范围

- Windows，Node.js 24.15.0；使用 PowerShell 与 npm.cmd，不依赖 Bash/WSL。
- 上游：`fangzhangmnm/weebpaint`，提交 `2300f5955e6cbe9a7daf69f5c5939a4ca4823c8f`。
- 浏览器：Codex 内置 Chromium，UA 报告 Chrome 154.0.0.0。
- GPU：Intel Arc 140T，经 ANGLE Direct3D11。完整 renderer 字符串保留于 JSON。
- 当前应用 bundle：`app/dist/weebpaint-79ee5a2fac22.mjs`。

## 执行结果

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 锁定依赖重装 `npm.cmd ci` | 成功，20 个包 | `artifacts/m0/install.log` |
| Windows 原生构建 | 模板、tsc、源代码守卫、目录检查及打包全部通过 | `artifacts/m0/build.log` |
| `npm.cmd test` | 1848 passed，0 failed，0 todo，0 leaks；29.9 秒 | `artifacts/m0/app-tests.log` |
| `npm.cmd run test:kernel` | 637 passed，0 failed，0 leaks | `artifacts/m0/kernel-tests.log` |
| `npm.cmd run test:roundtrip` | 3 passed，0 failed | `artifacts/m0/roundtrip-tests.log` |
| 真实 WebGL | 修复前 439/443，修复后 443/443；原基线与容差不变 | `artifacts/m0/webgl-before.json`、`webgl-after.json` |
| 无图库 .ora 导入回归 | 原版本错误进入 gallery；修复后 transient、dirty 与图层数据往返全部通过 | `import-before.log`、`import-after.log`、应用测试内新增用例 |
| 启动脚本 | `Start-InkSoul.ps1` 实际完成构建并在备用端口 4318 启动；测试后停止该实例 | `artifacts/m0/launcher-http.json` |

内核套件是应用套件的子集，不将这些数字相加为独立用例总数。Node boot 测试使用 DOM/GL shim，日志中的无 WebGL、无 IndexedDB 等提示属于该测试环境；真实浏览器结果单独记录。

启动脚本检查中，首页返回 200，普通预览的 QA、源码和 `.npmrc` 路径均返回 404。预览仅绑定 127.0.0.1。

## 真实界面操作

1. 在 1024×1024 画布绘制笔画，撤销后消失，重做后恢复。
2. 新增第二图层并绘制另一笔；隐藏底层只保留上层内容，恢复可见性后两笔同时出现。
3. 删除上层后图层数变为 1，撤销后恢复为 2。
4. 从文件菜单下载全部图层的 `.ora`，实际获得 8819 字节文件。
5. 在最新构建中通过文件选择入口重新导入该文件，显示 2 / 64 图层，两笔均恢复，状态显示“已导入”；保存入口提示“保存成文件”，无图库保存错误。
6. 创建 4096×4096 画布并绘制，撤销、重做后正确显示。当前标签页未记录 console error/warn。

导出样本：`artifacts/m0/ui-two-layer.ora`。

SHA-256：`E36E92A0F09C4C56E44E9291E4A3275D83D4F0F320CFB3165B45F7E2CC57DE9B`。

![双图层工程重开](../artifacts/m0/ui-two-layer-reopened.jpg)

![4096 画布重做恢复](../artifacts/m0/ui-4096-redo.jpg)

## 本阶段修复

**GPU 涂抹差异**：原加权归约用浮点乘法决定分桶，当前 Intel GPU 在边界处出现误分桶。改用整数商确定分桶后，普通与共享上下文中的四项失败全部通过。没有放宽 ±2 的原误差阈值，也没有更新 golden。

**文件导入误走图库**：无图库、无可写句柄时，原导入入口仍分配 gallery 身份，引发 `requireStore() with no gallery backend`。改为使用已有 transient 生命周期，保留脏状态和后续“保存成文件”语义。回归测试经过真实解码、导入和重新编码，逐字段比较完整图层数据。

## 未完成的验收

- 未接入 Tauri，未产出 Windows 安装包，也未在 WebView2 或干净机器上验收。
- 未使用真实数位板。压力曲线、倾斜、旋转、Windows Ink/Wintab、掌触与设备兼容性留在 M3。
- 4096 画布属于功能检查，未测量输入延迟、帧率分位数、峰值显存或长时间多图层压力，不作性能保证。
- `.ora` 已覆盖下载及文件选择导入；原生 File System Access 的原位保存授权对话框未完成自动验证，M1 用桌面文件流程验收。
- AI 尚未接入；没有真实提供商调用、费用或密钥验收。
- 当前上游 PSD 路径是写出能力，不能称为 PSD 双向兼容。各类格式和专业工具仍需专门样本验收。
- 上游名称、现有云功能入口与存储身份暂时保留；M1 一并整理。第三方依赖及素材完整许可证审计在发行前完成。

复现命令见根 [README](../README.md)。源码归档与改动清单见 [UPSTREAM](UPSTREAM.md)。
