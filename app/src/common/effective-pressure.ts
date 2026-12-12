// 压感取值（纯函数，零 DOM；抽自 input.ts effectivePressureFor）。created 2026-09-02 by Claude Fable 5.1
//
// 语义（历史原样，别改手感）：
//   - mouse：恒 0.5——鼠标没有传感器，0.5 是它的真值不是开关（「禁用笔压」toggle 2026-08-28 已 sunset）。
//   - pen/touch：抬笔瞬间 pressure === 0 → 沿用 rec.lastP（v4）；起手 warmup 也 0 但 lastP 还没 → 0.2
//     （v6，原本 0.5 → 起手鼓 bulb）。
//   - 算完 raw 过一道一阶 EMA（rec.smP，α = SMOOTH.pressureAlpha）做 stabilizer：damp 10Hz 抖动 + 削传感器尖刺；
//     smP 未初始化 / NaN / 负哨兵 → 首颗用 raw（v0.7.26 硬化：NaN 压感曾让引擎 spacing 走步死循环）。
//   - **fallback（2026-09-02）**：笔画只吃 getCoalescedEvents() 列表（input.ts _move）。若某浏览器的 coalesced 样本
//     不带 pressure（0 / 缺失 / NaN）而派发事件本身带，先回退派发事件的 pressure（规范：派发事件的属性 = 最新状态；
//     每帧一档压感也比整笔冻在落笔那一瞬强），再回退 lastP。合规浏览器（coalesced 各自带 pressure）零行为变化。
//     案由：iPad 测试者 Procreate 有压感、WeebPaint 勾线笔没有；作者更旧的 iPad 无痕模式有——差异只剩她那台
//     Safari 交给 app 的事件数据；此修不依赖真机复现，两种情况都成立。
export interface PressureRec { lastP?: number | null; smP?: number }

function num(v: unknown): number | null { return typeof v === "number" && Number.isFinite(v) ? v : null; }

export function effectivePressure(
  rec: PressureRec,
  pointerType: string | undefined,
  pressure: number | undefined,
  fallback: number | undefined,
  alpha: number,
): number {
  let raw: number;
  if (pointerType === "mouse") {
    raw = 0.5;
  } else {
    let r = num(pressure);
    if (r == null || r === 0) { const f = num(fallback); if (f != null && f > 0) r = f; }
    if (r == null || r === 0) {
      raw = rec.lastP != null ? rec.lastP : 0.2;
    } else {
      raw = Math.max(0.05, Math.min(1, r));
      rec.lastP = raw;
    }
  }
  if (!(rec.smP! >= 0)) rec.smP = raw;
  else rec.smP! += alpha * (raw - rec.smP!);
  return rec.smP!;
}

// Optional mouse input for a single freehand stroke. Use screen CSS pixels and
// event time so canvas zoom, device pixel ratio and dispatch batching do not
// change the response. A click starts at the regular mouse pressure.
const HALF_RESPONSE_SPEED = 0.65;  // CSS px/ms
const RESPONSE_MS = 32;
const PAUSE_MS = 150;

export class MouseSpeedPressure {
  private x: number;
  private y: number;
  private time: number;
  private pressure = 0.5;

  constructor(x: number, y: number, time: number) {
    this.x = x;
    this.y = y;
    this.time = time;
  }

  sample(x: number, y: number, time: number): number {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(time) || time <= this.time) return this.pressure;
    const dt = time - this.time;
    const distance = Math.hypot(x - this.x, y - this.y);
    this.x = x;
    this.y = y;
    this.time = time;

    // Re-anchor after a pause. Waiting on a point should not make an ink blob.
    if (!Number.isFinite(dt) || dt > PAUSE_MS || distance === 0 || !Number.isFinite(distance)) return this.pressure;
    const speedRatio = distance / dt / HALF_RESPONSE_SPEED;
    const target = 0.16 + 0.78 / (1 + speedRatio * speedRatio);
    this.pressure += (target - this.pressure) * -Math.expm1(-dt / RESPONSE_MS);
    return this.pressure;
  }
}

/** Both the document and the trial paper feed coalesced samples through this input stage. */
export function movingPointerPressure(
  rec: PressureRec & { mouseSpeedPressure?: MouseSpeedPressure },
  ev: { clientX: number; clientY: number; timeStamp: number; pointerType: string; pressure: number },
  fallback: number, alpha: number,
): number {
  return rec.mouseSpeedPressure
    ? rec.mouseSpeedPressure.sample(ev.clientX, ev.clientY, ev.timeStamp)
    : effectivePressure(rec, ev.pointerType, ev.pressure, fallback, alpha);
}

/** Stationary pen packets can carry pressure even when XY has not changed.
 * Keep the input filter current without emitting a duplicate stamp. A mouse
 * pause must not re-anchor its speed curve. */
export function strokeSamplePressure(
  rec: Parameters<typeof movingPointerPressure>[0],
  ev: Parameters<typeof movingPointerPressure>[1],
  fallback: number, alpha: number, stationary: boolean,
): number | null {
  if (stationary && (ev.pointerType !== "pen" || !(ev.pressure > 0 || fallback > 0))) return null;
  return movingPointerPressure(rec, ev, fallback, alpha);
}
