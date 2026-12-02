# M1.5 · Windows x64 安装版 0.11.0

运行安装程序，完成后从开始菜单打开 **InkSoul**。按 **Ctrl+O** 打开题字银杏，点「接着改」，再用 **Ctrl+Shift+S** 将修改另存到自己的作品目录。[安装程序](../artifacts/m1-5/release/InkSoul-0.11.0-windows-x64-setup.exe) · [校验文件](../artifacts/m1-5/release/InkSoul-0.11.0-windows-x64-setup.exe.sha256) · [调色前的银杏](../artifacts/m4-12/ginkgo-caption.ora) · [安装版另存的银杏](../artifacts/m1-5/windows/desktop/ginkgo-native.ora)

向导支持简体中文和英文，默认安装到当前用户的 `%LOCALAPPDATA%\InkSoul`。卸载入口在 Windows「设置 → 应用 → 已安装的应用」中。要保留笔架、偏好和恢复数据，请让卸载向导中的删除应用数据选项保持未勾选。安装程序尚未签名，使用本机已有的 WebView2 Runtime。缺少运行时时，安装程序配置为下载微软引导程序。[Tauri 安装模式与运行时说明](https://v2.tauri.app/distribute/windows-installer/)

## 本机验收

2026 年 11 月 21 日，在 Windows 11 25H2 x64（系统构建 26200.8246）、WebView2 158.0.4370.33 上测试。验收读取了实际安装向导的标题和按钮，随后通过静默安装将程序写到项目下新建的含空格路径。绘画和恢复流程分别使用新建的 WebView2 配置。[安装与卸载记录](../artifacts/m1-5/windows/installer-acceptance.json)

| 检查 | 实测结果 |
| --- | --- |
| 安装和启动入口 | 当前用户的 Windows 已安装应用条目显示 InkSoul 0.11.0。开始菜单与桌面快捷方式均指向本次安装的程序。该程序及 `licenses/` 中的 500 个文件逐个通过便携发行清单的 SHA-256 校验。 |
| 旧画作编辑与重开 | 打开 M4.12 七层银杏，从「铜色」的蒙版载入选区并应用色阶。一步撤销还原，重做后通过 Windows 对话框另存，在新进程重开。图层数据与 M4.13 的 Web 样本一致，640 × 640 合成图逐像素相同，源文件哈希也已复核。[桌面操作记录](../artifacts/m1-5/windows/desktop/desktop-acceptance.json) · [画作比对](../artifacts/m1-5/windows/desktop/ginkgo-native-results.json) · [重开画面](../artifacts/m1-5/windows/desktop/ginkgo-desktop-reopened.png) |
| 异常退出恢复 | 已安装程序通过 12 项恢复检查，覆盖强制终止并重启、带图层的恢复副本、写入失败后另存，以及加密快照用原密码恢复。已保存工程与内存中的图层 ID、像素均有对照。[恢复记录](../artifacts/m1-5/windows/recovery/desktop-recovery-acceptance.json) |
| 卸载与作品保留 | 运行此副本的普通卸载程序后，程序、随包许可、快捷方式和卸载登记均已移除。另存到作品目录的 ORA、放在安装目录内的自建 ORA 和原稿均通过哈希复核。 |

桌面流程共 16 项通过，其中包含 Intel Arc 140T 上的 443 项 GPU 断言。另在源码目录通过类型检查、1,911 项应用测试、649 项内核测试与 3 项工程往返，两套含内核的测试均报告零泄漏。各套件有重叠。[GPU 记录](../artifacts/m1-5/windows/desktop/webview2-gpu.json)

本机已有 WebView2。全新 Windows、首次下载安装 WebView2、跨安装版本升级与回退仍待单独验收。两种 0.11.0 发行使用同一份绘画程序。

| 文件 | SHA-256 |
| --- | --- |
| 安装程序，3,900,477 字节 | `03eec7b396a3dac312c3c6821dc97eec26256545e2dae3fdc4f551a679d0aa6d` |
| 安装后的 inksoul.exe | `c597dd9c8b696957c8572302bbc2d3d6f3c6295848927b8ad932dcc4e53cbdc8` |
| M4.14 便携 ZIP | `3f15fc064b2692060311d685a37b970312f73799f93294fea3628f957c55a326` |

## 从源码复测

在 `app/` 下运行。打包命令先核对便携 ZIP 和清单，将原始 EXE 与许可文件交给已锁定的 Tauri CLI，生成 NSIS 安装程序。首次构建需要联网获取 NSIS 工具，后续构建可复用项目缓存。每次指定新的输出目录。

```powershell
$run = Join-Path (Resolve-Path '..\.cache') ('installer-' + [guid]::NewGuid())
$zip = '../artifacts/m4-14/release/InkSoul-0.11.0-windows-x64.zip'
$release = Join-Path $run 'release'
npm.cmd run desktop:installer -- $zip $release
$setup = Join-Path $release 'InkSoul-0.11.0-windows-x64-setup.exe'
.\test\inksoul-qa\installer.ps1 -Installer $setup -Out (Join-Path $run 'acceptance')
```

验收脚本会在当前 Windows 账户登记并卸载一份临时安装，桌面测试会强制结束其专用绘画进程。已有同名安装、快捷方式或正在作画时，脚本会在安装前停止。普通使用只需运行安装程序。
