import { BrushTrialRenderer } from "../brush-trial-renderer.ts";
import { freehandToolForPreset } from "../brushes.ts";
import { preferences } from "../app-prefs.ts";
import type { BrushDraft } from "../common/current-brush-config.ts";
import { effectivePressure, MouseSpeedPressure, movingPointerPressure, type PressureRec } from "../common/effective-pressure.ts";
import { shapePressure } from "../common/pressure-level.ts";
import { penNibRotation } from "../common/pen-tilt.ts";
import { resolveBrush, type ResolvedBrush } from "../common/resolved-brush.ts";
import { SMOOTH } from "../smooth-config.ts";
import { inputSmooth } from "../stroke-input-smooth.ts";

type TrialMode = "sample" | "free";
type TrialTool = "brush" | "eraser";
type PositionFilter = Parameters<typeof inputSmooth>[0];

interface TrialPointer extends PressureRec {
  id: number;
  brush: ResolvedBrush;
  x: number;
  y: number;
  time: number;
  pixelFilter?: PositionFilter;
  mouseSpeedPressure?: MouseSpeedPressure;
}

function pixelFilterAt(x: number, y: number): PositionFilter {
  return { rawSX: x, rawSY: y, stabX: x, stabY: y, smX: x, smY: y };
}

// A fixed path, pace and pressure envelope make two draft settings comparable.
function drawSample(renderer: BrushTrialRenderer, brush: ResolvedBrush, tool: TrialTool, width: number, height: number) {
  renderer.reset(tool);
  const count = 80;
  const startX = width * 0.09, startY = height * 0.54;
  const pixelFilter = pixelFilterAt(startX, startY);
  const pen: PressureRec = {};
  const pressureAt = (t: number) => {
    const pressure = 0.10 + 0.86 * Math.sin(Math.PI * t) ** 1.5;
    return shapePressure(effectivePressure(pen, "pen", pressure, undefined, SMOOTH.pressureAlpha));
  };
  renderer.begin(brush, tool, startX, startY, pressureAt(0), 0);
  for (let i = 1; i <= count; i++) {
    const t = i / count;
    let x = startX + width * 0.82 * t;
    let y = startY + height * 0.21 * Math.sin(2 * Math.PI * t);
    if (brush.pixelMode) {
      ({ x, y } = inputSmooth(pixelFilter, brush, x - pixelFilter.rawSX, y - pixelFilter.rawSY));
    }
    const angle = brush.followTwist ? penNibRotation({ pointerType: "pen", twist: Math.round(t * 90) }, brush) : undefined;
    renderer.move(x, y, pressureAt(t), t * 1500, angle);
  }
  renderer.end();
}

export function createBrushTrialPad(canvas: HTMLCanvasElement, color = "#35302e") {
  const renderer = new BrushTrialRenderer(canvas);
  const listeners = new AbortController();
  const { signal } = listeners;
  let mode: TrialMode = "sample";
  let tool: TrialTool | null = null;
  let brush: ResolvedBrush | null = null;
  let active: TrialPointer | null = null;
  let freePixels: Uint8ClampedArray | null = null;
  let frame: number | null = null;

  function schedulePaint() {
    if (frame !== null || signal.aborted) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (mode === "sample" && brush && tool) drawSample(renderer, brush, tool, canvas.width, canvas.height);
      renderer.paint();
    });
  }

  function finish(commit: boolean) {
    if (!active) return;
    const id = active.id;
    active = null;
    if (commit) renderer.end();
    else renderer.cancel();
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    schedulePaint();
  }

  function pointerDown(e: PointerEvent) {
    if (mode !== "free" || !brush || !tool || active || !e.isPrimary || e.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    active = { id: e.pointerId, brush, x: e.clientX, y: e.clientY, time: e.timeStamp };
    if (brush.pixelMode) active.pixelFilter = pixelFilterAt(e.clientX, e.clientY);
    if (e.pointerType === "mouse" && preferences.get("mouse-speed-pressure") === true) {
      active.mouseSpeedPressure = new MouseSpeedPressure(e.clientX, e.clientY, e.timeStamp);
    }
    const p = effectivePressure(active, e.pointerType, e.pressure, undefined, SMOOTH.pressureAlpha);
    renderer.begin(brush, tool, (e.clientX - rect.left) * canvas.width / rect.width,
      (e.clientY - rect.top) * canvas.height / rect.height, shapePressure(p), e.timeStamp,
      penNibRotation(e, brush));
    schedulePaint();
  }

  function feedMoves(e: PointerEvent, pointer: TrialPointer) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const batch = e.getCoalescedEvents?.();
    for (const point of batch?.length ? batch : [e]) {
      if (point.timeStamp <= pointer.time) continue;
      pointer.time = point.timeStamp;
      const dx = point.clientX - pointer.x, dy = point.clientY - pointer.y;
      pointer.x = point.clientX; pointer.y = point.clientY;
      if (dx * dx + dy * dy < SMOOTH.rawStaticSq) continue;
      let x = point.clientX, y = point.clientY;
      if (pointer.pixelFilter) ({ x, y } = inputSmooth(pointer.pixelFilter, pointer.brush, dx, dy));
      const p = movingPointerPressure(pointer, point, e.pressure, SMOOTH.pressureAlpha);
      renderer.move((x - rect.left) * canvas.width / rect.width, (y - rect.top) * canvas.height / rect.height,
        shapePressure(p), point.timeStamp, penNibRotation(point, pointer.brush));
    }
  }

  canvas.addEventListener("pointerdown", pointerDown, { signal });
  canvas.addEventListener("pointermove", e => {
    if (!active || e.pointerId !== active.id) return;
    feedMoves(e, active);
    schedulePaint();
  }, { signal });
  canvas.addEventListener("pointerup", e => {
    if (!active || e.pointerId !== active.id) return;
    feedMoves(e, active);
    finish(true);
  }, { signal });
  const cancelPointer = (e: PointerEvent) => {
    if (active?.id === e.pointerId) finish(false);
  };
  canvas.addEventListener("pointercancel", cancelPointer, { signal });
  canvas.addEventListener("lostpointercapture", cancelPointer, { signal });
  window.addEventListener("blur", () => finish(false), { signal });
  document.addEventListener("visibilitychange", () => { if (document.hidden) finish(false); }, { signal });

  return {
    update(draft: BrushDraft) {
      const nextTool = freehandToolForPreset(draft.tool);
      if (tool !== nextTool) {
        finish(false);
        freePixels = null;
        tool = nextTool;
        if (tool) renderer.reset(tool);
        schedulePaint();
      }
      brush = resolveBrush({ preset: draft, size: draft.size?.base, opacity: draft.defaultOpa, color });
      if (mode === "sample") schedulePaint();
    },
    setMode(next: TrialMode) {
      if (next === mode) return;
      finish(false);
      if (mode === "free") freePixels = renderer.snapshot();
      mode = next;
      if (next === "free" && tool) {
        if (freePixels) renderer.restore(freePixels);
        else renderer.reset(tool);
        freePixels = null;
      }
      schedulePaint();
    },
    clear() {
      if (mode !== "free" || !tool) return;
      finish(false);
      renderer.reset(tool);
      schedulePaint();
    },
    dispose() {
      listeners.abort();
      finish(false);
      if (frame !== null) cancelAnimationFrame(frame);
      freePixels = null;
      renderer.dispose();
    },
  };
}
