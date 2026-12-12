import type { AppContext } from "./app-context.ts";
import type { ViewLeaf } from "./backend/workpiece/painting-view.ts";
import { renderNodesToCanvas } from "./backend/doc-render.ts";
import { Selection } from "./backend/selection.ts";
import { t } from "./i18n/index.ts";
import { allows } from "./ui/interaction-lock.ts";
import { openSheet } from "./ui/sheet.ts";
import { MaskDraft } from "./ui/mask-draft.ts";

export function loadLayerMaskSelection(ctx: AppContext, layer: ViewLeaf): void {
  const mask = layer.mask;
  if (!mask || !allows("doc:mutate")) return;
  if (ctx.isMidOperation() || ctx.input.lasso.state() !== "idle") { ctx.setStatus(t("mask.loadBusy")); return; }
  const result = ctx.history.withPoint("selection", {}, () => {
    const selection = Selection.fromLayerMask(ctx.doc.width, ctx.doc.height, mask);
    if (!selection) return false;
    ctx.wp2.selection.set(selection);
    return true;
  });
  if (!result.ok) { ctx.setStatus(result.msg || t("mask.loadBusy"), true); return; }
  if (result.value) ctx.board.invalidateAll();
  ctx.setStatus(t(result.value ? "mask.loaded" : "mask.loadEmpty"));
}

