# 墨魂 InkSoul 0.12.0 使用与验收说明

本机 Windows x64 便携预览版，版本基于仓库提交 `5b05377` 继续开发。普通前端标识 `a19e95a32bd8`，保存线程 `save-156d6397ee2c.js`。普通程序 SHA-256 为 `b2e8ff33337c901bc9fdb8affb0ec3e037f27e04ed07cd4c48a616b5f5b156cc`。

## 从一幅画开始

1. 解压整个便携目录，运行 `inksoul.exe`。本机需要 WebView2。预览版未签名。
2. 用 Ctrl+O 打开 [银杏样稿](../artifacts/optimization-20261211/verified-production/ginkgo-mask.ora)，点「接着改」。先用 Ctrl+Shift+S 另存一份练习稿。
3. 再点一次已选中的画笔，打开[笔架](../artifacts/optimization-20261211/verified-production/rack.png)。试试平涂、勾线、材质铅笔和湿边水彩。也可以打开[分层笔样](../artifacts/optimization-20261211/verified-web/brush-library/brush-library.ora)，逐层查看 [20 支笔的差异](../artifacts/optimization-20261211/verified-web/brush-library/brush-library.png)。
4. 在「秋色」组中点「铜色」旁的黑白缩略图。出现「正在画蒙版」后，[画笔隐藏铜色，橡皮恢复铜色](../artifacts/optimization-20261211/verified-production/mask-live.png)。可以使用选区和画布缩放。点「返回图层」或内容缩略图，再修改颜色。原有灰度编辑器仍支持反相、填充和从选区生成。
5. 无选区时选中图层或组，进入套索变换。默认联动蒙版，关闭「联动蒙版」即可只变换内容。试着拖动[圆形旋转手柄](../artifacts/optimization-20261211/verified-production/rotation.png)。工具条挡住它时，会让到其他空闲边。局部选区和复制浮层保留原图层蒙版。
6. Ctrl+Z 撤销，Ctrl+Shift+Z 重做，Ctrl+S 保存当前工程。导出副本后继续编辑原稿。建议保留可编辑的 ORA 或加密工程，另行导出交付图。灰度蒙版使用墨魂私有扩展，其他应用可能忽略。PSD 只支持导出，文字已经栅格化。

## 保存与恢复

- 在 Web 上首次保存时仍可继续画。如果文件写入中又修改了作品，写完后会提示存下了较早版本，并继续保留未保存状态。请等这一笔结束后再按 Ctrl+S。下载副本无法确认文件最终写到了哪里，也不会自动绑定为当前文件。
- Windows 原生文件上限为 **编码后 256 MiB**，加密容器开销也计入。最近一次编码或打开的文件达到 80% 即提示用量。画面有更改时读数是上次大小，无法预知下一次压缩结果。改换目录仍使用同一限制。超限时请先保留当前画面和恢复记录，用分层副本下载并实际核对文件，确认可重开后再关闭。
- 当前文件只读会引导另存。原文件被别的程序改过时需确认覆盖。移动或删除目标后保存失败，仍可另存。异常退出后启动墨魂，可从已有的自动快照恢复一份副本。快照是间歇生成的，最后几笔可能尚未写入。加密副本需要原密码。
- 撤销历史仍有内存预算。正在使用的蒙版不重复计入历史，编辑蒙版的一笔只记录改变的区域。独立灰度编辑器按 128 × 128 分块保留局部历史，目标上限 64 步、32 MiB，单次超大修改保留最后一步。
- 大工程将图层快照、蒙版和合成图中属于本次保存的缓冲区交给本地工作线程编码。传输缓冲区达到 8 MiB 时启用。启动失败可在主线程完成。交接后的编码失败会保留未保存状态，不会以新画面替换正在写入的版本。合成读回和准备快照仍占用主线程。

## 可选的局部重绘

桌面生成式 AI 默认关闭。自行启用并配置个人 OpenAI API 密钥后，在画布上圈选，打开「文件 → AI 生成图层」，选择「选区重绘」。**只有确认后才会提交，可能产生账户费用。** 默认仅使用可见合成图中被选中的像素，选区空洞和留边会被中性色覆盖。选择增加周围 32 像素参考后，裁框内未选中的可见部分也会作为参考发出。提交前请核对实际发送的画面、蒙版和提示词。

即使工程已加密，提交内容也包括已解密的局部预览。局部结果不写入最近生成缓存。应用按原始选区覆盖率裁回结果，插入独立顶层，可通过眼睛开关对照并一步撤销。原画变化时先保留候选。换画后需同尺寸并再次确认。离开加密画作会丢弃迟到的局部结果。取消不会把迟到的结果写入画面，也无法保证服务商取消费用。

