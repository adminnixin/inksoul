import '../../scripts/verify-fixtures.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { appRoot, withPreview } from './web-runner.mjs';

const tasks = {
  'move-mask': ['move-mask'],
  'rotate-mask': ['move-mask','--rotate90'],
  'rotate-cw-mask': ['move-mask','--rotate90-cw'],
  'rotate-180-mask': ['move-mask','--rotate180'],
  'flip-mask': ['move-mask','--flip-horizontal'],
  'flip-vertical-mask': ['move-mask','--flip-vertical'],
};
for (const name of ['selection-mask','mask-to-selection','text-layer','levels','pdf-export',
  'first-save','mask-history','selection-ai','layer-layout','canvas-mask','transform-link','rack-swatches','pen-readout','brush-trial','brush-library']) tasks[name] = [name];
const names = process.argv.slice(2);
if (!names.length) names.push(...Object.keys(tasks));
if (names.some(n => !Object.hasOwn(tasks,n))) throw Error('Expected a workflow in '+Object.keys(tasks).join(', '));

await withPreview('inksoul-web', async ({out,url}) => {
  for (const name of names) {
    const [script, ...args] = tasks[name];
    const target = names.length === 1 && process.env.QA_OUT ? out : resolve(out,name);
    const proc = spawn(process.execPath,[resolve(import.meta.dirname,script+'.mjs'),...args], {
      cwd:appRoot, windowsHide:true, stdio:'inherit', env:{...process.env, QA_URL:url, QA_OUT:target},
    });
    const [code] = await once(proc,'exit');
    if (code !== 0) throw Error(name+' failed with exit code '+code);
    console.log('PASS web workflow',name);
  }
});
