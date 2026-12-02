// Exercise the release WebView2 and native file dialogs. Only the AI transport
// gets controlled replies in this disposable profile. No production test mode.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { basename, dirname, resolve } from 'node:path';
import { chromium } from 'playwright';
import { APP_NS, INKSOUL_VERSION } from '../../src/config.ts';
import { unzipSync } from '../../vendor/fflate/fflate.esm.js';
import { ensureZipLoaded } from '../zip-node.mjs';
import { installDomParserShim } from '../xml-shim.mjs';

const root = resolve(import.meta.dirname, '../..');
const exe = resolve(process.env.INKSOUL_EXE || resolve(root, 'src-tauri/target/release/inksoul.exe'));
const out = resolve(process.env.QA_OUT || resolve(root, '../artifacts/m2-1'));
const scratch = resolve(root, '../.cache/desktop-qa');
await Promise.all([mkdir(scratch, { recursive: true }), mkdir(out, { recursive: true })]);
const run = await mkdtemp(resolve(scratch, 'ai-'));
const saved = resolve(run, 'AI 图层验证.ora');
const hash = b => createHash('sha256').update(b).digest('hex');
const report = { version: INKSOUL_VERSION, exeSha256: hash(await readFile(exe)), provider: 'controlled PNG response',
  liveProviderCalls: 0, checks: [], pageErrors: [], externalRequests: [] };
const check = description => { report.checks.push(description); console.log('PASS', description); };
const prompt = '一叶小舟，远山有雾。';
const dummy = 'inksoul-test-value-only';
let proc, browser, page;

