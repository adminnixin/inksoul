# 第三方组件

- WeebPaint 的代码、图标与项目资料来自 [固定上游提交](https://github.com/fangzhangmnm/weebpaint/tree/2300f5955e6cbe9a7daf69f5c5939a4ca4823c8f)。[上游 MIT 许可证](../app/LICENSE)保留原有版权声明。
- 手动纳入的依赖位于 [app/vendor](../app/vendor)，声明随组件保留。SVG 图标汇总内附 Bootstrap Icons、Feather 和 Lucide 的来源说明，每枚衍生图标的 `data-src` 标明来源。[图标汇总](../app/assets/icons.svg)
- [内部组件包](../app/vendor-pkgs)沿用 WeebPaint 的固定版本，各包的元数据声明 MIT。
- 加密工程使用 [7z-wasm 1.2.0](https://github.com/use-strict/7z-wasm/tree/v1.2.0)，沿用 7-Zip 的 GNU LGPL 及 unRAR 约束。`npm ci` 按锁文件的完整性校验安装上游包，再复制运行时所需的两份原始文件。对应源代码、构建说明和授权声明由该版本提供。[7z-wasm 授权声明](../app/vendor/7z-wasm/License.txt)
- npm 和 Rust 依赖版本分别记录在 [package-lock.json](../app/package-lock.json) 和 [Cargo.lock](../app/src-tauri/Cargo.lock)。
