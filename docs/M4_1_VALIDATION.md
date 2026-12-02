# M4.1 · 银杏叶分层编辑与导出验收

**通过。** 以 M3.8 的 640 × 640 银杏叶为原稿，在 InkSoul Web 中完成局部换色、平移与 ORA 重开，再用修复后的导出器从文件菜单重新生成 PSD。本机 PaintTool SAI Ver.2（64 位，Preview.2019.05.21）打开了这份 PSD，图层面板列出六个栅格层，「秋色」组可收展，剪贴与正片叠底生效。[原稿](../artifacts/m3-8/ginkgo.ora) · [编辑后 ORA](../artifacts/m4-1/ginkgo-autumn.ora) · [交付 PSD](../artifacts/m4-1/ginkgo-autumn.psd)

## SAI 2 中的检查

| 检查项 | 实际结果 |
| --- | --- |
| 图层组与顺序 | SAI 面板从上到下为「轮廓」「阴影」「秋色」「底色」。收起「秋色」时三个子层一同收起，重新展开后从上到下为「原位色样」「铜色」「叶形」。[收起](../artifacts/m4-1/sai-group.jpg) · [展开](../artifacts/m4-1/sai-copper.jpg) |
| 混合与可见性 | 「铜色」可见，面板显示正片叠底、82% 不透明度、已勾选「创建剪贴蒙版」。「原位色样」眼睛关闭，同样保留 82% 正片叠底与剪贴属性。「叶形」是组内的剪贴基底。[铜色](../artifacts/m4-1/sai-copper.jpg) · [隐藏色样](../artifacts/m4-1/sai-swatch.jpg) |
| 剪贴效果 | 在 SAI 关闭「铜色」的剪贴，左侧及上方叶缘外立即出现铜色笔迹。撤销这一步，纸面恢复，文档标题的修改标记消失。交付 PSD 的 SHA-256 与 InkSoul 下载时一致。[关闭剪贴](../artifacts/m4-1/sai-clip-off.jpg) · [撤销后](../artifacts/m4-1/sai-copper.jpg) |
| 成图 | 在 SAI 中撤销后用「文件 → 导出 → .png」另存成图。与 ORA 合成图按原尺寸逐像素比对，409,600 个像素中 383,960 个完全一致，其余 25,640 个像素的 RGB 单通道最大差为 1/255。透明度逐点一致，左上纸色均为 RGBA(245, 240, 223, 255)。[SAI 导出 PNG](../artifacts/m4-1/sai-composite.png) · [InkSoul 导出 PNG](../artifacts/m4-1/ginkgo-autumn.png) · [像素与图层数据](../artifacts/m4-1/psd-after.json) |

## InkSoul 工程与格式

- 以「叶形」限制透明罩染笔的铜色。局部换色改变 37,070 个像素，叶形与笔迹相交范围外的变化为零。「铜色」右移 22 像素、下移 14 像素，原位色样保留在隐藏层。撤销与重做覆盖提起、拖动、确认三个历史步骤。[分层编辑记录](../artifacts/m4-1/workflow.json)
- 在全新 Web 会话重开 ORA，核对图层 ID、顺序、属性、各层像素及合成结果。原稿的三个图层逐层一致。PNG 与 ORA 合成的 RGBA 完全一致。JPEG 同为 640 × 640、纸底不透明，和 PNG 的 RGB 平均绝对误差为 1.283/255。[重开画面](../artifacts/m4-1/ora-layers.png) · [JPEG](../artifacts/m4-1/ginkgo-autumn.jpg) · [本次导出清单](../artifacts/m4-1/exports.json)
- 同一份编辑后 ORA 在修复前导出的 PSD 丢失了组层级和两处剪贴标记，但内嵌预览正确。修复后，psd-tools 1.27.0 解码的组层级、顺序、可见性、混合、透明度、剪贴标记、各栅格层边界及 RGBA 字节均与 ORA 一致。工作流记录中的 PSD 哈希属于修复前样本，交付文件以本次导出清单为准。[修复前](../artifacts/m4-1/psd-before.json) · [修复后](../artifacts/m4-1/psd-after.json) · [本次导出清单](../artifacts/m4-1/exports.json)

交付 PSD 的 SHA-256 为 `ced4572eeba0ba8055a3df7d0b12eedcde053339af83ac5ea12afc8f6a32a0a5`。本轮外部兼容性结论覆盖上述 SAI 2 版本、RGB 8 位栅格层、普通组、正常与正片叠底模式、可见性及剪贴。独立灰度蒙版、可编辑文字、调整图层和 PDF 属后续范围。银杏分层任务仍待独立试画，登记表已补入 11 月 19 日桌面书写的设备、画笔与试画者原话。[数位板试画记录](M3_8_VALIDATION.md#独立试画)

## 复核

Web 构建通过。应用测试 1,888 项、内核测试 641 项、工程往返 3 项全部通过。应用与内核套件均报告零泄漏。

安装 psd-tools 和 Pillow 后，可在项目根目录用下面的命令重新比对交付件。命令把报告写到复核目录。它会读取 SAI 已导出的 PNG，检查尺寸、逐像素透明度和 RGB 各通道差值（允许 1 级）。

```powershell
New-Item -ItemType Directory -Force .cache/m4-1-replay | Out-Null
python app/test/inksoul-qa/leaf-psd.py artifacts/m4-1/ginkgo-autumn.ora artifacts/m4-1/ginkgo-autumn.psd .cache/m4-1-replay/psd-check.json --sai-png artifacts/m4-1/sai-composite.png
```
