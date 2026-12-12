// Each application restart needs a fresh port. On Windows the previous
// WebView2 host may outlive its parent briefly while flushing the profile.
import { chromium } from 'playwright';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
let previous;
export async function nextPort() {
  if (previous) {
    for (let i = 0; i < 80; i++) {
      try {
        const r = await fetch('http://127.0.0.1:' + previous + '/json/version', { signal: AbortSignal.timeout(300) });
        await r.body?.cancel();
      } catch { break; }
      await delay(100);
    }
  }
  const server = createServer();
  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', done);
  });
  previous = server.address().port;
  await new Promise(done => server.close(done));
  return previous;
}
export async function connectWebView(proc, port) {
  const endpoint = 'http://127.0.0.1:' + port;
  const end = Date.now() + 25000;
  let last;
  do {
    if (proc.exitCode !== null || proc.signalCode !== null) throw new Error('Desktop exited early: ' + (proc.signalCode ?? proc.exitCode));
    try {
      const info = await fetch(endpoint + '/json/version', { signal: AbortSignal.timeout(700) });
      if (info.ok) {
        const { webSocketDebuggerUrl } = await info.json();
        if (webSocketDebuggerUrl && new URL(webSocketDebuggerUrl).host === '127.0.0.1:' + port) {
          return await chromium.connectOverCDP(webSocketDebuggerUrl, { timeout: 4000 });
        }
      }
    } catch (error) { last = error; }
    await delay(180);
  } while (Date.now() < end);
  throw new Error('Timed out starting InkSoul in its WebView2 test profile', { cause: last });
}
