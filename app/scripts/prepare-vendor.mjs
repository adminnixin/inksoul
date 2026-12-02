import { copyFileSync } from 'node:fs';

const packageDir = new URL('../node_modules/7z-wasm/', import.meta.url);
const vendorDir = new URL('../vendor/7z-wasm/', import.meta.url);

for (const name of ['7zz.umd.js', '7zz.wasm']) {
  copyFileSync(new URL(name, packageDir), new URL(name, vendorDir));
}
