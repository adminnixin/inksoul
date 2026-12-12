// One loopback origin and an isolated browser profile per workflow. QA_URL
// can point at an already-running local test build served with --qa.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

export const appRoot = resolve(import.meta.dirname, '../..');
export async function withPreview(name, run, {release=false}={}) {
  const out = resolve(process.env.QA_OUT || resolve(appRoot, '../.cache', name));
  await mkdir(out, { recursive: true });
  let server;
  try {
    if (!process.env.QA_URL) {
      const allocator = createServer().listen(0, '127.0.0.1');
      await once(allocator, 'listening');
      const port = allocator.address().port;
      await new Promise(done => allocator.close(done));
      server = spawn(process.execPath, ['scripts/dev-server.mjs',...(release?[]:['--qa'])], {
        cwd: appRoot, env: { ...process.env, PORT: String(port) }, windowsHide: true, stdio: ['ignore','pipe','inherit'],
      });
      await Promise.race([once(server.stdout,'data'), once(server,'exit').then(([code])=>{ throw Error('Preview exited '+code); })]);
      process.env.QA_URL = 'http://127.0.0.1:' + port + '/';
    }
    await run({ out, url: process.env.QA_URL });
  } finally {
    if (server) {
      server.kill();
      delete process.env.QA_URL;
    }
  }
}

export const webWorkflow = (name, run, options) => withPreview(name, async ({out,url}) => {
  const errors = [];
  const browser = await chromium.launch({ channel: process.env.QA_BROWSER || 'msedge', headless:true });
  try {
    const newPage = async (options = {}) => {
      const p = await browser.newPage({ viewport:{width:1366,height:768}, locale:'zh-CN', serviceWorkers:'block', ...options });
      p.setDefaultTimeout(18000);
      p.on('pageerror', e => errors.push(e.message));
      return p;
    };
    await run({ out, browser, errors, newPage, url });
    if (errors.length) throw Error('Page errors: '+errors.join('\n'));
    console.log('PASS', name, browser.version());
  } finally {
    await browser.close();
  }
},options);

export const frame = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
