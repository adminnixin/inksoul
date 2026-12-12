// 笔架 sheet 的 folder tabs + 笔刷 grid（UI 深化 candidate 1 · 第四个 Vue 子系统）。
//
// 取代 app.js 的 _renderRackSheet（命令式重建 folder 按钮 + tile）。数据驱动：folders/tiles/活动高亮
// 全是 computed（getter 里读 controller 的 shallowRef 镜像 + rackUi + toolStates → 笔架内容/工具/文件夹/选中变即自动重渲）。
// 各处 _renderRackSheet() 手动刷新调用全删（reactivity 替代）。
//
// 边界：sheet head 的动作工具条（导入/导出/刷新/新建/重置/关闭）留 controller 命令式（chrome + 绑 collection）。
// 本组件只管「显示哪些 folder/笔 + 点了谁」，emit 回 controller 编排（选笔=改 per-doc toolState、编辑=开设置、重置=resetBuiltin）。
//
// 纯派生（collectFolders/brushesInFolder/smoothstepRadialGradient）在 brush-rack-view.js（node 可测）。

import { createApp, defineComponent, computed, ref, watch, onUnmounted } from "../../vendor/vue/vue.esm-browser.prod.js";
import { VUE_RENDER } from "../vue-render.ts";   // #89：模板构建时编好（SSoT = src/vue-templates.ts），运行时零 eval
import { collectFolders, brushesInFolder, smoothstepRadialGradient } from "../brush-rack-view.ts";
import { t } from "../i18n/index.ts";
import type { Brush } from "../brush-types.ts";
import { freehandToolForPreset } from "../brushes.ts";
import { getPressureLevel } from "../common/pressure-level.ts";
import { resolveBrush } from "../common/resolved-brush.ts";
import { BrushTrialRenderer } from "../brush-trial-renderer.ts";
import { drawSample } from "./brush-trial-pad.ts";

export interface RackSheetOpts {
  defaultFolder: string;
  getBrushes(): Brush[];      // 当前工具的笔（读 controller 的反应式镜像）
  getRackEmpty(): boolean;    // 整个笔架空（显「恢复默认」）
  getFolder(): string;        // rackUi.folder
  getActiveId(): string | null;
  onSelectFolder(f: string): void;
  onSelectBrush(id: string): void;
  onEditBrush(id: string): void;
  onReset(): void;
}
export interface RackSheetHandle { setOpen(show: boolean): void; unmount(): void; }

const MAX_PREVIEW_SIZE = 46;
const CACHE_LIMIT = 48;
const sizeLabel = (b: Brush) => Math.round((b.size?.base ?? 1) * 10) / 10 + " px";

// Reuse the trial renderer for all tiles. Cached pixels stay in memory, never
// in a painting or the synchronized brush collection. Stop work on close.
function previewQueue(el: HTMLElement) {
  const cache = new Map<string, ImageData>();
  let renderer: BrushTrialRenderer | null = null;
  let frame: number | null = null;
  let observer: IntersectionObserver | null = null;
  const pending = new Map<HTMLCanvasElement, Brush>();
  function stop() {
    observer?.disconnect();
    observer = null;
    pending.clear();
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }
  function paint(canvas: HTMLCanvasElement, preset: Brush) {
    const context = canvas.getContext("2d");
    if (!context) return;
    const tool = freehandToolForPreset(preset.tool) ?? "brush";
    const brush = resolveBrush({preset, size: Math.min(preset.size?.base ?? 1, MAX_PREVIEW_SIZE),
      opacity: preset.defaultOpa, color: "#302c29"});
    const key = JSON.stringify([tool, getPressureLevel(), brush]);
    let sample = cache.get(key);
    if (sample) cache.delete(key);
    else {
      if (!renderer) {
        const scratch = document.createElement("canvas");
        scratch.width = canvas.width;
        scratch.height = canvas.height;
        renderer = new BrushTrialRenderer(scratch);
      }
      drawSample(renderer, brush, tool, canvas.width, canvas.height);
      sample = new ImageData(renderer.snapshot(), canvas.width, canvas.height);
      if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    }
    cache.set(key, sample);
    context.putImageData(sample, 0, 0);
    // Recolor the exact coverage with the current theme's ink.
    context.globalCompositeOperation = "source-in";
    context.fillStyle = getComputedStyle(canvas).color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = "source-over";
    canvas.dataset.preview = "ready";
  }
  function flush() {
    frame = null;
    const start = performance.now();
    for (const [canvas, brush] of pending) {
      pending.delete(canvas);
      try { paint(canvas, brush); }
      catch { canvas.dataset.preview = "unavailable"; } // nib and name stay usable
      if (performance.now() - start >= 5) break;
    }
    if (pending.size) frame = requestAnimationFrame(flush);
  }
  function update(brushes: Brush[]) {
    stop();
    const grid = el.querySelector(".brush-rack-grid");
    if (!grid || !brushes.length) return;
    const presets = new Map(brushes.map(b => [b.id, b]));
    const active = observer = new IntersectionObserver(entries => {
      if (observer !== active) return;
      for (const entry of entries) {
        const canvas = entry.target as HTMLCanvasElement;
        const preset = presets.get(canvas.dataset.brush!);
        if (entry.isIntersecting && preset) pending.set(canvas, preset);
        else pending.delete(canvas);
      }
      if (pending.size && frame === null) frame = requestAnimationFrame(flush);
    }, { root:grid, rootMargin:"96px 0px" });
    for (const c of grid.querySelectorAll<HTMLCanvasElement>("canvas[data-brush]")) {
      c.dataset.preview = "pending";
      observer.observe(c);
    }
  }
  return { stop, update, dispose() { stop(); renderer?.dispose(); cache.clear(); } };
}

