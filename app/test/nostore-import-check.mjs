// Regression from InkSoul M0: importing an exported .ora without a gallery
// must remain a dirty transient document, never call the gallery-only saver.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ensureZipLoaded } from "./zip-node.mjs";
import { installDomParserShim } from "./xml-shim.mjs";

export async function checkNoGalleryImport() {
  ensureZipLoaded();
  installDomParserShim();
  const { session } = await import("../src/session-state.ts");
  const { hasGallery } = await import("../src/gallery-capability.ts");
  const { intakeOraDoc } = await import("../src/import-image.ts");
  const { decodeOraToPainting } = await import("../src/backend/ora.ts");
  assert.equal(hasGallery(), false);
  const bytes = await readFile(new URL("./fixtures/inksoul/two-layer.ora", import.meta.url));
  const file = new File([bytes], "two-layer.ora", { type: "image/openraster" });
  const original = await decodeOraToPainting(file);
  await intakeOraDoc({ file });
  assert.equal(session.home?.kind, "transient", "unattached import must not acquire a gallery identity");
  assert.equal(session.dirty, true, "imported pixels must stay protected as unsaved edits");
  const exported = await decodeOraToPainting(await session.encodeCurrentOra());
  assert.deepEqual(exported.data, original.data, "all imported layer pixels and metadata survive re-export");
  assert.equal(session.home?.kind, "transient", "exporting a copy must not change the document home");
  assert.equal(session.dirty, true, "exporting a copy is not saving the original");
}