ensureZipLoaded(); installDomParserShim();
const { decodeOraToPainting } = await import('../../src/backend/ora.ts');
async function drawing(bytes) {
  const { data } = await decodeOraToPainting(new Blob([bytes]));
  function layer(node) {
    if (node.children) return { ...node, children: node.children.map(layer) };
    const p = node.pixels;
    if (!p) return node;
    const center = 4 * (Math.floor(p.rect.h / 2) * p.rect.w + Math.floor(p.rect.w / 2));
    return { ...node, pixels: { rect: p.rect, sha256: hash(p.bytes), center: Array.from(p.bytes.slice(center, center + 4)) } };
  }
  return { ...data, nodes: data.nodes.map(layer) };
}
async function snapshot() {
  const bytes = await page.evaluate(async () => Array.from(new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer())));
  return drawing(Uint8Array.from(bytes));
}
async function launch() {
  const server = createServer();
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  await new Promise(res => server.close(res));
  proc = spawn(exe, [], { windowsHide: true, cwd: dirname(exe), stdio: 'ignore',
    env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: resolve(run, 'profile'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port } });
  const cdp = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 125; i++) {
    if (proc.exitCode !== null) throw new Error('InkSoul exited during startup');
    try { if ((await fetch(cdp + '/json/version')).ok) break; } catch {}
    await new Promise(res => setTimeout(res, 200));
  }
  browser = await chromium.connectOverCDP(cdp);
  page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => report.pageErrors.push(e.message));
  page.on('request', r => {
    const u = new URL(r.url());
    if (/^https?:$/.test(u.protocol) && !['ipc.localhost', 'tauri.localhost'].includes(u.hostname)) report.externalRequests.push(u.origin);
  });
  await page.waitForFunction(() => window.__wpProbe?.session.home?.kind === 'transient');
}
async function closeTestWindow() {
  const exited = new Promise(res => proc.once('exit', res));
  await page.evaluate(() => { void window.__TAURI_INTERNALS__.invoke('plugin:window|destroy', { label: 'main' }); }).catch(() => {});
  await exited;
  await browser.close().catch(() => {});
}
async function installFixture(configured) {
  await page.evaluate(({ configured, dummy }) => {
    const nativeFetch = window.fetch.bind(window);
    const pending = new Map();
    const f = { configured, requests: [], cancels: [], next: 0 };
    const reply = (body, ok = true, mime = 'application/json') =>
      new Response(mime === 'application/json' ? JSON.stringify(body) : body, {
        headers: { 'Tauri-Response': ok ? 'ok' : 'error', 'Content-Type': mime }
      });
    f.respond = async (id, mode) => {
      const job = pending.get(id);
      if (!job) throw new Error('Unknown fixture job ' + id);
      pending.delete(id);
      if (mode === 'rate-limit') return job.done(reply(mode, false));
      if (mode === 'bad') return job.done(reply(new Uint8Array(40), true, 'application/octet-stream'));
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = job.options.size.split('x').map(Number);
      const c = canvas.getContext('2d');
      c.fillStyle = '#486b67';
      c.fillRect(canvas.width / 4, canvas.height / 4, canvas.width / 2, canvas.height / 2);
      const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
      job.done(reply(blob, true, 'application/octet-stream'));
    };
    window.aiFixture = f;
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const cmd = url.pathname.slice(1);
      if (url.hostname !== 'ipc.localhost' || !cmd.startsWith('ai_')) return nativeFetch(input, init);
      // Always resolve a well-formed IPC reply, so Tauri never falls back to
      // its production postMessage transport for a fixture operation.
      try {
        const args = JSON.parse(init.body || '{}');
        switch (cmd) {
          case 'ai_fixture_probe': return reply('fixture-installed');
          case 'ai_key_status': return reply(f.configured);
          case 'ai_set_key': f.configured = args.key === dummy; return reply(null, f.configured);
          case 'ai_forget_key': f.configured = false; return reply(null);
          case 'ai_prepare': return reply('fixture-' + (++f.next));
          case 'ai_cancel': f.cancels.push(args.id); return reply(null);
          case 'ai_generate':
            if (!args.id.startsWith('fixture-') || !f.configured) return reply('missing-key', false);
            f.requests.push(args);
            return new Promise(done => pending.set(args.id, { options: args.options, done }));
          default: return reply('unknown-test-command', false);
        }
      } catch { return reply('fixture-error', false); }
    };
  }, { configured, dummy });
  assert.equal(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('ai_fixture_probe')), 'fixture-installed');
}
async function menu(tab) {
  if (await page.locator('#menuButton').getAttribute('aria-expanded') !== 'true') await page.locator('#menuButton').click();
  await page.locator('[data-menu-tab="' + tab + '"]').click();
}
async function openPanel() {
  await menu('file'); await page.locator('#menuAiImage').click();
  await page.waitForFunction(() => document.querySelector('#aiSheet').hasAttribute('data-open') && !document.querySelector('#aiPrompt').disabled);
}
async function submit() {
  const count = await page.evaluate(() => window.aiFixture.requests.length);
  await page.locator('#aiGenerate').click();
  await page.waitForFunction(n => window.aiFixture.requests.length === n + 1, count);
  return page.evaluate(() => window.aiFixture.requests.at(-1).id);
}
const respond = (id, mode) => page.evaluate(([id, mode]) => window.aiFixture.respond(id, mode), [id, mode]);
const settled = () => page.waitForFunction(() => !document.querySelector('#aiPrompt').disabled);
const nativeChoose = () => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
  resolve(import.meta.dirname, 'native-file-dialog.ps1'), '-AppProcessId', String(proc.pid), '-ExecutablePath', exe,
  '-Action', 'choose', '-FilePath', saved], { windowsHide: true, timeout: 30000 });
async function waitFile() {
  await page.waitForFunction(name => window.__wpProbe.session.home?.fileName === name && !window.__wpProbe.session.saving, basename(saved));
}

