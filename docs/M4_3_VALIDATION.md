# M4.3 · 用画布选区生成图层蒙版

Web 构建 `7cb3144f9e19`。在[带手绘灰度蒙版的原稿](../artifacts/m4-2/ginkgo-masked.ora)上圈选银杏叶左侧，只让「铜色」罩染在圈内显现。[可编辑 ORA](../artifacts/m4-3/ginkgo-selection.ora) · [分层 PSD](../artifacts/m4-3/ginkgo-selection.psd) · [合成 PNG](../artifacts/m4-3/ginkgo-selection.png)。原稿另存保留。

## 怎么用

1. 用套索工具建立选区。打开「秋色 → 铜色」行的 `◐`；没有蒙版的栅格层从该行 `…` →「灰度图层蒙版」进入。
2. 点「用选区替换蒙版」。白色为保留区域；若想遮住圈内而保留其余部分，再点「反相蒙版」。已有的手绘灰度也可直接反相，128 变为 127。没有选区时只禁用替换，手绘和反相仍可用。
3. 「撤回上一步」只退编辑器最近的一步；「取消」放弃整次编辑。「应用」把结果作为一次画布操作写入，原选区仍可用于其他图层。重开 ORA 时蒙版保留，临时画布选区不保留。

[编辑器截图](../artifacts/m4-3/selection-editor.png) · [320 px 宽界面](../artifacts/m4-3/selection-narrow.png)

## 实测结果

| 检查 | 结果 |
| --- | --- |
| 选区不是外接矩形 | Edge 157 实际拖出偏心椭圆，覆盖 50,225 个像素。按拖动坐标与椭圆方程独立生成期望蒙版；整张 640 × 640 蒙版逐字节一致。 |
| 原稿和合成 | 除「铜色」的蒙版外，导出的文档数据不变。选区内合成等于 M4.1 未遮罩的铜色，选区外等于隐藏铜色后的成图，全部 RGBA 像素一致。原图层的剪贴与 82% 正片叠底保留。 |
| 编辑边界 | 反相已有灰度得到逐字节 `255 − 原值`；取消不改文档，重复应用相同结果不增加撤销点。一步撤销还原旧灰度，重做恢复椭圆；同一选区可在「阴影」新建反相蒙版，撤销后该层仍无蒙版。 |
| 文件与界面 | 新 Edge 会话重开 ORA 后逐层与合成一致；320 × 640 窗口内可反相、应用，无横向溢出。`psd-tools 1.27.0` 独立解码 PSD，用户蒙版、各层原始像素、层级与合成预览均与 ORA 一致。 |
| 回归 | 类型检查与 Web 构建通过；应用 1,891、内核 643、工程往返 3 项通过（套件有重叠，不加总）。应用和内核均为零泄漏。M4.2 手绘流程重跑所得 ORA、PSD 摘要与原交付件一致。 |

[浏览器检查与文件 SHA-256](../artifacts/m4-3/workflow.json) · [PSD 独立解码明细](../artifacts/m4-3/psd-check.json)

## 重跑

在 `app/` 运行 `npm.cmd run build`、`npm.cmd run dev`；另开终端，在同一目录运行 `npm.cmd run test:web:selection-mask`。需要 Edge。`QA_URL` 可指向非默认本机端口，`QA_OUT` 可指定输出目录；默认写到项目根的 `.cache/m4-3-replay/`，不覆盖交付件。

在安装 `psd-tools` 和 Pillow 的 Python 环境，从项目根独立复核：

```powershell
python app/test/inksoul-qa/leaf-psd.py .cache/m4-3-replay/ginkgo-selection.ora .cache/m4-3-replay/ginkgo-selection.psd .cache/m4-3-replay/psd-check.json
```

本轮没有改变工程格式，没有给选区新增羽化，也没有重打 Windows 便携版。PSD 证据来自独立读取器，不代表已在 Photoshop 或 SAI 2 手动复核该蒙版。实体笔、AI 和桌面发布均不在本轮验证范围。