export function openLayerMaskEditor(ctx: AppContext, layer: ViewLeaf): void {
  const { width, height } = ctx.doc;
  const generation = ctx.wp2.documentGeneration;
  const original = layer.mask;
  const selection = ctx.doc.selection;
  const sheet = document.createElement("section");
  sheet.className = "sheet mask-editor";
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "maskEditorTitle");
  sheet.innerHTML = `<h3 id="maskEditorTitle"></h3><p class="sheet-hint">${t("mask.hint")}</p>
    <div class="mask-surface"><canvas class="mask-guide" aria-hidden="true"></canvas><canvas class="mask-paper"></canvas></div>
    <label>${t("mask.gray")} <input data-mask="gray" type="range" min="0" max="255" value="0"><output>0</output></label>
    <label>${t("mask.size")} <input data-mask="size" type="range" min="1" max="256" value="64"><output>64</output></label>
    <div class="mask-controls"><button data-mask="selection" aria-describedby="maskSelectionHint">${t("mask.selection")}</button><button data-mask="invert">${t("mask.invert")}</button></div>
    <p class="sheet-hint" id="maskSelectionHint">${selection ? t("mask.selectionHint") : t("mask.noSelection")}</p>
    <div class="mask-controls"><label><input type="checkbox" data-mask="guide" checked> ${t("mask.guide")}</label><button data-mask="fill">${t("mask.fill")}</button><button data-mask="back" disabled>${t("mask.back")}</button><button data-mask="redo" disabled>${t("mask.redo")}</button></div>
    <div class="mask-actions"><button data-mask="remove">${t("mask.remove")}</button><button data-mask="cancel">${t("common.cancel")}</button><button data-mask="apply" class="mask-primary">${t("common.apply")}</button></div>`;
  sheet.querySelector("h3")!.textContent = `${t("lp.grayMask")} · ${layer.name}`;
  const control = <T extends HTMLElement>(name: string) => sheet.querySelector<T>(`[data-mask="${name}"]`)!;
  const surface = sheet.querySelector<HTMLElement>(".mask-surface")!;
  surface.style.setProperty("--mask-aspect", String(width / height));
  const guide = sheet.querySelector<HTMLCanvasElement>(".mask-guide")!;
  const paper = sheet.querySelector<HTMLCanvasElement>(".mask-paper")!;
  paper.setAttribute("aria-label", t("lp.grayMask"));
  paper.width = width; paper.height = height;
  const ref = renderNodesToCanvas(ctx.doc.layers, width, height);
  if (ref instanceof HTMLCanvasElement) {
    ref.className = guide.className; ref.setAttribute("aria-hidden", "true");
    guide.replaceWith(ref);
  } else if (ref) {
    guide.width = width; guide.height = height;
    guide.getContext("2d")!.drawImage(ref, 0, 0);
  }
  const pen = paper.getContext("2d", { alpha: false, willReadFrequently: true })!;
  const draft = new MaskDraft(pen);
  if (original) draft.show(original);
  else { pen.fillStyle = "white"; pen.fillRect(0, 0, width, height); }
  const gray = control<HTMLInputElement>("gray"), size = control<HTMLInputElement>("size");
  for (const input of [gray, size]) input.oninput = () => { input.nextElementSibling!.textContent = input.value; };
  control<HTMLInputElement>("guide").onchange = event => { paper.style.opacity = (event.target as HTMLInputElement).checked ? "0.55" : "1"; };
  const back = control<HTMLButtonElement>("back");
  const redo = control<HTMLButtonElement>("redo");
  const syncButtons = () => { back.disabled = !draft.canUndo; redo.disabled = !draft.canRedo; };
  const checkpoint = () => { draft.checkpoint(); syncButtons(); };
  const replay = (forward: boolean) => { draft.replay(forward); syncButtons(); };
  back.onclick = () => replay(false);
  redo.onclick = () => replay(true);
  const color = () => `rgb(${gray.value} ${gray.value} ${gray.value})`;
  control("fill").onclick = () => { if (stroke) return; checkpoint(); pen.fillStyle = color(); pen.fillRect(0, 0, width, height); };
  const fromSelection = control<HTMLButtonElement>("selection");
  fromSelection.disabled = !selection;
  fromSelection.onclick = () => {
    if (stroke || !selection || ctx.doc.selection !== selection || generation !== ctx.wp2.documentGeneration || ctx.doc.width !== width || ctx.doc.height !== height) return;
    checkpoint(); draft.show(selection.materializeMaskRegion(0, 0, width, height));
  };
  control("invert").onclick = () => {
    if (stroke) return;
    checkpoint(); pen.save(); pen.globalCompositeOperation = "difference";
    pen.fillStyle = "white"; pen.fillRect(0, 0, width, height); pen.restore();
  };
  let stroke: { id: number; x: number; y: number } | null = null;
  function draw(event: PointerEvent, start: boolean): void {
    if (start ? stroke !== null || event.button !== 0 : stroke?.id !== event.pointerId) return;
    const rect = paper.getBoundingClientRect();
    const x = (event.clientX - rect.left) * width / rect.width, y = (event.clientY - rect.top) * height / rect.height;
    if (start) { paper.setPointerCapture(event.pointerId); draft.begin(); syncButtons(); }
    draft.touch(stroke?.x ?? x, stroke?.y ?? y, x, y, size.valueAsNumber / 2);
    if (start) {
      pen.fillStyle = color(); pen.beginPath(); pen.arc(x, y, size.valueAsNumber / 2, 0, Math.PI * 2); pen.fill();
    } else if (stroke) {
      pen.strokeStyle = color(); pen.lineWidth = size.valueAsNumber; pen.lineCap = "round";
      pen.beginPath(); pen.moveTo(stroke.x, stroke.y); pen.lineTo(x, y); pen.stroke();
    }
    stroke = { id: event.pointerId, x, y };
  }
  paper.onpointerdown = event => draw(event, true);
  paper.onpointermove = event => draw(event, false);
  paper.onpointerup = event => {
    if (stroke?.id !== event.pointerId) return;
    draw(event, false); stroke = null; draft.end(); syncButtons();
  };
  paper.onpointercancel = paper.onlostpointercapture = event => {
    if (stroke?.id === event.pointerId) { stroke = null; draft.end(true); syncButtons(); }
  };
  sheet.onkeydown = event => {
    if (event.key === "Escape") return;
    event.stopPropagation();
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) {
      event.preventDefault(); replay(event.shiftKey || key === "y");
    }
  };
  document.body.append(sheet);
  const handle = openSheet(sheet, { focus: gray, onClose: () => sheet.remove() });
  const commit = (bytes: Uint8Array | null) => {
    if (generation !== ctx.wp2.documentGeneration || ctx.doc.width !== width || ctx.doc.height !== height || ctx.doc.findLayer(layer.id) !== layer || layer.mask !== original) {
      ctx.setStatus(t("mask.stale"), true); handle.close(); return;
    }
    const result = ctx.layers.setMask(layer.id, bytes);
    if (result.ok) ctx.afterDocChange(); else ctx.setStatus(result.msg || t("mask.stale"), true);
    handle.close();
  };
  control("cancel").onclick = () => handle.close();
  control<HTMLButtonElement>("remove").hidden = !original;
  control("remove").onclick = () => { if (!stroke) commit(null); };
  control("apply").onclick = () => {
    if (stroke) return;
    const bytes = draft.snapshot();
    if (original && bytes.every((value, index) => value === original[index])) handle.close(); else commit(bytes);
  };
}
