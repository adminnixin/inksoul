// Wrap an accepted portable release. The installer must ship the exact tested executable.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { unzipSync } from '../vendor/fflate/fflate.esm.js';

const [archiveArg, outputArg] = process.argv.slice(2);
if (process.platform !== 'win32' || process.arch !== 'x64' || !archiveArg || !outputArg) {
  throw new Error('On Windows x64 run: npm run desktop:installer -- <portable.zip> <output-directory>');
}
const app = resolve(import.meta.dirname, '..');
const config = JSON.parse(readFileSync(join(app, 'src-tauri/tauri.conf.json'), 'utf8'));
const releaseName = `InkSoul-${config.version}-windows-x64`;
const archive = resolve(archiveArg);
assert.equal(basename(archive), releaseName + '.zip', 'Portable release and app version must match');
const outputDir = resolve(outputArg);
if (existsSync(outputDir)) throw new Error('Choose a new output directory for this release');
const setupName = releaseName + '-setup.exe';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const zip = readFileSync(archive);
const archiveSha = sha(zip);
assert.equal(readFileSync(archive + '.sha256', 'utf8').trim(), archiveSha + '  ' + basename(archive), 'Portable ZIP checksum mismatch');
const entries = unzipSync(zip, { filter: ({ name }) => name === releaseName + '/manifest.json' ||
  name === releaseName + '/inksoul.exe' || name.startsWith(releaseName + '/licenses/') });
const manifest = JSON.parse(new TextDecoder().decode(entries[releaseName + '/manifest.json']));
assert.equal(manifest.version, config.version);
assert.equal(manifest.platform, 'windows-x64');
const exe = entries[releaseName + '/inksoul.exe'];
assert.equal(sha(exe), manifest.executableSha256, 'Portable executable checksum mismatch');

// Concurrent bundles may share downloaded tools, but never a payload, compiler output or final release.
const buildRoot = join(app, 'src-tauri/target', 'installer-' + archiveSha.slice(0, 12));
const toolsDir = join(buildRoot, '.tauri');
mkdirSync(toolsDir, { recursive: true });
const target = mkdtempSync(join(buildRoot, 'build-'));
symlinkSync(toolsDir, join(target, '.tauri'), 'junction');
const release = join(target, 'release');
mkdirSync(release);
const binary = join(release, 'inksoul.exe');
writeFileSync(binary, exe, { flag: 'wx' });
const inputs = join(target, 'inputs');
const licenses = join(inputs, 'licenses');
const notices = manifest.files.filter(item => item.path.startsWith('licenses/'));
assert(notices.some(item => item.path === 'licenses/WeebPaint-MIT.txt'));
assert(notices.some(item => item.path === 'licenses/native-dependencies.json'));
for (const item of notices) {
  const parts = item.path.split('/');
  assert(parts.every(part => part && part !== '.' && part !== '..' && !/[\\:]/.test(part)), 'Invalid notice path');
  const bytes = entries[releaseName + '/' + item.path];
  assert.equal(bytes?.length, item.bytes, item.path);
  assert.equal(sha(bytes), item.sha256, item.path);
  const dest = join(inputs, ...parts);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, bytes, { flag: 'wx' });
}
const resources = join(inputs, 'resources.json');
writeFileSync(resources, JSON.stringify({ bundle: { resources: { [licenses]: 'licenses/' } } }));
execFileSync(process.execPath, [
  join(app, 'node_modules/@tauri-apps/cli/tauri.js'), 'bundle', '--bundles', 'nsis', '--ci',
  '--no-binary-patching', '--config', 'src-tauri/installer.conf.json', '--config', resources,
], { cwd: app, env: { ...process.env, CARGO_TARGET_DIR: target }, stdio: 'inherit', windowsHide: true });
assert.equal(sha(readFileSync(binary)), manifest.executableSha256);
const installer = join(release, 'bundle/nsis', `InkSoul_${config.version}_x64-setup.exe`);
const installerSha = sha(readFileSync(installer));
// Check what NSIS actually contains, not only the files staged for its
// compiler. Use the vendored decoder's virtual filesystem. Never run setup.
const sevenZip = createRequire(import.meta.url)('../vendor/7z-wasm/7zz.umd.js');
const decoder = await sevenZip({
  wasmBinary: readFileSync(join(app, 'vendor/7z-wasm/7zz.wasm')), print: () => {},
});
decoder.FS.writeFile('setup.exe', readFileSync(installer));
const result = decoder.callMain(['x', '-y', '-oextracted', 'setup.exe']);
assert(!result, 'Could not inspect the installer payload');
assert.equal(sha(decoder.FS.readFile('extracted/inksoul.exe')), manifest.executableSha256, 'Installed executable would differ');
for (const item of notices) {
  assert.equal(sha(decoder.FS.readFile('extracted/' + item.path)), item.sha256, item.path);
}
console.log('Verified NSIS payload including the portable executable and ' + notices.length + ' license files');
mkdirSync(dirname(outputDir), { recursive: true });
const pending = mkdtempSync(join(dirname(outputDir), '.inksoul-installer-'));
const copy = join(pending, setupName);
copyFileSync(installer, copy);
assert.equal(sha(readFileSync(copy)), installerSha, 'Installer copy checksum mismatch');
writeFileSync(copy + '.sha256', installerSha + '  ' + setupName + '\n', { flag: 'wx' });
renameSync(pending, outputDir);
console.log(JSON.stringify({ output: join(outputDir, setupName), installerSha, archiveSha, executableSha: manifest.executableSha256, notices: notices.length }, null, 2));