请求格式依据 [OpenAI 图片编辑接口](https://developers.openai.com/api/reference/resources/images/methods/edit) 和 [图像生成指南](https://developers.openai.com/api/docs/guides/image-generation)。本轮使用模拟响应和本机 HTTP 测试，未发送个人画作、读取真实密钥或消耗额度。实际账户的模型可用性、费用和生成质量待单独验收。

## 0.12.0 实测

测试环境为 Windows x64、Edge 159.0.4402.55、Intel Arc 140T、Node.js 24.15。下列套件有重叠，不合计数量。

| 检查 | 结果 |
| --- | --- |
| 隔离构建 | 用锁文件和本机 npm 缓存离线安装，15 份样本文件校验通过。正式和测试脚本、保存线程、样式、入口页和编译模板与工作目录逐字节一致 |
| 应用、绘画内核、工程往返 | 分别通过 1,920、653、3 项。两套内存泄漏检查均为 0 |
| WebGL | 浏览器和专用桌面 WebView2 各 443 项通过，沿用原有基线 |
| Web 工作流 | 21 条通过，涵盖选区、蒙版、文字、[色阶](../artifacts/optimization-20261211/verified-web/levels/workflow.json)、PDF、笔架、试画与文件重开 |
| Rust | 13 项通过，按既有配置跳过写入 Windows 凭据的 1 项 |
| [普通桌面程序](../artifacts/optimization-20261211/verified-production/desktop-release.json) | 9 组通过。检查内嵌资源哈希、无测试探针、原生打开与另存、滑杆、实际绘制、撤销重做、重启、旋转和大画布保存 |
| 专用桌面测试构建 | 界面 17 组、文件 16 组、恢复 12 组和模拟生成 9 组通过。含连续意外退出、模拟存储配额不足、损坏快照、外部改动、只读、移走文件和加密恢复 |

### 作品对照

- [首次保存](../artifacts/optimization-20261211/verified-web/first-save/first-save.json)使用 Edge 的 OPFS 文件句柄延后写入完成。第一笔落盘后，画布上的第二笔仍标为未保存，离开时会提示。第二次保存复用同一文件，重开得到两笔。[普通页面加密测试](../artifacts/optimization-20261211/verified-release/release.json)验证明文原件不变、密文可更新、新会话解密后分层结果一致。
- [撤销对照](../artifacts/optimization-20261211/verified-web/mask-history/history.json)使用五个像素层，4096 方图分别搭配零张和四张全幅蒙版。两组都能在 20 次可见性修改后连续撤销 20 次，再重做 20 次。
- [主画布蒙版](../artifacts/optimization-20261211/verified-web/canvas-mask/mask.json)覆盖笔刷、橡皮、像素笔、选区、取消和重开。普通程序在银杏上画一笔改变 2,399 个蒙版像素，其余图层和源像素逐字节不变。
- [变换](../artifacts/optimization-20261211/verified-web/transform-link/transforms.json)覆盖单层和组的移动、缩放、任意角旋转，以及最近邻采样、透视、解除联动、取消。每种情况审查 409,600 个目标蒙版像素，与独立公式比较均为 0 个差异。各次提交后合成图与实时预览有 187 至 284 个像素相差一个 8 位色阶，最大单通道差值为 1。保存重开与已提交结果精确一致。另在普通程序拖动手柄旋转约 26.57°，80,269 个蒙版像素变化，计算结果全部吻合。
- [图层面板](../artifacts/optimization-20261211/verified-web/layer-layout/layout.json)在 320、390、880、1330 像素宽度检查滑杆、色块、图层和返回按钮的实际点击位置，手动拖动后可保留偏好。[模拟笔输入](../artifacts/optimization-20261211/verified-web/pen-readout/pen.json)从 20% 提到 80%，首个平滑样本为 44%，10 次原地采样未额外落墨。
- [模拟局部重绘](../artifacts/optimization-20261211/verified-web/selection-ai/selection-ai.json)故意返回覆盖整幅的纯色图。选区内 281,472 个像素变化，选区外 0 个变化。检查了取消、修改提示词、32 像素参考开关、原画变化、切换尺寸、满 64 层和模拟加密策略。加密策略测试与真实加密工程往返分开执行。

### 大画布与连续作画

4096 × 4096，五个图层。对同一作品交替强制主线程编码、启用工作线程，各跑 [五轮](../artifacts/optimization-20261211/verified-large/cost.json)。表内为各轮中位数，方括号给出最小和最大值。帧间隔按每轮最长的两次动画帧回调间隔统计。总耗时包括界面同步和编码，不含系统文件对话框和磁盘写入。

| 全幅蒙版 | 路径 | 最长帧间隔，毫秒 | 编码流程耗时，毫秒 |
| --- | --- | ---: | ---: |
| 0 张 | 主线程 | 389 [309–424] | 445 [359–450] |
| 0 张 | 工作线程 | 80 [68–98] | 450 [445–526] |
| 4 张 | 主线程 | 469 [457–481] | 919 [850–990] |
| 4 张 | 工作线程 | 107 [75–505] | 978 [929–1,303] |

主要收益是编码期间界面有更多机会刷新。总耗时仍可能变长，四张蒙版的工作线程组也出现过一次 505 毫秒的帧间隔。测试中把工作线程设为无法启动，[零张蒙版](../artifacts/optimization-20261211/verified-large/worker-0.json)与[四张蒙版](../artifacts/optimization-20261211/verified-large/worker-4.json)的回退文件均与对应的正常结果逐字节相同。独立灰度编辑器的中心点按每次读取 256 KiB，原来整幅读取为 64 MiB。这个数字只统计点按时的画布读取。

另做 [12 轮分段复测](../artifacts/optimization-20261211/verified-phases/cost.json)，四张蒙版时，主线程组的最长帧间隔中位数为 453 毫秒，工作线程组为 99.5 毫秒，后者范围 88–110 毫秒。工作线程组交出控制权前的同步准备时间中位数为 88.4 毫秒，其中 WebGL 读回中位数约 57.2 毫秒。后续异步阶段包括线程启动、传输和编码，中位数为 767.1 毫秒。这组没有复现 505 毫秒的停顿，原先的异常原因仍未确定。

连续作画使用上述四张蒙版，交替执行模拟落笔、移动、抬笔，定期撤销重做和在绘制期间编码。结束后等待真实的自动恢复快照，核对每一层、蒙版和合成图，再在全新浏览器会话重开核对。下表的 P95 指输入事件分发到下一次动画帧回调的耗时，无法代表实际笔尖到显示器的延迟。峰值为约每 30 秒采样一次的浏览器进程工作集之和，包含浏览器本身和可能重复统计的共享内存。最后一次内存读数在闲置并请求垃圾回收之后。

| 场景 | 笔数 / 编码次数 | 输入 P95 | 最长帧间隔 | 峰值 / 闲置后 | 恢复像素差异 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [稀疏线稿 30 分钟](../artifacts/optimization-20261211/soak-final-lines/sparse/measurements.json) | 1,326 / 29 | 47.4 ms | 427 ms | 2,933 / 2,596 MiB | 0 |
| [全幅纹理 30 分钟](../artifacts/optimization-20261211/soak-final-texture/texture/measurements.json) | 1,327 / 29 | 51.1 ms | 590 ms | 3,091 / 2,632 MiB | 0 |
| [全幅纹理 3 分钟](../artifacts/optimization-20261211/solo-final/texture/measurements.json) | 133 / 2 | 15.6 ms | 323.3 ms | 2,608 / 2,363 MiB | 0 |

两组长测固定使用调整旋转手柄前的测试脚本 `84cc729efa2b`，同机并行运行，期间还有编译和其他测试。短测单独运行，使用[最终测试构建](../artifacts/optimization-20261211/verified-reproducibility.json) `f038f6c77b3b`。测试时长和负载不同，不据此推算版本提速。

## 开发者复测

仓库根目录的 `.github/workflows/verify.yml` 提供 Windows 检查配置。本轮在本机执行，未运行远程 CI。Windows 下在 `app/` 用 Node.js 24 和 Edge 执行以下命令。完整 Web 测试的 PDF 子项还需按 `test/inksoul-qa/requirements.txt` 安装 Python 依赖，并提供 Poppler 的 `pdftoppm`。可用 `QA_PYTHON` 和 `PDFTOPPM` 指定可执行文件。

```powershell
npm.cmd ci
npm.cmd run test:fixtures
npm.cmd run build
npm.cmd run test:kernel
npm.cmd run test:full
npm.cmd run test:web:release
npm.cmd run test:web
npm.cmd run test:web:large
npm.cmd run test:web:soak
```

`test:web:large` 默认对每条路径各测三轮。可设 `QA_ROUNDS` 改变轮数，或单独设 `QA_SAVE_ROUNDS` 改变保存轮数。前者为 5 时得到五轮对照的配置。分段复测分别设为 2 和 12。

`test:web:soak` 默认依次运行两种场景，每种 1,800 秒。只测一种可设置 `QA_SCENE` 为 `sparse` 或 `texture`。Web 流程默认临时启动本地预览，测试输出位于仓库的 `.cache`。可以按批次指定全新的 `QA_OUT` 目录。

桌面流程需要 Rust MSVC、Visual Studio C++ 工具链以及 WebView2。下列命令会启动临时窗口并操作测试样本。恢复测试会强制结束自己启动的临时进程。普通构建不含 `__wpProbe`，深层测试构建带有此接口。两者的检查记录和二进制哈希分开保存。

```powershell
npm.cmd run desktop:build:qa
$env:QA_LEVELS = '1'
$env:QA_BRUSH_LIBRARY = '1'
npm.cmd run test:desktop
npm.cmd run test:desktop:files
npm.cmd run test:desktop:recovery
npm.cmd run test:desktop:ai
npm.cmd run desktop:build
npm.cmd run test:desktop:release
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

## 仍需另验

当前结果覆盖本机、合成输入和实际本地文件。实体数位板的延迟、掌触和倾斜连续性、画师盲试、干净 Windows 缺少 WebView2 的安装、从旧版升级回退、实际磁盘写满与断电、第三方软件重开蒙版、真实付费 API 调用均未验收。普通工程有 64 个叶图层的上限，还受设备内存预算约束。大幅复杂作品请保留独立版本。
