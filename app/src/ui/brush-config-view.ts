// 笔设置编辑器（UI 深化 candidate 1 · 第二个 Vue 子系统）。
//
// 取代 app.js 的 _renderBrushSettings（~165 行命令式 form builder，每次改 shape kind 都 innerHTML
// 全量重建）。现在 draft 是 reactive，条件 row 走 v-if，数值走 v-model —— 全量重建消失。
//
// **leaf-by-value + local-reactive-draft**（不是全局 reactive-SSoT）：编辑器只改一个 draft（app 传进来的
// preset 深拷贝），改动经 reactive 代理写回该对象；app 的 header 保存键读同一对象落 rack（_closeBrushSettings）。
// 组件唯一对外 emit = delete / export（这俩按钮在 body 里，但要 app 编排 confirm/落 trash/下载文件）。
// 保存/取消是 view header 的事（仍在 app），不经组件。
//
// 工具链同色轮：vendor vue.esm-browser.prod + template 字符串 + esbuild bundle。

import { computed, createApp, defineComponent, ref, toRaw, watch, onMounted, onUnmounted } from "../../vendor/vue/vue.esm-browser.prod.js";
import { VUE_RENDER } from "../vue-render.ts";   // #89：模板构建时编好（SSoT = src/vue-templates.ts），运行时零 eval
import { SelectFieldVue } from "./select-field.ts";   // 2026-09-02 C6 下拉标准件（Vue v-model 包装）
import { quantizeSize } from "./brush-size.ts";
import { t } from "../i18n/index.ts";
import { ensureBrushConfigDefaults } from "../common/current-brush-config.ts";
import type { BrushDraft } from "../common/current-brush-config.ts";
import { makeCurveEditor, type CurveEditorHandle } from "./curve-editor.ts";   // 2026-09-05 批 4：压感曲线
import { curveFromGamma } from "../common/pressure-curve.ts";
import type { AnimCurve } from "../common/anim-curve.ts";
import { freehandToolForPreset } from "../brushes.ts";
import { createBrushTrialPad, type TrialReading } from "./brush-trial-pad.ts";

// （brush-settings 的 class 名常量 2026-10-21 随模板搬进 src/vue-templates.ts）

// 压感曲线编辑器的 Vue 壳（DOM 工厂 ui/curve-editor 挂进来；曲线**原地改 raw 对象**——形状不进模板，不需要反应式，
//   也免得拖一帧触发一次整表 patch）。draft.pressureCurve 由「改用曲线」写入 / 「改回 gamma」删键（opt-in，不迁移旧笔）。
const CurveEditorVue = defineComponent({
  name: "CurveEditor",
  props: { curve: { type: Object, required: true } },
  emits: ["change"],
  setup(props: { curve: AnimCurve }, { emit }: { emit: (event: "change") => void }) {
    const host = ref<HTMLElement | null>(null);
    let h: CurveEditorHandle | null = null;
    onMounted(() => {
      if (!host.value) return;
      h = makeCurveEditor({
        curve: toRaw(props.curve) as AnimCurve,
        lockEndpointsT: true,
        fmt: (t, v) => `${Math.round(t * 100)}% → ${Math.round(v * 100)}%`,
        onInput: () => emit("change"),
        onCommit: () => emit("change"),
      });
      host.value.appendChild(h.el);
    });
    onUnmounted(() => { h?.dispose(); h = null; });
    return { host };
  },
  render: VUE_RENDER.curveEditor,
});

