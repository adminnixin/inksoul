import { invoke } from "@tauri-apps/api/core";
import type { AppContext } from "./app-context.ts";
import { type GenerateOptions, capabilities, decodeAIImage, imageCache, imageSizes, openAIProvider } from "./ai-images.ts";
import { createSelectionEditor } from "./ai-selection-controller.ts";
import { countViewLeaves } from "./backend/workpiece/painting-view.ts";
import { resampleBytes } from "./backend/algorithms/resample-bytes.ts";
import { currentPolicy } from "./deployment-policy.ts";
import { type Key, t } from "./i18n/index.ts";
import { session } from "./session-state.ts";
import { genAiEnabled, setMenuOpen } from "./settings-menu.ts";
import { allows } from "./ui/interaction-lock.ts";
import { closeSheet, openSheet, topSheet } from "./ui/sheet.ts";
import { mountSelectField } from "./ui/select-field.ts";

const errorKeys: Record<string, Key> = {
  "invalid-key": "ai.invalidKey", "missing-key": "ai.missingKey", "credential-store": "ai.vaultError",
  authentication: "ai.authError", access: "ai.accessError", quota: "ai.quota", "rate-limit": "ai.rateLimit",
  moderated: "ai.moderated", network: "ai.network", timeout: "ai.timeout", "invalid-image": "ai.badImage",
  "invalid-request": "ai.badRequest", busy: "ai.busy", cancelled: "ai.cancelled",
};
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function initAiPanel(ctx: AppContext): void {
  if (!currentPolicy().generativeAI) return;
  const sheet = byId("aiSheet");
  const prompt = byId<HTMLTextAreaElement>("aiPrompt");
  const keep = byId<HTMLInputElement>("aiKeep");
  byId("aiModel").textContent = capabilities.label;
  prompt.maxLength = capabilities.maxPrompt;
  let size: GenerateOptions["size"] = "1024x1024";
  let quality: GenerateOptions["quality"] = "low", moderation: GenerateOptions["moderation"] = "auto";
  const sizeBtn = byId<HTMLButtonElement>("aiSize"), qualityBtn = byId<HTMLButtonElement>("aiQuality");
  const moderationBtn = byId<HTMLButtonElement>("aiModeration");
  const sizeField = mountSelectField(sizeBtn, {
    items: () => imageSizes.map(value => ({ value, label: value.replace("x", " × ") })),
    value: () => size, onChange: v => { size = v as typeof size; if (editor.editing) editor.refresh(); }, band: "modal", ariaLabel: t("ai.size"),
  });
  mountSelectField(qualityBtn, {
    items: () => (capabilities.qualities as GenerateOptions["quality"][]).map(value => ({ value, label: t(`ai.${value}`) })),
    value: () => quality, onChange: v => { quality = v as typeof quality; editor.revokeConsent(); }, band: "modal", ariaLabel: t("ai.quality"),
  });
  mountSelectField(moderationBtn, {
    items: () => (capabilities.moderation as GenerateOptions["moderation"][]).map(value => ({ value, label: t(`ai.${value}`) })),
    value: () => moderation, onChange: v => { moderation = v as typeof moderation; editor.revokeConsent(); }, band: "modal", ariaLabel: t("ai.moderation"),
  });
  const key = byId<HTMLInputElement>("aiKey"), keyDetails = byId<HTMLDetailsElement>("aiCredentials");
  const saveKey = byId<HTMLButtonElement>("aiSaveKey"), forgetKey = byId<HTMLButtonElement>("aiForgetKey");
  const submit = byId<HTMLButtonElement>("aiGenerate"), cancel = byId<HTMLButtonElement>("aiCancel");
  const insert = byId<HTMLButtonElement>("aiInsert"), clear = byId<HTMLButtonElement>("aiClear");
  const status = byId("aiStatus");
  const provider = openAIProvider();
  let configured = false, working = false;
  let task: AbortController | null = null;
  let latest: Blob | null = null;
  let initialized = false;
  let sizingDocument = -1;
  const editor = createSelectionEditor(ctx, { render, show, size: () => size, block: insertionBlock, local: localAction });

  const targetArtwork = () => ({ generation: ctx.wp2.documentGeneration, home: session.home });

  function show(message: Key, extra?: Key) {
    const text = extra ? t(message) + " " + t(extra) : t(message);
    status.textContent = text;
    ctx.setStatus(text);
  }
  function render() {
    const busy = working || !!task;
    key.disabled = busy;
    saveKey.disabled = busy || !key.value.trim();
    forgetKey.hidden = !configured;
    forgetKey.disabled = busy;
    editor.render(busy);
    submit.textContent = t(editor.editing ? "ai.editSubmit" : "ai.generate");
    submit.disabled = busy || !configured || !prompt.value.trim() || (editor.editing && !editor.ready);
    cancel.hidden = !task;
    cancel.disabled = !!task?.signal.aborted;
    prompt.disabled = sizeBtn.disabled = qualityBtn.disabled = moderationBtn.disabled = busy;
    keep.disabled = busy || session.enc.encrypted;
    if (session.enc.encrypted) keep.checked = false;
    insert.disabled = clear.disabled = busy || !latest;
    byId("aiKeyState").textContent = t(configured ? "ai.keySaved" : "ai.missingKey");
  }

  function insertionBlock(): Key | null {
    if (!session.home || session.loadingDoc || session.saving || !allows("doc:mutate") ||
        ctx.isMidOperation() || ctx.wp2.tokenOpen || ctx.wp2.pendingFill.view() ||
        (topSheet() && topSheet() !== sheet)) return "ai.cannotInsert";
    return countViewLeaves(ctx.doc.layers) >= ctx.doc.maxLayers ? "ai.layerLimit" : null;
  }

  function insertPixels(target: ReturnType<typeof targetArtwork>, pixels: Awaited<ReturnType<typeof decodeAIImage>>): Key {
    const current = session.home;
    // A normal save refreshes the modification time and keeps the file grant.
    // Save As selects a new grant even when the canvas object survives.
    const sameFile = current?.kind === "file" && target.home?.kind === "file" && current.handle === target.home.handle;
    if (ctx.wp2.documentGeneration !== target.generation || !current || (current !== target.home && !sameFile)) return "ai.switched";
    const block = insertionBlock();
    if (block) return block;
    const scale = Math.min(1, ctx.doc.width / pixels.w, ctx.doc.height / pixels.h);
    const w = Math.max(1, Math.round(pixels.w * scale)), h = Math.max(1, Math.round(pixels.h * scale));
    const bytes = scale === 1 ? pixels.data : resampleBytes(pixels.data, pixels.w, pixels.h, w, h, "auto");
    const rect = { x: Math.floor((ctx.doc.width - w) / 2), y: Math.floor((ctx.doc.height - h) / 2), w, h };
    const added = ctx.layers.addLayer(t("ai.layerName"), { pixels: { bytes, rect } });
    if (!added.ok) return added.msg === "maxLayers" ? "ai.layerLimit" : "ai.cannotInsert";
    ctx.renderLayersPanel();
    ctx.board.invalidateAll();
    ctx.board.requestRender();
    return "ai.inserted";
  }

  async function generate() {
    if (task || working || !configured || !genAiEnabled() || !prompt.value.trim()) return;
    const block = insertionBlock();
    if (block) { show(block); return; }
    const target = targetArtwork();
    const edit = editor.editing ? editor.take() : null;
    if (editor.editing && !edit) return;
    const persist = !edit && keep.checked && !session.enc.encrypted;
    const controller = new AbortController();
    task = controller;
    render();
    show("ai.generating");
    try {
      const options = { prompt: prompt.value.trim(), size, quality, moderation, ...(edit && { edit: edit.preview.png }) };
      const image = await provider.generate(options, controller.signal);
      const pixels = await decodeAIImage(image, options.size);
      if (controller.signal.aborted || !genAiEnabled()) { show("ai.cancelled"); return; }
      // From this point the result is delivered. Commit and remember it before
      // yielding again, so a late click cannot cancel an already applied layer.
      if (!edit) latest = image;
      task = null;
      working = true;
      render();
      let outcome: Key;
      try { outcome = edit ? editor.receive(edit, image, pixels) : insertPixels(target, pixels); }
      catch { outcome = "ai.cannotInsert"; }
      show(outcome);
      if (persist) {
        try { await imageCache.save(image); } catch { show(outcome, "ai.cacheFailed"); }
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error);
      show(controller.signal.aborted ? "ai.cancelled" : errorKeys[code] ?? "ai.providerError");
    } finally { task = null; working = false; render(); }
  }

  async function localAction(action: () => Promise<void>, fallback: Key) {
    if (working || task) return;
    working = true; render();
    try { await action(); }
    catch (error) { show(errorKeys[error instanceof Error ? error.message : String(error)] ?? fallback); }
    finally { working = false; render(); }
  }

  byId("menuAiImage").addEventListener("click", () => {
    if (!genAiEnabled()) return;
    setMenuOpen(false);
    openSheet(sheet, { onClose: () => { key.value = ""; editor.close(); render(); } });
    render();
    if (working || task) return;
    if (sizingDocument !== ctx.wp2.documentGeneration) {
      sizingDocument = ctx.wp2.documentGeneration;
      size = ctx.doc.width > ctx.doc.height * 1.2 ? "1536x1024" : ctx.doc.height > ctx.doc.width * 1.2 ? "1024x1536" : "1024x1024";
      sizeField.refresh();
    }
    void localAction(async () => {
      if (!initialized) {
        try { latest ??= await imageCache.read(); initialized = true; } catch { show("ai.cacheFailed"); }
      }
      configured = await invoke<boolean>("ai_key_status");
      keyDetails.open = !configured;
    }, "ai.vaultError");
  });
  prompt.addEventListener("input", () => { editor.revokeConsent(); render(); });
  key.addEventListener("input", render);
  saveKey.onclick = () => void localAction(async () => {
    const secret = key.value.trim(); key.value = "";
    await invoke("ai_set_key", { key: secret });
    configured = true; keyDetails.open = false; status.textContent = "";
  }, "ai.vaultError");
  forgetKey.onclick = () => void localAction(async () => {
    await invoke("ai_forget_key");
    key.value = ""; configured = false; keyDetails.open = true; show("ai.keyRemoved");
  }, "ai.vaultError");
  submit.onclick = () => void generate();
  cancel.onclick = () => { task?.abort(); render(); };
  byId("aiClose").onclick = () => closeSheet(sheet);
  window.addEventListener("inksoul:ai-disabled", () => { task?.abort(); editor.reset(); closeSheet(sheet); });
  window.addEventListener("inksoul:ai-reset", () => {
    task?.abort(); editor.reset(); latest = null; configured = false; initialized = false; closeSheet(sheet);
  });
  insert.onclick = () => void localAction(async () => {
    if (!latest || !genAiEnabled()) return;
    const target = targetArtwork();
    const pixels = await decodeAIImage(latest);
    if (genAiEnabled()) show(insertPixels(target, pixels));
  }, "ai.badImage");
  clear.onclick = () => void localAction(async () => {
    await imageCache.clear(); latest = null; show("ai.cleared");
  }, "ai.clearFailed");
  render();
}
