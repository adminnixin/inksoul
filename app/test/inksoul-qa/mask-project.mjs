import { createHash } from 'node:crypto';
import '../kernel-shim.mjs';
import { installDomParserShim } from '../xml-shim.mjs';
import { decodeOraToPainting } from '../../src/backend/ora.ts';
import { zipReadEntry } from '../../src/backend/zip.ts';
import { decodePngToBytes } from '../../src/backend/png-codec.ts';

installDomParserShim();
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const decode = async bytes => (await decodeOraToPainting(new Blob([bytes]))).data;
export const preview = bytes => zipReadEntry(new Blob([bytes]), 'mergedimage.png');
export const merged = async bytes => (await decodePngToBytes(await preview(bytes))).data;
export const copper = doc => doc.nodes.find(node => node.name === '秋色').children.find(node => node.name === '铜色');
export const snapshotOra = async page => Buffer.from(await page.evaluate(async () => new Uint8Array(await (await window.__wpProbe.session.encodeCurrentOra()).arrayBuffer()).toBase64()), 'base64');
export async function fileMenu(page) {
  await page.locator('#menuButton').click(); await page.locator('[data-menu-tab="file"]').click();
}
export async function openMaskProject(browser, path, errors, initialize) {
  const context = await browser.newContext({ viewport: {width: 1330, height: 870}, locale: 'zh-CN', serviceWorkers: 'block', acceptDownloads: true });
  if (initialize) await initialize(context);
  await context.addInitScript(() => { window.showOpenFilePicker = undefined; window.showSaveFilePicker = undefined; });
  const page = await context.newPage(); page.setDefaultTimeout(9000); page.on('pageerror', err => errors.push(err.message));
  await page.goto(process.env.QA_URL || 'http://127.0.0.1:4317/');
  await page.waitForFunction(() => window.__wpProbe?.session.home);
  await fileMenu(page); await page.locator('#menuNewArtwork').click();
  const chooser = page.waitForEvent('filechooser'); await page.locator('#addOpenLocalFile').click(); await (await chooser).setFiles(path);
  await page.waitForFunction(() => window.__wpProbe.session.dirty && !window.__wpProbe.session.loadingDoc);
  await page.keyboard.press('0');
  if (!await page.locator('#layersList').isVisible()) await page.locator('#layersButton').click();
  return page;
}
export async function downloadFile(page, label, path) {
  await fileMenu(page); await page.locator('#menuExportImage').click(); const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: label }).click(); await (await wait).saveAs(path);
}
export async function usePsd(page) {
  await fileMenu(page); await page.locator('#menuExportImageConfig').click(); await page.locator('[data-select="fmt"]').click();
  await page.locator('[data-id="psd"]:visible').click(); await page.keyboard.press('Escape');
  if (await page.locator('#menuButton').getAttribute('aria-expanded') === 'true') await page.locator('#menuButton').click();
}

// Materialize the live selection into an isolated mask draft and discard it afterwards.
export async function selectionCoverage(page) {
  const row = page.locator('.layer-row').filter({has: page.getByText('阴影', {exact:true})});
  await row.locator('.layer-tools-btn').click();
  await page.locator('.layer-tools-popup').getByRole('button', {name:'灰度图层蒙版', exact:true}).click();
  await page.locator('[data-mask="selection"]').click();
  const encoded = await page.locator('.mask-paper').evaluate(canvas => {
    const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return Uint8Array.from({length: canvas.width * canvas.height}, (_, index) => rgba[4 * index]).toBase64();
  });
  await page.locator('[data-mask="cancel"]').click();
  return new Uint8Array(Buffer.from(encoded, 'base64'));
}
