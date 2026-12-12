// Historical inputs are snapshots. Do not regenerate expectations from a failing run.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '../test/fixtures/inksoul');
const files = JSON.parse(await readFile(resolve(root,'index.json'), 'utf8'));
for (const [name, info] of Object.entries(files)) {
  const path = resolve(root,name);
  let bytes;
  try { bytes = await readFile(path); }
  catch (error) { throw new Error('Missing test input '+path+' (origin '+info.original+')', {cause:error}); }
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== info.sha256) throw new Error('Changed test input '+path+' expected '+info.sha256+' got '+sha);
}
console.log('[fixtures]',Object.keys(files).length,'verified inputs');
