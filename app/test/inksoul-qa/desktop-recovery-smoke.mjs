// Exercises the installed WebView2 runtime, real Windows close/file dialogs
// and forced process termination. All artwork and profiles are disposable.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { APP_NS, INKSOUL_VERSION } from "../../src/config.ts";
import { ensureZipLoaded } from "../zip-node.mjs";
import { installDomParserShim } from "../xml-shim.mjs";

const root = resolve(import.meta.dirname, "../..");
const out = resolve(process.env.QA_OUT || resolve(root, "../artifacts/m1-4/recovery"));
const executable = resolve(process.env.INKSOUL_EXE || resolve(root, "src-tauri/target/release/inksoul.exe"));
await mkdir(out, { recursive: true });
const profiles = resolve(root, "../.cache/desktop-qa");
await mkdir(profiles, { recursive: true });
const profile = await mkdtemp(resolve(profiles, "recovery-"));
const source = resolve(out, "恢复前.ora");
const moved = resolve(out, "已移动.ora");
const recovered = resolve(out, "失败后救回.ora");
const encrypted = resolve(out, "加密原稿.ora.zip");
const encryptedCopy = resolve(out, "加密恢复.ora.zip");
const fixture = resolve(root, "test/fixtures/inksoul/two-layer.ora");
const dbName = `${APP_NS}.crash`;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const report = { executable, version: INKSOUL_VERSION, sha256: hash(await readFile(executable)), profile, checks: [], errors: [], screenshots: [] };
let proc, browser, page;

function pass(name, evidence = {}) {
  report.checks.push({ name, ...evidence });
  console.log("PASS", name);
}

function native(script, ...args) {
  return execFileSync("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resolve(import.meta.dirname, script),
    "-AppProcessId", String(proc.pid), "-ExecutablePath", executable, ...args,
  ], { windowsHide: true, timeout: 20000, encoding: "utf8" });
}

const dialog = (action, path) => native("native-file-dialog.ps1", "-Action", action, ...(path ? ["-FilePath", path] : []));
const notice = () => page.locator('[data-notice-id="crash-recover"]');
const recoverButton = () => notice().getByRole("button", { name: /^(恢复|Recover|復元)$/ });
const discardSnapshot = () => notice().getByRole("button", { name: /^(丢弃|Discard|破棄)$/ });
const saveQuit = () => page.locator("#genericSheetChoices").getByRole("button", { name: /保存并退出|Save and quit|保存して終了/ });
const discardQuit = () => page.locator("#genericSheetChoices").getByRole("button", { name: /丢弃并退出|Discard and quit|破棄して終了/ });
const cancel = () => page.locator("#genericSheetCancel");
const unlock = () => page.getByRole("button", { name: /^(Keep editing|接着改|編集を続ける)$/ }).click();
const closeRequest = () => native("desktop-window.ps1", "-Action", "close");
const idle = () => page.waitForFunction(() => !window.__wpProbe.session.saving);

async function launch() {
  const socket = createServer();
  await new Promise(done => socket.listen(0, "127.0.0.1", done));
  const { port } = socket.address();
  await new Promise(done => socket.close(done));
  proc = spawn(executable, [], {
    cwd: dirname(executable), windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  });
  proc.stderr.on("data", data => process.stderr.write(data));
  const endpoint = `http://127.0.0.1:${port}`;
  for (let attempt = 0; ; attempt++) {
    if (proc.exitCode !== null || attempt >= 100) throw new Error("WebView2 did not start");
    if (await fetch(`${endpoint}/json/version`).then(response => response.ok).catch(() => false)) break;
    await delay(250);
  }
  browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  page = context.pages()[0] || await context.waitForEvent("page");
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => report.errors.push(error.message));
  await page.waitForFunction(version =>
    window.__wpProbe?.session.home?.kind === "transient" && document.getElementById("versionLabel")?.textContent.includes(version), INKSOUL_VERSION);
}

async function exited() {
  const end = Date.now() + 10000;
  while (proc.exitCode === null && proc.signalCode === null && Date.now() < end) await delay(100);
  assert(proc.exitCode !== null || proc.signalCode !== null, "Windows process stayed alive");
  await browser.close().catch(() => {});
  browser = null;
}

