// Native host behavior stays outside the drawing/document/undo protocols.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { deployment } from "./deployment.ts";
import { openChoiceSheet } from "./sheets.ts";
import { session } from "./session-state.ts";
import { t } from "./i18n/index.ts";
import { reportError } from "./error-badge.ts";
import { isLocked } from "./ui/interaction-lock.ts";
import { desktopKeyAction } from "./desktop-keys.ts";
import { anySheetOpen } from "./ui/sheet.ts";
import { withBusy } from "./fullscreen-busy.ts";

export async function initDesktopHost(isStrokeActive: () => boolean): Promise<void> {
  if (deployment() !== "desktop") return;
  const host = getCurrentWindow();
  let fullscreenBusy = false;
  window.addEventListener("keydown", e => {
    const action = desktopKeyAction(e);
    if (!action) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (action === "fullscreen" && !fullscreenBusy) {
      fullscreenBusy = true;
      void host.isFullscreen().then(value => host.setFullscreen(!value))
        .catch(error => reportError(error, "warning"))
        .finally(() => { fullscreenBusy = false; });
    }
  }, { capture: true });
  let closing = false;
  await host.onCloseRequested(async event => {
    event.preventDefault();
    if (closing || session.saving || session.loadingDoc || isLocked("busy") || anySheetOpen() || isStrokeActive()) return;
    closing = true;
    try {
      if (session.needsCloseConfirmation()) {
        const choice = await openChoiceSheet<"save" | "discard">(t("desktop.closeTitle"), t("desktop.closeMessage"), [
          { label: t("desktop.closeSave"), value: "save", primary: true },
          { label: t("desktop.closeDiscard"), value: "discard" },
        ]);
        if (!choice) return;
        if (choice === "save" && (!(await session.saveForDesktopClose()) || session.needsCloseConfirmation())) return;
      }
      await withBusy(t("desktop.closing"), () => session.finishDesktopClose(() => host.destroy()));
    } catch (error) {
      reportError(error, "warning");
    } finally { closing = false; }
  });
}
