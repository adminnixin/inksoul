# InkSoul 墨魂

InkSoul 是一个基于 [WeebPaint](https://github.com/fangzhangmnm/weebpaint) 的绘画应用，提供简体中文界面、Web 预览和 Windows 桌面版。当前源码版本为 **0.12.0**。

- **笔刷** · 笔架用实际笔迹展示 20 支内置绘画笔。试画时可对照原始压力、送入笔刷的压力、倾斜和笔杆旋转。数据由设备提供。
- **图层** · 点击图层旁的黑白蒙版缩略图即可在画布直接绘制。画笔隐藏，橡皮恢复。整层和整组变换默认联动蒙版，可解除联动。
- **文件** · 分层原稿保存为 ORA 或加密工程。墨魂灰度蒙版使用私有扩展，其他应用可能忽略。PSD 只支持导出，文字为栅格层。另支持 PNG、JPEG 和 A4 PDF 等成图输出。
- **生成式 AI** · Windows 版默认关闭。自行启用并配置 OpenAI API 密钥后，可生成新图层或圈选局部重绘。局部发送前会预览实际图片和蒙版。即使原稿已加密，确认后发送的预览内容也是明文。请求可能计费，密钥由 Windows 凭据管理器保存。离线绘画无需密钥。

[0.12.0 使用与验收说明](docs/INKSOUL_0_12_VALIDATION.md)列出了保存、恢复、撤销、联动变换和设备验证范围。

## 运行 Web 版

安装 Node.js 24。在 Windows PowerShell 中从仓库根目录运行：

```powershell
.\Start-InkSoul.ps1
```

脚本根据锁文件安装依赖并构建应用。打开 [本地预览](http://127.0.0.1:4317/) 即可开始绘画。其他环境也可以在 `app/` 下逐步运行：

```sh
npm ci
npm run build
npm run dev
```

## 构建 Windows 桌面版

需要 Windows x64、Microsoft Edge WebView2 Runtime、Node.js 24、Rust MSVC 工具链以及 Visual Studio C++ Build Tools。从仓库根目录运行：

```powershell
.\Start-InkSoul-Desktop.ps1 -Rebuild
```

按 **Ctrl+O** 打开工程，**Ctrl+S** 保存，**Ctrl+Shift+S** 另存为。

## 测试与源码

在 `app/` 下执行 `npm run build`，再运行 `npm run test:fixtures`、`npm run test:kernel` 和 `npm run test:full`。集成检查使用锁文件内的 esbuild 和本机 Edge。

- `npm run test:web:core` 自动启动本地测试服务，复核保存、蒙版、变换、笔刷和模拟生成。完整 `npm run test:web` 还需要 [Python 依赖](app/test/inksoul-qa/requirements.txt)和 Poppler 的 `pdftoppm`。
- `npm run test:web:release` 检查普通页面无测试探针并复测加密工程。图形检查页可通过 `npm run qa:build` 与 `npm run dev:qa` 在[本地查看](http://127.0.0.1:4317/.qa/gl-smoke.html)。
- `npm run desktop:build` 对应 `npm run test:desktop:release`。深层桌面检查使用单独的 `npm run desktop:build:qa` 和 `npm run test:desktop`，详见版本验收说明。

- [实施计划](docs/IMPLEMENTATION_PLAN.md)和[源码来源](docs/UPSTREAM.md)
- [Windows 历史安装验收记录](docs/M1_5_VALIDATION.md)和[高漫 M6 实体数位板验收记录](docs/M3_TABLET_VALIDATION.md)
- [第三方组件说明](docs/THIRD_PARTY.md)

历史验收记录中的安装包、试画和截图路径指向开发时保存在本地的文件。

## 许可

InkSoul 源码沿用 [MIT 许可证](LICENSE)。上游 WeebPaint 的版权声明保留在 [app/LICENSE](app/LICENSE)。第三方依赖沿用各自的许可证。
