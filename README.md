# InkSoul 墨魂

InkSoul 是一个基于 [WeebPaint](https://github.com/fangzhangmnm/weebpaint) 的绘画应用，提供简体中文界面、Web 预览和 Windows 桌面版。当前源码版本为 **0.11.0**。

- **笔刷** · 20 支内置绘画笔，包括铅笔、水彩和扁笔。支持可调压感、倾斜和笔杆旋转，数据由设备提供。鼠标可开启速度压感。
- **图层** · 支持图层组、剪贴、灰度蒙版、选区、色阶和基础图层变换。可把文字落款插入独立栅格层。
- **文件** · 用 OpenRaster（.ora）保存分层画作，支持密码加密、兼容 PSD 和 A4 PDF 导出。Windows 版提供系统文件对话框、异常退出恢复和未保存退出提示。
- **生成式 AI** · Windows 版可使用自备的 OpenAI API 密钥生成图像，再插入为新图层。密钥由 Windows 凭据管理器保存。绘画功能可以独立使用。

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

在 `app/` 下可运行 `npm test`、`npm run test:kernel` 和 `npm run test:roundtrip`。如需在浏览器验证 WebGL，用 `npm run qa:build` 构建测试页，再以 `npm run dev:qa` 启动预览并打开 [WebGL 检查页](http://127.0.0.1:4317/.qa/gl-smoke.html)。

- [实施计划](docs/IMPLEMENTATION_PLAN.md)和[源码来源](docs/UPSTREAM.md)
- [Windows 0.11.0 验收记录](docs/M1_5_VALIDATION.md)和[高漫 M6 实体数位板验收记录](docs/M3_TABLET_VALIDATION.md)
- [第三方组件说明](docs/THIRD_PARTY.md)

历史验收记录中的安装包、试画和截图路径指向开发时保存在本地的文件。

## 许可

InkSoul 源码沿用 [MIT 许可证](LICENSE)。上游 WeebPaint 的版权声明保留在 [app/LICENSE](app/LICENSE)。第三方依赖沿用各自的许可证。