export const BrushSettings = defineComponent({
  name: "BrushSettings",
  props: {
    draft: { type: Object, required: true },
    trialColor: { type: String, default: "#35302e" },
    blendModes: { type: Object, default: () => ({}) },   // { mode: 中文label }
  },
  emits: ["delete", "export"],
  components: { SelectField: SelectFieldVue, CurveEditor: CurveEditorVue },
  setup(props: { draft: BrushDraft; trialColor: string }) {
    // i18n：t() 在 setup 建 L manifest（§5a，key 受 tsc 检查），模板引 L.*。
    const L = {
      basic: t("bs.basic"), name: t("bs.name"), tool: t("bs.tool"), toolBrush: t("bs.toolBrush"), toolEraser: t("bs.toolEraser"),
      blendMode: t("bs.blendMode"), folder: t("bs.folder"), shape: t("bs.shape"), shapeKind: t("bs.shapeKind"),
      round: t("bs.round"), ellipse: t("bs.ellipse"), aspect: t("bs.aspect"), rotation: t("bs.rotation"), hardness: t("bs.hardness"),
      sizeTitle: t("bs.sizeTitle"), sizeBase: t("bs.sizeBase"), sizeMax: t("bs.sizeMax"), dynamics: t("bs.dynamics"),
      pressureSize: t("bs.pressureSize"), pressureOpacity: t("bs.pressureOpacity"), pressureFlow: t("bs.pressureFlow"),
      streamline: t("bs.streamline"), stabilization: t("bs.stabilization"), pressureLPF: t("bs.pressureLPF"),
      gamma: t("bs.gamma"), pixelMode: t("bs.pixelMode"), followTilt: t("bs.followTilt"), tiltHelp: t("bs.tiltHelp"),
      followTwist: t("bs.followTwist"), twistHelp: t("bs.twistHelp"),
      paperGrain: t("bs.paperGrain"), paperHelp: t("bs.paperHelp"),
      defaults: t("bs.defaults"), defaultOpa: t("bs.defaultOpa"), smooth: t("bs.smooth"), advanced: t("bs.advanced"),
      composite: t("bs.composite"), wash: t("bs.wash"), buildup: t("bs.buildup"), pixelModeHelp: t("bs.pixelModeHelp"),
      watercolor: t("bs.watercolor"), watercolorHelp: t("bs.watercolorHelp"),
      spacingTitle: t("bs.spacingTitle"), spacing: t("bs.spacing"), taper: t("bs.taper"), taperIn: t("bs.taperIn"), taperOut: t("bs.taperOut"), taperFloor: t("bs.taperFloor"),
      exportBrush: t("bs.exportBrush"), deleteBrush: t("bs.deleteBrush"), on: t("common.on"), off: t("common.off"),
      pressureCurve: t("bs.pressureCurve"), useCurve: t("bs.useCurve"), useGamma: t("bs.useGamma"),
      trialTitle: t("bs.trialTitle"), trialMode: t("bs.trialMode"), trialSample: t("bs.trialSample"),
      sensorRaw: t("bs.sensorRaw"), sensorInput: t("bs.sensorInput"), sensorTilt: t("bs.sensorTilt"),
      sensorTwist: t("bs.sensorTwist"), sensorTip: t("bs.sensorTip"), sensorIdle: t("bs.sensorIdle"),
      sensorCount: t("bs.sensorCount"), pen: t("bs.sensorPen"), mouse: t("bs.sensorMouse"), touch: t("bs.sensorTouch"),
      trialFree: t("bs.trialFree"), trialCanvas: t("bs.trialCanvas"), trialClear: t("bs.trialClear"),
    };
    const showTrial = computed(() => freehandToolForPreset(props.draft.tool) !== null);
    const canWatercolor = computed(() => props.draft.tool === "brush" && !props.draft.pixelMode);
    const overlapModes = computed(() => canWatercolor.value
      ? { wash: L.wash, buildup: L.buildup, watercolor: L.watercolor }
      : { wash: L.wash, buildup: L.buildup });
    const overlap = computed(() => props.draft.compositeMode === "watercolor" && !canWatercolor.value ? "wash" : props.draft.compositeMode || "wash");
    const reading = ref<TrialReading | null>(null);
    const percent = (n: number | null) => n === null ? "—" : Math.round(n * 100) + "%";
    const degrees = (n: number | null) => n === null ? "—" : n + "°";
    const trialCanvas = ref<HTMLCanvasElement | null>(null);
    const trialMode = ref<"sample" | "free">("sample");
    const curveRevision = ref(0);
    let trialPad: ReturnType<typeof createBrushTrialPad> | null = null;

    watch(trialCanvas, (canvas: HTMLCanvasElement | null) => {
      trialPad?.dispose();
      trialPad = canvas ? createBrushTrialPad(canvas, props.trialColor, value => { reading.value = value; }) : null;
      if (trialPad) {
        trialPad.update(toRaw(props.draft));
        trialPad.setMode(trialMode.value);
      }
    }, { flush: "post" });
    // 曲线编辑器原地改 raw 对象，用 revision 把曲线拖动接进草稿更新。
    watch([() => props.draft, curveRevision], () => {
      trialPad?.update(toRaw(props.draft));
    }, { deep: true, flush: "post" });
    onUnmounted(() => trialPad?.dispose());

    const onCurveChange = () => { curveRevision.value += 1; };
    const selectTrialMode = (mode: "sample" | "free") => {
      trialMode.value = mode;
      trialPad?.setMode(mode);
    };
    const clearTrial = () => trialPad?.clear();

    // 压感曲线 opt-in：起点 = 现 gamma 采样成 5 key（gamma 1 → 精确恒等）；改回 = 删键（引擎回落 gamma 路径）
    const useCurve = () => { props.draft.pressureCurve = curveFromGamma(props.draft.pressureGamma ?? 1); };
    const dropCurve = () => { delete props.draft.pressureCurve; };
    // quantizeSize 暴露给 template（size base/max 的 fmt + onInput 都用它）
    const toggleGrain = () => {
      const shape = props.draft.shape;
      if (!shape) return;
      if (shape.paperGrain === true) delete shape.paperGrain;
      else shape.paperGrain = true;
    };
    return { quantizeSize, L, reading, percent, degrees, useCurve, dropCurve, showTrial, trialCanvas, trialMode, selectTrialMode, clearTrial, onCurveChange, toggleGrain, overlap, overlapModes };
  },
  render: VUE_RENDER.brushSettings,
});

export interface BrushSettingsHandle {
  open(draft: object): void;   // draft = app 拥有的 preset 深拷贝；组件原地编辑它
  close(): void;
}

// 曲线编辑器绘图区边长的持久化钩（宿主注入；ui/ 不 import app-prefs）

export function mountBrushSettings(
  el: HTMLElement,
  opts: { blendModes: Record<string, string>; foreground?: () => string; onDelete: () => void; onExport: () => void },
): BrushSettingsHandle {
  const draft = ref<object | null>(null);
  const trialColor = ref("#35302e");
  const app = createApp(defineComponent({
    components: { BrushSettings },
    setup() {
      return { draft, trialColor, blendModes: opts.blendModes, onDelete: opts.onDelete, onExport: opts.onExport };
    },
    // :key=draft.id → 换笔时整块 form remount（等价旧 _renderBrushSettings 重建，但只在换笔时）
    render: VUE_RENDER.brushSettingsHost,
  }));
  app.mount(el);
  return {
    open(d: object) { ensureBrushConfigDefaults(d as BrushDraft); trialColor.value = opts.foreground?.() || "#35302e"; draft.value = d; },
    close() { draft.value = null; },
  };
}
