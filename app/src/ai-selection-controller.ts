// Local-only selection preparation and candidate handling. This module never invokes HTTP.
import type { AppContext } from "./app-context.ts";
import { capabilities, decodeAIImage, type ImageSize } from "./ai-images.ts";
import { prepareEdit, placeEdit, type EditMapping, type EditPreview } from "./ai-selection.ts";
import { renderNodesToBytes } from "./backend/doc-render.ts";
import { type Key, t } from "./i18n/index.ts";
import { session } from "./session-state.ts";
import { openConfirmSheet } from "./sheets.ts";
import { genAiEnabled } from "./settings-menu.ts";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
function target(ctx: AppContext) {
  return {
    generation: ctx.wp2.documentGeneration, home: session.home, activeId: ctx.doc.activeId,
    revision: ctx.wp2.commitVersion, encrypted: session.enc.encrypted,
    selection: ctx.doc.selection ? new WeakRef(ctx.doc.selection) : null,
    width: ctx.doc.width, height: ctx.doc.height,
  };
}
type Target = ReturnType<typeof target>;
export type EditJob = { target: Target; preview: EditPreview };
type Candidate = { target: Target; mapping: EditMapping; image: Blob };
interface Bindings {
  show: (message: Key) => void;
  render: () => void;
  size: () => ImageSize;
  block: () => Key | null;
  local: (action: () => Promise<void>, fallback: Key) => Promise<void>;
}

