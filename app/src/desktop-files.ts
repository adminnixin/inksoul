// Tauri file transport. Native picker grants are session-local capabilities;
// paths are display-only and are never sent back as read/write authority.
import { invoke } from "@tauri-apps/api/core";
import { lang, t, type Key } from "./i18n/index.ts";
import type { LocalFileHandle } from "./local-file-session.ts";
import { PROJECT_LIMIT } from "./project-size.ts";

export interface DesktopFileInfo {
  id: string; name: string; path: string; exists: boolean;
  readOnly: boolean; modifiedMs: number; revision: string;
}
export type FileInvoke = (command: string, args?: Record<string, unknown> | ArrayBuffer, options?: { headers: Record<string, string> }) => Promise<unknown>;
const nativeErrors = new Map<string, Key>([
  ["This preview supports project files up to 256 MiB", "file.native.limit"],
  ["Project size must be between 1 byte and 256 MiB", "file.native.size"],
  ["The project was moved or deleted. Use Save As to choose a new file.", "file.native.moved"],
  ["This file is read-only or unavailable for writing. Use Save As.", "file.native.readOnly"],
  ["The file changed outside InkSoul. Review the change or use Save As.", "file.native.conflict"],
  ["Unknown or expired file grant. Open the file again.", "file.native.grant"],
  ["Choose an .ora or encrypted .ora.zip project", "file.native.format"],
  ["The selected project no longer exists", "file.native.missing"],
  ["A file dialog is already open", "file.native.dialog"],
  ["The selected path is not a regular file", "file.native.regular"],
]);
const nativeInvoke: FileInvoke = (command, args, options) => invoke(command, args, options).catch(e => { const key = nativeErrors.get(String(e)); throw new Error(key ? t(key) : String(e)); });

export function createDesktopFileHandle(initial: DesktopFileInfo, call: FileInvoke = nativeInvoke): LocalFileHandle {
  let info = initial;
  let revision = info.revision;
  let firstRead = true;
  let observed: DesktopFileInfo | null = null;
  const status = async () => {
    info = await call("desktop_file_status", { id: info.id }) as DesktopFileInfo;
    return info;
  };
  return {
    kind: "file",
    desktop: true,
    get name() { return info.name; },
    get path() { return info.path; },
    get readOnly() { return info.readOnly; },
    async getFile() {
      const raw = await call("desktop_read_file", { id: info.id }) as ArrayBuffer;
      const packet = raw instanceof ArrayBuffer ? raw : new Uint8Array(raw).buffer;
      if (packet.byteLength < 4) throw new Error(t("file.native.response"));
      const length = new DataView(packet).getUint32(0, true);
      if (length > packet.byteLength - 4) throw new Error(t("file.native.header"));
      info = JSON.parse(new TextDecoder().decode(new Uint8Array(packet, 4, length))) as DesktopFileInfo;
      // Later reads (checkpoints/export) must not acknowledge outside changes.
      if (firstRead) { revision = info.revision; firstRead = false; }
      return new File([new Uint8Array(packet, 4 + length)], info.name, { lastModified: info.modifiedMs });
    },
    async getMtime() { return (await status()).modifiedMs; },
    async checkForChanges() { observed = await status(); return observed.revision !== revision; },
    acceptExternalChanges() {
      if (!observed?.exists) throw new Error(t("file.native.moved"));
      revision = observed.revision;
      observed = null;
    },
    async requestPermission() {
      return (await status()).readOnly ? "denied" : "granted";
    },
    async createWritable() {
      const expected = revision;
      let blob: Blob | null = null;
      let closed = false;
      return {
        async write(value) {
          if (closed) throw new Error(t("file.native.closed"));
          if (value.size > PROJECT_LIMIT) throw new Error(t("file.native.over"));
          if (!value.size) throw new Error(t("file.native.size"));
          blob = value;
        },
        async close() {
          if (closed || !blob) throw new Error(t("file.native.empty"));
          closed = true;
          info = await call("desktop_write_file", await blob.arrayBuffer(), { headers: {
            "x-inksoul-file": info.id, "x-inksoul-revision": expected,
          } }) as DesktopFileInfo;
          revision = info.revision;
          firstRead = false;
        },
      };
    },
  };
}

export async function pickDesktopFile(save: boolean, suggestedName?: string, encrypted = false): Promise<LocalFileHandle | null> {
  const info = await nativeInvoke("desktop_pick_file", { save, suggestedName: suggestedName ?? null, encrypted, locale: lang() }) as DesktopFileInfo | null;
  return info ? createDesktopFileHandle(info) : null;
}