export function mountRackSheet(el: HTMLElement, opts: RackSheetOpts): RackSheetHandle {
  const visible = ref(false);
  const Comp = defineComponent({
    setup() {
      const brushes = computed(() => opts.getBrushes());
      const rackEmpty = computed(() => opts.getRackEmpty());
      const folders = computed(() => collectFolders(brushes.value, opts.defaultFolder));
      // 有效 folder：当前 folder 不在集合里则回退第一个（纯派生，不写状态——切工具的归位在 app 的 _showRackSheet 做）。
      const effectiveFolder = computed(() => {
        const f = opts.getFolder();
        return folders.value.includes(f) ? f : folders.value[0];
      });
      const tiles = computed(() => brushesInFolder(brushes.value, effectiveFolder.value, opts.defaultFolder));
      const activeId = computed(() => opts.getActiveId());

      const queue = previewQueue(el);
      watch([visible, tiles], () => {
        if (visible.value) queue.update(tiles.value);
        else queue.stop();
      }, { flush: "post" });
      onUnmounted(queue.dispose);
      const previewHint = (b: Brush) => b.name + " · " + sizeLabel(b) +
        (b.size?.base > MAX_PREVIEW_SIZE ? " · " + t("rs.scaled") : "");
      function tileStyle(b: Brush) {
        const s: Record<string, string> = { background: smoothstepRadialGradient(b.shape?.hardness ?? 1) };
        if (b.shape?.kind === "ellipse") s.transform = `rotate(${b.shape.rotation}deg) scaleY(${b.shape.aspect})`;
        return s;
      }
      // 直接调注入回调（闭包）——比 $emit→root-prop 映射简单可靠。
      // i18n：t() 在 setup 调（§5a），模板引 L.*。
      const L = { rackEmpty: t("rs.rackEmpty"), resetRack: t("rs.resetRack"), empty: t("rs.empty"), edit: t("rs.edit"), defaultFolder: t("bn.folderDefault") };
      // 默认文件夹「我的常用」是持久化身份不翻译（brushes.ts DEFAULT_FOLDER 注）——tab 显示层翻译。
      const factoryFolderLabels = new Map([[opts.defaultFolder, L.defaultFolder],
        ["素描", t("bn.sketch")], ["线描", t("bn.lines")], ["上色", t("bn.color")]]);
      function folderLabel(f: string): string { return factoryFolderLabels.get(f) ?? f; }
      return {
        brushes, rackEmpty, folders, effectiveFolder, tiles, activeId, tileStyle, folderLabel, sizeLabel, previewHint,
        selectFolder: opts.onSelectFolder, selectBrush: opts.onSelectBrush,
        editBrush: opts.onEditBrush, reset: opts.onReset, L,
      };
    },
    render: VUE_RENDER.rackSheet,
  });

  const app = createApp(Comp);
  app.mount(el);
  return { setOpen(show) { visible.value = show; }, unmount() { app.unmount(); } };
}