async function killAndRelaunch() {
  execFileSync("taskkill.exe", ["/PID", String(proc.pid), "/T", "/F"], { windowsHide: true, timeout: 10000 });
  await exited();
  await launch();
}

async function shot(name, locator = page) {
  await locator.screenshot({ path: resolve(out, name), animations: "disabled" });
  report.screenshots.push(name);
}

ensureZipLoaded();
installDomParserShim();
const { decodeOraToPainting } = await import("../../src/backend/ora.ts");
const decode = async bytes => (await decodeOraToPainting(new Blob([bytes]))).data;
const snapshot = async () => decode(Uint8Array.from(await page.evaluate(async () =>
  Array.from(new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer())))));
const state = () => page.evaluate(() => {
  const s = window.__wpProbe.session;
  return { kind: s.home?.kind, file: s.home?.fileName, dirty: s.dirty, encrypted: s.enc.encrypted };
});
async function records(withBytes = false) {
  return page.evaluate(async ({ dbName, withBytes }) => {
    const db = await new Promise((done, fail) => {
      const request = indexedDB.open(dbName);
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    try {
      const rows = await new Promise((done, fail) => {
        const request = db.transaction("records").objectStore("records").getAll();
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      return await Promise.all(rows.map(async ({ bytes, ...meta }) => ({
        ...meta, length: bytes.size,
        ...(withBytes ? {
          bytes: Array.from(new Uint8Array(await bytes.arrayBuffer())),
          encrypted: await window.__wpProbe.isEncryptedBlob(bytes),
        } : {}),
      })));
    } finally { db.close(); }
  }, { dbName, withBytes });
}

async function waitForRecord(predicate = () => true) {
  const end = Date.now() + 18000;
  do {
    const record = (await records()).find(predicate);
    if (record) return record;
    await delay(200);
  } while (Date.now() < end);
  throw new Error("Recovery transaction did not commit");
}

async function draw(offset = 0) {
  const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.mouse.move(width * .43, height * .40 + offset);
  await page.mouse.down();
  await page.mouse.move(width * .58, height * .53 + offset, { steps: 17 });
  await page.mouse.up();
  await page.mouse.move(24, 78);
  await page.waitForFunction(() => window.__wpProbe.session.dirty);
}

async function openFile(path) {
  await page.keyboard.press("Control+o");
  dialog("choose", path);
}

async function enterPassword(password) {
  const input = page.locator('#genericSheet[data-open] #genericSheetInput[type="password"]');
  await input.fill(password);
  assert.equal(await input.inputValue(), password);
  await input.press("Enter");
}

try {
  await launch();
  await page.locator("#oraFileInput").setInputFiles(fixture);
  await page.waitForFunction(() => window.__wpProbe.session.dirty);
  const initial = await snapshot();
  await draw();
  const original = await snapshot();
  assert.notDeepEqual(original, initial);
  const first = await waitForRecord();
  assert.equal(first.homeKind, "transient");
  assert.deepEqual(await decode(Uint8Array.from((await records(true))[0].bytes)), original);
  pass("automatic idle snapshot stores exact layered pixels and IDs", { length: first.length });

  // Simulate a quota failure at the IndexedDB write boundary, without filling
  // the host drive or touching any profile outside this test.
  await page.evaluate(dbName => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.transaction.db.name === dbName) throw new DOMException("Injected recovery quota failure", "QuotaExceededError");
      return put.apply(this, args);
    };
  }, dbName);
  await draw(17);
  await page.getByText(/自动恢复快照写入失败|recovery snapshot could not be written|復旧用スナップショットを書き込めませんでした/).first().waitFor();
  assert.notDeepEqual(await snapshot(), original);
  assert.deepEqual(await decode(Uint8Array.from((await records(true))[0].bytes)), original);
  pass("a simulated quota error leaves the prior committed snapshot and newer live edits available");

  await killAndRelaunch();
  await recoverButton().waitFor();
  await shot("startup-recovery.png", notice());
  // A real unsaved canvas blocks replacement. Cancellation must leave both pieces intact.
  await draw(10);
  const current = await snapshot();
  await recoverButton().click();
  await cancel().click();
  await recoverButton().waitFor();
  assert.deepEqual(await snapshot(), current);
  assert((await records()).some(row => row.tag === first.tag));
  const discardCurrent = page.locator("#genericSheetChoices").getByRole("button", { name: /丢弃修改|Discard changes|変更を破棄/ });
  await recoverButton().click();
  await discardCurrent.click();
  await notice().waitFor({ state: "hidden" });
  await page.waitForFunction(() => window.__wpProbe.session.dirty);
  assert.deepEqual(await snapshot(), original);
  assert.deepEqual(await state(), { kind: "transient", file: undefined, dirty: true, encrypted: false });
  pass("forced termination restores exact content as a dirty copy and cancellation preserves both works");

  const liveClaims = await page.evaluate(async name => (await navigator.locks.query()).held.some(lock => lock.name === name), `${dbName}:${first.tag}`);
  assert(liveClaims);
  assert.equal((await records()).find(row => row.tag === first.tag)?.length, first.length);
  await killAndRelaunch();
  await recoverButton().click();
  await page.waitForFunction(() => window.__wpProbe.session.dirty);
  assert.deepEqual(await snapshot(), original);
  pass("a second forced termination immediately after recovery retains the same snapshot");

  closeRequest();
  await saveQuit().waitFor();
  await shot("quit-options.png");
  await cancel().click();
  assert.deepEqual(await snapshot(), original);
  closeRequest();
  await saveQuit().click();
  dialog("cancel");
  await idle();
  assert.equal(proc.exitCode, null);
  assert((await state()).dirty);
  assert((await records()).some(row => row.tag === first.tag));
  pass("both Quit Cancel and the native Save dialog's Cancel retain the live document");

  closeRequest();
  await saveQuit().click();
  dialog("choose", source);
  await exited();
  const sourceBytes = await readFile(source);
  assert.deepEqual(await decode(sourceBytes), original);
  await launch();
  assert.deepEqual(await records(), []);
  pass("Save and quit writes a first file before exit and clears the recovery record", { fileSha256: hash(sourceBytes) });

  await openFile(source);
  await unlock();
  await draw(42);
  const edits = await snapshot();
  assert.notDeepEqual(edits, original);
  await rename(source, moved);
  closeRequest();
  await saveQuit().click();
  await page.locator("#genericSheetConfirm").click(); // acknowledge the moved target's revision conflict
  await idle();
  assert.equal(proc.exitCode, null);
  assert((await state()).dirty);
  assert.deepEqual(await snapshot(), edits);
  await assert.rejects(readFile(source), { code: "ENOENT" });
  assert.equal(hash(await readFile(moved)), hash(sourceBytes));
  await waitForRecord(row => row.homeKind === "file");
  pass("a real moved-target write failure leaves the window and original file intact and persists a recovery copy");

  await killAndRelaunch();
  await recoverButton().click();
  await page.waitForFunction(() => window.__wpProbe.session.dirty);
  assert.deepEqual(await snapshot(), edits);
  assert.equal((await state()).kind, "transient");
  await page.keyboard.press("Control+s");
  dialog("choose", recovered);
  await page.waitForFunction(name => window.__wpProbe.session.home?.fileName === name && !window.__wpProbe.session.saving, basename(recovered));
  assert.deepEqual(await decode(await readFile(recovered)), edits);
  assert.deepEqual(await records(), []);
  pass("save failure followed by a process kill recovers as Save As without reusing a file grant");

  await draw(-19);
  const beforeDiscard = await snapshot();
  assert.notDeepEqual(beforeDiscard, edits);
  await waitForRecord();
  closeRequest();
  await discardQuit().click();
  await exited();
  await launch();
  assert.deepEqual(await records(), []);
  assert.deepEqual(await decode(await readFile(recovered)), edits);
  pass("Discard and quit removes its snapshot without writing canvas edits to the file");

  await openFile(recovered);
  await unlock();
  await draw(-28);
  const inPlace = await snapshot();
  assert.notDeepEqual(inPlace, edits);
  closeRequest();
  await saveQuit().click();
  await exited();
  assert.deepEqual(await decode(await readFile(recovered)), inPlace);
  await launch();
  assert.deepEqual(await records(), []);
  pass("Save and quit commits an existing file in place before Windows exits");

  // Create an actual password-protected project from the native File menu.
  await openFile(recovered);
  await unlock();
  await page.locator("#menuButton").click();
  await page.locator('[data-menu-tab="file"]').click();
  await page.locator("#menuEncrypt").click();
  const password = "QA-English-4727-only";
  await enterPassword(password);
  await enterPassword(password);
  dialog("choose", encrypted);
  await page.waitForFunction(name => window.__wpProbe.session.home?.fileName === name && window.__wpProbe.session.enc.encrypted, basename(encrypted));
  await draw(21);
  const secretPaint = await snapshot();
  const secret = await waitForRecord();
  const [stored] = await records(true);
  assert.equal(stored.tag, secret.tag);
  assert(stored.encrypted);
  await assert.rejects(decode(Uint8Array.from(stored.bytes)));
  await killAndRelaunch();
  await recoverButton().click();
  await cancel().click();
  await recoverButton().waitFor();
  assert.equal((await records())[0].tag, secret.tag);
  await recoverButton().click();
  await enterPassword("incorrect-test-password");
  await page.locator("#genericSheet[data-open] #genericSheetMessage").filter({ hasText: /密码不对|Wrong password|パスワードが違/ }).waitFor();
  await enterPassword(password);
  await page.waitForFunction(() => window.__wpProbe.session.dirty && window.__wpProbe.session.enc.encrypted);
  assert.deepEqual(await snapshot(), secretPaint);
  closeRequest();
  await saveQuit().click();
  dialog("choose", encryptedCopy);
  await exited();
  await launch();
  assert.deepEqual(await records(), []);
  await openFile(encryptedCopy);
  await enterPassword(password);
  await page.waitForFunction(name => window.__wpProbe.session.home?.fileName === name && window.__wpProbe.session.enc.encrypted, basename(encryptedCopy));
  assert.deepEqual(await snapshot(), secretPaint);
  pass("encrypted recovery requires the correct password, preserves ciphertext after cancel and saves an encrypted copy");

  // Inject one invalid cache record only. Startup and restore must leave it
  // available for explicit discard even when it fails to decode.
  await page.evaluate(async dbName => {
    const request = indexedDB.open(dbName);
    const db = await new Promise((done, fail) => { request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error); });
    const tx = db.transaction("records", "readwrite", { durability: "strict" });
    const tag = "qa-invalid-snapshot";
    tx.objectStore("records").put({ tag, state: "crash", name: "QA invalid", at: Date.now(), homeKind: "transient", bytes: new Blob(["invalid"]) }, tag);
    await new Promise((done, fail) => { tx.oncomplete = done; tx.onabort = () => fail(tx.error); });
    db.close();
  }, dbName);
  closeRequest();
  await exited();
  await launch();
  const blank = await snapshot();
  await recoverButton().click();
  await recoverButton().waitFor();
  assert.deepEqual(await snapshot(), blank);
  assert.equal((await records())[0].tag, "qa-invalid-snapshot");
  await notice().locator(".dismiss").click();
  closeRequest();
  await exited();
  await launch();
  await discardSnapshot().click();
  await notice().waitFor({ state: "hidden" });
  // Notice buttons dismiss immediately while the storage transaction completes.
  await page.waitForFunction(async dbName => {
    const request = indexedDB.open(dbName);
    const db = await new Promise(resolve => { request.onsuccess = () => resolve(request.result); });
    const count = db.transaction("records").objectStore("records").count();
    try { return (await new Promise(resolve => { count.onsuccess = () => resolve(count.result); })) === 0; }
    finally { db.close(); }
  }, dbName);
  pass("corrupt snapshots preserve the current canvas and remain available after dismissing the notice");
  closeRequest();
  await exited();
  assert.deepEqual(report.errors, []);
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = error.stack || String(error);
  console.error(error);
  if (page && !page.isClosed()) await shot("failure.png").catch(() => {});
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc && proc.exitCode === null && proc.signalCode === null) proc.kill();
  await writeFile(resolve(out, "desktop-recovery-acceptance.json"), JSON.stringify(report, null, 2) + "\n");
}
