// Stage only runtime resources. Never embed the checkout, tests, backups or sourcemaps.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
const root = realpathSync(resolve(import.meta.dirname, '..'));
const qa = process.argv.includes('--qa');
const out = resolve(root, qa ? '.desktop-qa' : '.desktop-dist');
// This one generated directory is the only deletion target. Reject a replaced symlink.
if (dirname(out) !== root || (existsSync(out) && realpathSync(out) !== out)) throw new Error('Unsafe desktop staging path');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const read = p => readFileSync(resolve(root, p), 'utf8');
let html = read('index.html');
const bundle = html.match(/src="\.\/(dist\/weebpaint-[a-f0-9]+\.mjs)"/)?.[1];
if (!bundle) throw new Error('Build the application before staging desktop assets');
html = html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]+>/, '')
  .replace(/\s*<link rel="manifest"[^>]+>/, '')
  .replace('<meta charset="UTF-8" />', '<meta charset="UTF-8" />\n    <meta name="deployment" content="desktop" />');
if (qa) html = html.replace('./' + bundle, './dist/test-app.mjs');
writeFileSync(resolve(out, 'index.html'), html);
const meta = JSON.parse(read('dist/build-meta.json'));
if ('dist/'+meta.entry !== bundle || !/^save-[a-f0-9]{12}\.js$/.test(meta.worker)) throw new Error('Invalid build or save worker');
const files = [
  'dist/' + meta.worker,
  'styles.css', 'theme-guard.js', 'builtin-brushes.json', 'canvas-templates.json', 'color-words.json', ...(qa ? [] : [bundle]),
  'assets/inksoul.svg', 'assets/icons.svg', 'assets/icons-local.svg',
  'vendor/zip-js/zip-full.min.js', 'vendor/7z-wasm/7zz.umd.js', 'vendor/7z-wasm/7zz.wasm',
  'vendor/internal-css/gallery.css', 'vendor/internal-css/workbench-elements.css',
  'vendor/nasin-nanpa/nasin-nanpa-4.0.2.otf',
];
function copy(source, target = source) {
  const input = realpathSync(resolve(root, source));
  if (!input.startsWith(root + sep)) throw new Error(`Resource escapes workspace: ${source}`);
  const destination = resolve(out, target);
  if (!destination.startsWith(out + sep)) throw new Error(`Invalid destination: ${target}`);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(input, destination);
}
if (qa) copy('.qa/test-app.mjs', 'dist/test-app.mjs');
else if (read(bundle).includes('__wpProbe')) throw new Error('Refusing to embed QA hooks in a release');
for (const file of files) copy(file);
copy('LICENSE', 'licenses/WeebPaint-MIT.txt');
function licenses(dir) {
  for (const entry of readdirSync(resolve(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) licenses(path);
    else if (/^(license|copying|notice|copyright)(\.|$)/i.test(entry.name)) copy(path, `licenses/${path}.txt`);
  }
}
licenses('vendor');
copy('node_modules/@tauri-apps/api/LICENSE-MIT', 'licenses/tauri-api-MIT.txt');
copy('node_modules/@tauri-apps/api/LICENSE-APACHE-2.0', 'licenses/tauri-api-Apache-2.0.txt');
for (const match of html.matchAll(/(?:src|href)="(\.\/[^"?#]+)(?:[?#][^"]*)?"/g)) {
  if (!existsSync(resolve(out, match[1]))) throw new Error(`Missing HTML resource: ${match[1]}`);
}
const resources = [];
function inventory(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) inventory(path);
    else resources.push({ path: relative(out, path).replaceAll('\\', '/'), bytes: statSync(path).size, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') });
  }
}
inventory(out);
writeFileSync(resolve(out, 'desktop-assets.json'), JSON.stringify({version: JSON.parse(read('package.json')).version, resources}, null, 2) + '\n');
console.log(`[desktop-assets] ${resources.length} resources, ${resources.reduce((n, r) => n + r.bytes, 0)} bytes. ${qa ? "QA only." : "No source maps or test files."}`);
