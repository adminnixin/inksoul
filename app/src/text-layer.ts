import type { AppContext } from "./app-context.ts";
import { renderNodesToCanvas } from "./backend/doc-render.ts";
import { countViewLeaves } from "./backend/workpiece/painting-view.ts";
import { t, type Key } from "./i18n/index.ts";
import { session } from "./session-state.ts";
import { captionBounds, captionPixels, drawCaption, type Caption } from "./text-raster.ts";
import { normalizeHex } from "./ui/color-model.ts";
import { allows } from "./ui/interaction-lock.ts";
import { openSheet, topSheet } from "./ui/sheet.ts";

export function openTextLayer(ctx: AppContext): void {
  const { doc, wp2 } = ctx;
  const busy = () => document.body.dataset.mode === "gallery" || session.loadingDoc || session.saving || !allows("doc:mutate") ||
    ctx.isMidOperation() || wp2.tokenOpen || !!wp2.pendingFill.view() || ctx.input.lasso.state() !== "idle";
  if (topSheet()) return;
  if (busy()) { ctx.setStatus(t("caption.busy")); return; }
  if (countViewLeaves(doc.layers) >= doc.maxLayers) { ctx.setStatus(t("lp.st.maxLayers", { n: doc.maxLayers })); return; }

  let { width, height } = doc;
  let generation = wp2.documentGeneration, version = wp2.stateVersion, home = session.home;
  const returnFocus = document.activeElement as HTMLElement | null;
  const sheet = document.createElement("section");
  sheet.className = "sheet caption-sheet";
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "caption-title");
  const option = (name: string, value: string, label: Key, checked = false) =>
    `<label><input type="radio" name="${name}" value="${value}"${checked ? " checked" : ""}><span>${t(label)}</span></label>`;
  sheet.innerHTML = `<h3 id="caption-title">${t("caption.title")}</h3>
    <form><div class="caption-layout">
      <figure><div class="caption-frame"><div class="caption-paper">
        <canvas class="caption-guide" aria-hidden="true"></canvas><canvas class="caption-ink"></canvas><i class="caption-anchor" aria-hidden="true"></i>
      </div></div><figcaption>${t("caption.place")}</figcaption></figure>
      <div class="caption-fields">
        <label class="caption-field">${t("caption.content")}<textarea name="text" rows="3" dir="auto"></textarea></label>
        <fieldset class="caption-switch"><legend>${t("caption.face")}</legend>
          ${option("face", "sans", "caption.sans", true)}${option("face", "serif", "caption.serif")}</fieldset>
        <div class="caption-row"><label class="caption-field">${t("caption.size")}<input name="size" type="number" required min="1" max="1024" step="1"></label>
          <label class="caption-field">${t("caption.color")}<input name="color" type="color"></label>
          <label class="caption-weight"><input name="bold" type="checkbox">${t("caption.bold")}</label></div>
        <fieldset class="caption-switch"><legend>${t("caption.align")}</legend>
          ${option("align", "left", "caption.left", true)}${option("align", "center", "caption.center")}${option("align", "right", "caption.right")}</fieldset>
        <div class="caption-row"><label class="caption-field">X (px)<input name="x" type="number" required min="0" step="1"></label>
          <label class="caption-field">Y (px)<input name="y" type="number" required min="0" step="1"></label></div>
      </div></div>
      <p class="caption-notice" role="status"></p>
      <footer><span>${t("caption.rasterHint")}</span><button type="button" class="caption-cancel">${t("common.cancel")}</button>
        <button type="submit" data-op="content">${t("caption.insert")}</button></footer>
    </form>`;
  const form = sheet.querySelector("form")!;
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const text = form.elements.namedItem("text") as HTMLTextAreaElement;
  const x = input("x"), y = input("y"), size = input("size"), color = input("color");
  const bold = input("bold"), face = form.elements.namedItem("face") as RadioNodeList, align = form.elements.namedItem("align") as RadioNodeList;
  const margin = (side: number) => Math.floor(side / 16);
  x.valueAsNumber = margin(width); y.valueAsNumber = margin(height);
  size.valueAsNumber = Math.max(1, Math.min(96, Math.round(Math.min(width, height) / 20)));
  color.value = normalizeHex(ctx.state.color) ?? "#1b1b1b";
  const paper = sheet.querySelector<HTMLElement>(".caption-paper")!;
  const guide = sheet.querySelector<HTMLCanvasElement>(".caption-guide")!;
  const ink = sheet.querySelector<HTMLCanvasElement>(".caption-ink")!;
  ink.setAttribute("aria-label", t("caption.place"));
  // Match the raster layer’s software surface, including rounding on antialiased edges.
  const pen = ink.getContext("2d", { willReadFrequently: true })!;
  const anchor = sheet.querySelector<HTMLElement>(".caption-anchor")!;
  const submit = sheet.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const cancel = sheet.querySelector<HTMLButtonElement>(".caption-cancel")!;
  const notice = sheet.querySelector<HTMLElement>(".caption-notice")!;

  // Keep the typed draft if another document is opened or the painting changes under the sheet.
  function loadArtwork(): boolean {
    const reference = renderNodesToCanvas(doc.layers, doc.width, doc.height);
    if (!reference) return false;
    width = doc.width; height = doc.height;
    generation = wp2.documentGeneration; version = wp2.stateVersion; home = session.home;
    x.max = String(width); y.max = String(height);
    if (x.valueAsNumber > width) x.valueAsNumber = width;
    if (y.valueAsNumber > height) y.valueAsNumber = height;
    const ratio = Math.min(1, 1024 / Math.max(width, height));
    guide.width = ink.width = Math.max(1, Math.round(ratio * width));
    guide.height = ink.height = Math.max(1, Math.round(ratio * height));
    guide.getContext("2d")!.drawImage(reference, 0, 0, guide.width, guide.height);
    paper.classList.toggle("checkered", ctx.state.checkerboard);
    paper.style.setProperty("--caption-aspect", String(width / height));
    return true;
  }
  function draft(): Caption | null {
    if (![x, y, size].every(field => field.validity.valid)) return null;
    return { text: text.value, x: x.valueAsNumber, y: y.valueAsNumber, size: size.valueAsNumber,
      color: color.value, bold: bold.checked, face: face.value as Caption["face"], align: align.value as Caption["align"] };
  }
  function refresh(): void {
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, ink.width, ink.height);
    const caption = draft();
    const bounds = caption && captionBounds(pen, caption, width, height);
    anchor.hidden = !caption;
    if (caption) {
      anchor.style.left = `${100 * caption.x / width}%`;
      anchor.style.top = `${100 * caption.y / height}%`;
      if (bounds) {
        pen.setTransform(ink.width / width, 0, 0, ink.height / height, 0, 0);
        drawCaption(pen, caption);
      }
    }
    submit.disabled = !bounds;
    notice.textContent = !caption ? t("caption.invalid", { width, height }) : !bounds && text.value.trim() ? t("caption.outside") : "";
  }
  form.oninput = refresh;
  let pointer: number | null = null;
  function position(event: PointerEvent): void {
    const box = ink.getBoundingClientRect();
    x.valueAsNumber = Math.max(0, Math.min(width, Math.round((event.clientX - box.left) * width / box.width)));
    y.valueAsNumber = Math.max(0, Math.min(height, Math.round((event.clientY - box.top) * height / box.height)));
    refresh();
  }
  ink.onpointerdown = event => {
    if (event.button !== 0 || pointer !== null) return;
    event.preventDefault(); pointer = event.pointerId; ink.setPointerCapture(pointer); position(event);
  };
  ink.onpointermove = event => { if (pointer === event.pointerId) position(event); };
  ink.onpointerup = event => { if (pointer === event.pointerId) { position(event); pointer = null; } };
  ink.onlostpointercapture = () => { pointer = null; };
  sheet.onkeydown = event => {
    event.stopPropagation();
    if (event.key !== "Tab") return;
    const last = submit.disabled ? cancel : submit;
    if (event.shiftKey && document.activeElement === text) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); text.focus(); }
  };
  if (!loadArtwork()) { ctx.setStatus(t("caption.noPreview"), true); return; }
  document.body.append(sheet);
  const handle = openSheet(sheet, {focus: text, onClose: () => {
    sheet.remove();
    if (returnFocus?.getClientRects().length) returnFocus.focus({preventScroll: true});
    else if (returnFocus?.id === "layerAddTextBtn") document.getElementById("layerAddBtn")?.focus({preventScroll: true});
  }});
  cancel.onclick = () => handle.close();
  form.onsubmit = event => {
    event.preventDefault();
    if (topSheet() !== sheet || busy()) { notice.textContent = t("caption.busy"); return; }
    const current = session.home;
    const sameFile = home?.kind === "file" && current?.kind === "file" && current.handle === home.handle;
    if (wp2.documentGeneration !== generation || wp2.stateVersion !== version || (current !== home && !sameFile)) {
      if (loadArtwork()) { refresh(); notice.textContent = t("caption.stale"); }
      else notice.textContent = t("caption.noPreview");
      return;
    }
    const caption = draft();
    if (!caption) return;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    const rect = captionBounds(pen, caption, width, height);
    const pixels = rect && captionPixels(caption, rect);
    if (!pixels) { submit.disabled = true; notice.textContent = t("caption.outside"); return; }
    const titleLine = caption.text.replace(/[\u0000-\u0009\u000b-\u001f\u007f\ud800-\udfff\ufffe\uffff]/gu, " ").split("\n").find(line => line.trim());
    const name = titleLine ? Array.from(titleLine.trim()).slice(0, 48).join("") : t("caption.title");
    const added = ctx.layers.addLayer(name, { atTop: true, pixels });
    if (!added.ok) {
      notice.textContent = added.msg === "maxLayers" ? t("lp.st.maxLayers", { n: doc.maxLayers }) : t("caption.busy");
      return;
    }
    ctx.afterDocChange(); handle.close();
  };
  refresh();
}