export function createSelectionEditor(ctx: AppContext, ui: Bindings) {
  const text = el<HTMLButtonElement>("aiTextMode"), edit = el<HTMLButtonElement>("aiEditMode");
  const accept = el<HTMLButtonElement>("aiAccept"), discard = el<HTMLButtonElement>("aiDiscard");
  const surroundings = el<HTMLInputElement>("aiContext"), consent = el<HTMLInputElement>("aiConsent");
  const source = el<HTMLImageElement>("aiSource"), mask = el<HTMLImageElement>("aiMask");
  const result = el<HTMLImageElement>("aiCandidateImage");
  let editing = false, epoch = 0;
  let prepared: EditJob | null = null, pending: Candidate | null = null;
  let candidateUrl: string | null = null;
  edit.hidden = !capabilities.selectionEdit;

  function sameCanvas(mark: Target) {
    const home = session.home;
    return ctx.wp2.documentGeneration === mark.generation && session.enc.encrypted === mark.encrypted &&
      (home === mark.home || (home?.kind === "file" && mark.home?.kind === "file" && home.handle === mark.home.handle));
  }
  function unchanged(mark: Target) {
    return sameCanvas(mark) && mark.activeId === ctx.doc.activeId && mark.revision === ctx.wp2.commitVersion &&
      mark.width === ctx.doc.width && mark.height === ctx.doc.height &&
      (mark.selection ? mark.selection.deref() === ctx.doc.selection : !ctx.doc.selection);
  }
  function clearPreview() {
    epoch++; prepared = null; consent.checked = false;
    source.removeAttribute("src"); mask.removeAttribute("src");
    el("aiPair").hidden = true; el("aiCropInfo").textContent = "";
  }
  function clearCandidate() {
    pending = null;
    if (candidateUrl) URL.revokeObjectURL(candidateUrl);
    candidateUrl = null; result.removeAttribute("src"); el("aiCandidate").hidden = true;
  }
  function refresh() {
    clearPreview();
    if (!editing) { ui.render(); return; }
    if (pending) { ui.show("ai.editNew"); ui.render(); return; }
    if (!ctx.doc.selection) { ui.show("ai.editChoose"); ui.render(); return; }
    const blocked = ui.block();
    if (blocked) { ui.show(blocked); ui.render(); return; }
    const request = epoch;
    void ui.local(async () => {
      const mark = target(ctx), selection = ctx.doc.selection;
      if (!selection) return;
      ui.show("ai.editPreview");
      // Let the panel paint before starting a possibly expensive composite readback.
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      if (epoch !== request || !unchanged(mark)) return;
      const rgba = renderNodesToBytes(ctx.doc.layers, mark.width, mark.height);
      if (!rgba) throw new Error("invalid-image");
      const preview = await prepareEdit(rgba, selection, ui.size(), surroundings.checked);
      if (epoch !== request || !unchanged(mark) || selection !== ctx.doc.selection) return;
      source.src = "data:image/png;base64," + preview.png.image;
      mask.src = "data:image/png;base64," + preview.png.mask;
      await Promise.all([source.decode(), mask.decode()]);
      if (epoch !== request || !unchanged(mark)) return;
      prepared = { target: mark, preview };
      el("aiCropInfo").textContent = t("ai.editBox", preview.mapping.crop);
      el("aiPair").hidden = false;
      el("aiStatus").textContent = "";
      ctx.setStatus("");
    }, "ai.badImage");
  }
  function apply(candidate: Candidate, pixels: Awaited<ReturnType<typeof decodeAIImage>>): Key {
    const blocked = ui.block();
    if (blocked) return blocked;
    if (candidate.target.width !== ctx.doc.width || candidate.target.height !== ctx.doc.height) return "ai.cannotInsert";
    const added = ctx.layers.addLayer(t("ai.editLayer"), {
      atTop: true, pixels: placeEdit(pixels, candidate.mapping),
    });
    if (!added.ok) return added.msg === "maxLayers" ? "ai.layerLimit" : "ai.cannotInsert";
    ctx.renderLayersPanel(); ctx.board.invalidateAll(); ctx.board.requestRender();
    clearCandidate(); editing = false;
    return "ai.editInserted";
  }
  function receive(job: EditJob, image: Blob, pixels: Awaited<ReturnType<typeof decodeAIImage>>): Key {
    clearPreview();
    if (job.target.encrypted && !sameCanvas(job.target)) return "ai.editClosed";
    clearCandidate();
    const candidate = { target: job.target, mapping: job.preview.mapping, image };
    pending = candidate;
    candidateUrl = URL.createObjectURL(image); result.src = candidateUrl;
    if (!unchanged(job.target)) return "ai.editPending";
    return apply(candidate, pixels);
  }
  function render(busy: boolean) {
    if (pending?.target.encrypted && !sameCanvas(pending.target)) clearCandidate();
    text.disabled = edit.disabled = surroundings.disabled = consent.disabled = busy;
    text.setAttribute("aria-pressed", String(!editing)); edit.setAttribute("aria-pressed", String(editing));
    el("aiEditBox").hidden = !editing || !!pending;
    el("aiRecent").hidden = el("aiKeepRow").hidden = el("aiDisclosure").hidden = editing;
    el("aiConsentRow").hidden = !editing || !prepared;
    el("aiConsentText").textContent = t(session.enc.encrypted ? "ai.encryptedConsent" : "ai.editConsent");
    el("aiCandidate").hidden = !pending;
    discard.disabled = busy;
    if (pending) {
      const {width:w, height:h} = pending.target;
      const matches = ctx.doc.width === w && ctx.doc.height === h;
      accept.disabled = busy || !matches;
      el("aiCandidateInfo").textContent = !matches ? t("ai.editSize",{w,h}) :
        !sameCanvas(pending.target) ? t("ai.editOther") : t("ai.editBox", pending.mapping.crop);
    }
  }
  text.onclick = () => { editing = false; surroundings.checked = false; clearPreview(); el("aiStatus").textContent = ""; ui.render(); };
  edit.onclick = () => { editing = true; refresh(); };
  surroundings.onchange = refresh;
  consent.onchange = ui.render;
  discard.onclick = () => { clearCandidate(); el("aiStatus").textContent = ""; refresh(); };
  accept.onclick = () => void ui.local(async () => {
    const candidate = pending;
    if (!candidate || !genAiEnabled()) return;
    const mark = target(ctx);
    if (!sameCanvas(candidate.target)) {
      if (candidate.target.encrypted) { clearCandidate(); ui.show("ai.editClosed"); return; }
      if (!await openConfirmSheet(t("ai.accept"), t("ai.editOther"))) return;
    }
    const pixels = await decodeAIImage(candidate.image, candidate.mapping.size);
    if (!unchanged(mark) || pending !== candidate || !genAiEnabled()) { ui.show("ai.editPending"); return; }
    ui.show(apply(candidate, pixels));
    if (!pending) editing = false;
  }, "ai.badImage");
  function revokeConsent() {
    if (!consent.checked) return;
    consent.checked = false;
    ui.render();
  }
  function close() {
    clearPreview(); surroundings.checked = false; editing = false;
  }
  function reset() { close(); clearCandidate(); }
  window.addEventListener("wp:applyEditorState", () => {
    close();
    if (pending?.target.encrypted) clearCandidate();
    ui.render();
  });
  return {
    render, refresh, receive, close, reset, revokeConsent,
    get editing() { return editing; },
    get ready() { return !!prepared && consent.checked && !pending; },
    take(): EditJob | null {
      const job = prepared;
      if (!job || !consent.checked || pending) return null;
      if (!unchanged(job.target) || job.preview.mapping.size !== ui.size()) {
        refresh(); ui.show("ai.editRefresh"); return null;
      }
      consent.checked = false;
      return job;
    },
  };
}