try {
  await launch();
  await page.evaluate(ns => {
    localStorage.setItem(ns + ':cache:boot-lang', 'zh'); localStorage.setItem(ns + ':pref:lang', '"zh"');
  }, APP_NS);
  await page.reload(); await page.waitForFunction(() => window.__wpProbe?.session.home?.kind === 'transient');
  assert.equal(new URL(page.url()).origin, 'https://tauri.localhost');
  // An already-cancelled native ID is rejected before reading credentials or issuing HTTP.
  const nativeCheck = await page.evaluate(async () => {
    const call = window.__TAURI_INTERNALS__.invoke;
    const id = await call('ai_prepare');
    await call('ai_cancel', { id });
    try { await call('ai_generate', { id, options: { prompt: '', size: '', quality: '', moderation: '' } }); }
    catch (e) { return String(e); }
  });
  assert.equal(nativeCheck, 'cancelled');
  check('Release WebView2 reaches the actual native reserve/cancel boundary');
  await installFixture(false);
  await page.locator('#oraFileInput').setInputFiles(resolve(root, 'test/fixtures/inksoul/two-layer.ora'));
  await page.waitForFunction(() => window.__wpProbe.session.dirty);
  const original = await snapshot();
  assert.equal(original.nodes.length, 2);
  await menu('file'); assert.equal(await page.locator('#menuAiImage').isVisible(), false);
  await menu('settings'); await page.locator('#menuGenAI').click();
  await openPanel();
  assert.equal(await page.locator('#aiGenerate').isDisabled(), true);
  await page.locator('#aiKey').fill(dummy); await page.locator('#aiSaveKey').click();
  await settled(); assert.equal(await page.locator('#aiKey').inputValue(), '');
  await page.locator('#aiPrompt').fill(prompt);
  await page.locator('#aiQuality').click(); await page.getByText('中', { exact: true }).filter({ visible: true }).last().click();
  await page.screenshot({ path: resolve(out, 'ai-panel.png') });
  assert.equal(await page.evaluate(() => window.aiFixture.requests.length), 0);
  check('Opt-in, masked key entry and painting options do not submit a generation');
  const first = await submit();
  await page.locator('#aiGenerate').evaluate(b => b.click());
  assert.equal(await page.evaluate(() => window.aiFixture.requests.length), 1);
  const request = await page.evaluate(() => window.aiFixture.requests[0].options);
  assert.deepEqual(Object.keys(request).sort(), ['moderation', 'prompt', 'quality', 'size']);
  assert.equal(request.prompt, prompt); assert.equal(request.quality, 'medium'); assert.equal(request.moderation, 'auto');
  await page.locator('#aiClose').click();
  const viewport = await page.evaluate(() => [innerWidth, innerHeight]);
  await page.mouse.move(viewport[0] * .43, viewport[1] * .44); await page.mouse.down();
  await page.mouse.move(viewport[0] * .55, viewport[1] * .55, { steps: 16 }); await page.mouse.up();
  const withStroke = await snapshot();
  assert.notDeepEqual(withStroke, original);
  await respond(first, 'ok'); await settled();
  const generated = await snapshot();
  assert.equal(generated.nodes.length, withStroke.nodes.length + 1);
  const inserted = generated.nodes.find(n => n.name === 'AI 生成图');
  assert(inserted); assert.deepEqual(inserted.pixels.center, [72, 107, 103, 255]);
  assert.deepEqual(generated.nodes.filter(n => n.id !== inserted.id), withStroke.nodes);
  await page.keyboard.press('Control+z'); assert.deepEqual(await snapshot(), withStroke);
  await page.keyboard.press('Control+z'); assert.deepEqual(await snapshot(), original);
  await page.keyboard.press('Control+Shift+z'); await page.keyboard.press('Control+Shift+z');
  assert.deepEqual(await snapshot(), generated);
  check('A background stroke survives; one undo removes the AI layer and redo restores its ID and exact pixels');
  await openPanel();
  const aborted = await submit(); await page.locator('#aiCancel').click(); await settled();
  const failed = await submit(); await respond(aborted, 'ok');
  assert(await page.locator('#aiGenerate').isDisabled());
  await respond(failed, 'rate-limit'); await settled();
  assert.match(await page.locator('#aiStatus').innerText(), /请求受限/);
  const bad = await submit(); await respond(bad, 'bad'); await settled();
  assert.match(await page.locator('#aiStatus').innerText(), /图像无法读取/);
  assert.deepEqual(await snapshot(), generated);
  check('Duplicate submit, cancellation, late success, rate limit and invalid PNG preserve the painting');
  const midStroke = await submit();
  await page.locator('#aiClose').click();
  await page.mouse.move(viewport[0] * .48, viewport[1] * .4); await page.mouse.down();
  await page.mouse.move(viewport[0] * .54, viewport[1] * .51, { steps: 10 });
  await respond(midStroke, 'ok'); await settled();
  assert.match(await page.locator('#aiStatus').textContent(), /先结束当前操作/);
  await page.mouse.up(); await page.keyboard.press('Control+z');
  assert.deepEqual(await snapshot(), generated);
  check('An image arriving during a live stroke stays available and never joins the stroke history');
  await openPanel();
  const savingAs = await submit();
  await page.locator('#aiClose').click();
  await page.keyboard.press('Control+Shift+s'); nativeChoose(); await waitFile();
  await respond(savingAs, 'ok'); await settled();
  assert.match(await page.locator('#aiStatus').textContent(), /画作已切换/);
  assert.equal(await page.evaluate(() => window.__wpProbe.session.dirty), false);
  assert.deepEqual(await snapshot(), generated);
  assert.deepEqual(await drawing(await readFile(saved)), generated);
  const content = unzipSync(await readFile(saved));
  for (const entry of Object.values(content)) for (const secret of [dummy, prompt]) assert(!Buffer.from(entry).includes(Buffer.from(secret)));
  check('Native Save As changes the target without inserting a pending result; saved layers contain neither the test key nor the prompt');
  await openPanel(); const stale = await submit(); await page.locator('#aiClose').click();
  assert(await page.evaluate(([w,h]) => window.__wpProbe.session.newTransientDoc({ w, h }), [original.width, original.height]));
  const newDoc = await snapshot();
  await respond(stale, 'ok'); await settled();
  assert.deepEqual(await snapshot(), newDoc); assert.equal(await page.evaluate(() => window.__wpProbe.session.dirty), false);
  assert.match(await page.locator('#aiStatus').textContent(), /画作已切换/);
  check('Switching to a same-size artwork prevents late insertion and keeps the new document clean');
  await closeTestWindow(); await launch(); await installFixture(true);
  await page.keyboard.press('Control+o'); nativeChoose(); await waitFile();
  assert.deepEqual(await snapshot(), generated);
  check('After an executable restart, native Open restores layer IDs, bounds and exact pixel hashes');
  await page.evaluate(() => window.__wpProbe.session.newTransientDoc({ w: 180, h: 120 }));
  const blank = await snapshot();
  await openPanel(); assert.equal(await page.locator('#aiInsert').isEnabled(), true);
  await page.locator('#aiInsert').click(); await settled(); await page.locator('#aiClose').click();
  const reused = await snapshot(); assert.equal(reused.nodes.length, 2);
  assert.deepEqual(reused.nodes.find(n => n.name === 'AI 生成图').pixels.center, [72, 107, 103, 255]);
  await page.keyboard.press('Control+z'); assert.deepEqual(await snapshot(), blank);
  await openPanel(); await page.locator('#aiClear').click(); await settled();
  assert.equal(await page.locator('#aiInsert').isDisabled(), true);
  assert.equal(await page.evaluate(() => caches.keys().then(keys => keys.some(k => k.startsWith('generated-images@')))), false);
  await page.locator('#aiCredentials summary').click(); await page.locator('#aiForgetKey').click(); await settled();
  assert.equal(await page.evaluate(() => window.aiFixture.configured), false);
  assert.equal(await page.evaluate(() => window.aiFixture.requests.length), 0);
  check('Latest PNG survives restart, inserts on request without a generation, undoes, and clears from disk');
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.externalRequests, []);
  await copyFile(saved, resolve(out, 'ai-layer.ora'));
  report.artwork = { sha256: hash(await readFile(saved)), layerId: inserted.id, rect: inserted.pixels.rect, pixelsSha256: inserted.pixels.sha256 };
  report.status = 'passed';
} catch (e) {
  report.status = 'failed'; report.failure = e.stack; console.error(e);
  if (page && !page.isClosed()) await page.screenshot({ path: resolve(run, 'failure.png') }).catch(() => {});
  console.error('Disposable QA directory:', run); process.exitCode = 1;
} finally {
  if (proc && proc.exitCode === null) proc.kill();
  if (browser) await browser.close().catch(() => {});
  await writeFile(resolve(out, 'ai-desktop.json'), JSON.stringify(report, null, 2) + '\n');
}
