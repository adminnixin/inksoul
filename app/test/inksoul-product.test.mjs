// Product boundary regressions: preserving upstream data is part of the M1.1 contract.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, it, assert, eq } from './runner.mjs';
import { APP_ID, APP_NAME, APP_NS, CLIENT_ID, INKSOUL_VERSION } from '../src/config.ts';
import { policy, currentPolicy } from '../src/deployment-policy.ts';
import { readBootSnapshot, writeBootSnapshot } from '../src/boot-snapshot.ts';
import { deviceKvGet, deviceKvSet } from '../src/device-kv.ts';
import { isOwnShellCache } from '../src/shell-reset.ts';
import { WEEBPAINT_VERSION } from '../src/version.ts';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

describe('InkSoul product boundaries', () => {
  it('all deployment forms disable cloud, installation and upstream site redirects', () => {
    eq(CLIENT_ID, '');
    for (const d of ['site', 'itch', 'local', 'desktop']) {
      eq(policy(d).generativeAI, d === 'desktop');
      eq(policy(d).cloud, false, d); eq(policy(d).serviceWorker, false, d); eq(policy(d).siteHint, false, d);
    }
    eq(currentPolicy().cloud, false);
    eq(policy('site').folderGallery, true); eq(policy('local').folderGallery, true); eq(policy('itch').folderGallery, false);
  });
  it('product identity agrees across entry points while ORA writer version stays compatible', () => {
    const html = read('index.html'); const manifest = JSON.parse(read('manifest.webmanifest'));
    eq(APP_ID, 'inksoul'); assert(APP_NS.startsWith('inksoul-'));
    eq(html.match(/<title>([^<]+)<\/title>/)?.[1], APP_NAME);
    eq(manifest.name, APP_NAME); eq(JSON.parse(read('package.json')).version, INKSOUL_VERSION);
    eq(JSON.parse(read('package-lock.json')).packages[''].name, APP_ID);
    eq(WEEBPAINT_VERSION, 'v0.14.89-2026-11-12');
    assert(!/<link rel="canonical"|property="og:url"|weebpaint\.com/.test(html), 'no upstream identity in page metadata');
    assert(html.includes('assets/inksoul.svg'), 'product icon is served locally');
  });
  it('settings and language neither read nor erase pre-InkSoul keys', () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const old = new Map([
      ['weebpaint.boot.lang', 'ja'], ['weebpaint.boot.theme', 'night'],
      ['weebpaint-bd6cece69075d759:cache:boot-lang', 'ja'],
      ['weebpaint-bd6cece69075d759:pref:color-theme', '"night"'],
    ]);
    const data = new Map(old), touched = [];
    Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
      getItem: k => { touched.push(k); return data.get(k) ?? null; },
      setItem: (k, v) => { touched.push(k); data.set(k, v); },
      removeItem: k => { touched.push(k); data.delete(k); },
    }});
    try {
      eq(readBootSnapshot('lang'), null);
      eq(deviceKvGet('pref:color-theme'), null);
      writeBootSnapshot('lang', 'zh'); deviceKvSet('pref:color-theme', '"day"');
      eq(readBootSnapshot('lang'), 'zh'); eq(deviceKvGet('pref:color-theme'), '"day"');
      writeBootSnapshot('lang', null);
      eq(readBootSnapshot('lang'), null);
      for (const [k, v] of old) eq(data.get(k), v, k);
      assert(touched.every(k => k.startsWith(APP_NS + ':')), 'only own keys accessed: ' + touched.join(','));
    } finally {
      if (saved) Object.defineProperty(globalThis, 'localStorage', saved); else delete globalThis.localStorage;
    }
  });
  it('first-paint theme guard ignores legacy themes and honors the new persisted theme', () => {
    for (const newTheme of [null, '"day"', '"night"']) {
      const reads = [], attributes = {};
      runInNewContext(read('theme-guard.js'), {
        localStorage: {getItem: k => { reads.push(k); return k === APP_NS + ':pref:color-theme' ? newTheme : '"night"'; }},
        document: {documentElement: {setAttribute: (k,v) => {attributes[k] = v;}}},
        window: {addEventListener() {}},
      });
      eq(reads.join(','), APP_NS + ':pref:color-theme');
      eq(attributes['data-theme'], newTheme?.replaceAll('"', '') ?? undefined);
    }
  });
  it('cache cleanup excludes all upstream caches in either channel', () => {
    for (const dev of [false, true]) for (const key of ['weebpaint-x', 'weebpaint-dev-x', 'webpaint-x', 'pwa-models']) eq(isOwnShellCache(key, dev), false, key);
    assert(isOwnShellCache('inksoul-x', false)); assert(isOwnShellCache('inksoul-dev-x', true));
  });
  it('production boot cannot schedule legacy database migration', () => {
    const source = read('src/app.ts');
    assert(!source.includes('legacy-app-db.ts') && !source.includes('migrateLegacyAppDb'), 'upstream migration must not run in InkSoul');
    const reset = read('src/factory-reset.ts').replace(/\/\/[^\n]*/g, '');
    assert(!reset.includes('BARE_APP_DB') && !/APP_ID\s*=\s*"weebpaint"/.test(reset), 'factory reset must not own upstream data');
  });
});
