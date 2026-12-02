import { describe, it, eq, assert } from './runner.mjs';
import { desktopKeyAction } from '../src/desktop-keys.ts';
import { readFileSync } from 'node:fs';

describe('desktop host boundary', () => {
  const key=(name,extra={})=>({key:name,ctrlKey:false,metaKey:false,altKey:false,shiftKey:false,repeat:false,...extra});
  it('blocks browser reload but preserves painting, save and text-editing shortcuts', () => {
    eq(desktopKeyAction(key('F5')),'block');
    eq(desktopKeyAction(key('R',{ctrlKey:true,shiftKey:true})),'block');
    eq(desktopKeyAction(key('r',{metaKey:true})),'block');
    for(const name of ['s','z','y','b','e','c','v','+','-','0']) eq(desktopKeyAction(key(name,{ctrlKey:true})),null,name);
    eq(desktopKeyAction(key('r')),null,'unmodified R remains available to the drawing app');
  });
  it('holding F11 toggles fullscreen only once; modified F11 remains available', () => {
    eq(desktopKeyAction(key('F11')),'fullscreen');eq(desktopKeyAction(key('F11',{repeat:true})),'block');
    for(const modifier of ['ctrlKey','metaKey','altKey','shiftKey'])eq(desktopKeyAction(key('F11',{[modifier]:true})),null);
  });
  it('desktop build has no remote assets origin or filesystem/shell IPC permissions', () => {
    const config=JSON.parse(readFileSync('src-tauri/tauri.conf.json','utf8'));
    const capability=JSON.parse(readFileSync('src-tauri/capabilities/main-window.json','utf8'));
    assert(config.build.frontendDist.startsWith('../.')&&!config.build.frontendDist.includes('://'));
    eq(config.app.windows[0].useHttpsScheme,true);eq(config.app.windows[0].dragDropEnabled,false);eq(config.app.windows[0].zoomHotkeysEnabled,false);
    assert(config.app.security.csp.includes("object-src 'none'"));
    assert(!config.app.security.csp.includes("'unsafe-eval'"));
    assert(!capability.remote);assert(!capability.permissions.some(p=>/^fs:|^shell:|^opener:|allow-create/.test(p)));
    eq(capability.windows.join(','),'main');
  });
});
